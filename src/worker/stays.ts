import type { z } from "zod";
import type { Property, Stay } from "../shared/api";
import type { createStaySchema, updateStaySchema } from "../shared/schemas";
import { addDays, listNights, todayIn } from "../shared/dates";
import { HttpError, isUniqueViolation } from "./http";

const STAY_COLUMNS = `id, room_id AS roomId, unit, start_min AS startMin, end_min AS endMin, kind, status, check_in AS checkIn, check_out AS checkOut,
  guest_name AS guestName, guest_phone AS guestPhone, note, total_amount AS totalAmount`;

/** Statuts qui occupent réellement la chambre (un hold expiré ne compte plus). Paramètre : maintenant. */
const OCCUPYING = `(status IN ('verifying', 'confirmed', 'checked_in', 'checked_out')
  OR (status = 'hold' AND hold_expires_at > ?))`;

const frenchDate = (date: string) =>
  new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(date));

/** Libère les holds échus d'une chambre ; le déclencheur SQL supprime leurs nuits. */
export const expireHolds = (db: D1Database, roomId: string, now: number) =>
  db
    .prepare(
      `UPDATE stays SET status = 'expired', updated_at = ?
       WHERE room_id = ? AND status = 'hold' AND hold_expires_at <= ?`,
    )
    .bind(now, roomId, now);

/** Double vente refusée par la base : nuit déjà prise, ou sieste et nuit qui se chevauchent (migration 0004). */
export const isRoomTaken = (error: unknown) =>
  isUniqueViolation(error, "room_nights") || (error instanceof Error && error.message.includes("room_unavailable"));

/** N'écrit les nuits que si le séjour existe, est actif et n'en occupe pas déjà. Une sieste se place par déclencheur. */
export const claimNights = (db: D1Database, stayId: string, checkIn: string, checkOut: string) =>
  db
    .prepare(
      `INSERT INTO room_nights (room_id, night, stay_id)
       SELECT s.room_id, n.value, s.id FROM stays s, json_each(?) n
       WHERE s.id = ? AND s.unit = 'night' AND s.status NOT IN ('cancelled', 'expired')
         AND NOT EXISTS (SELECT 1 FROM room_nights WHERE stay_id = s.id)`,
    )
    .bind(JSON.stringify(listNights(checkIn, checkOut)), stayId);

export async function conflictError(db: D1Database, roomId: string, stayId: string, checkIn: string, checkOut: string) {
  const other = await db
    .prepare(
      `SELECT unit, check_in AS checkIn, check_out AS checkOut FROM stays
       WHERE room_id = ? AND id <> ? AND check_in < ? AND check_out > ? AND ${OCCUPYING}
       ORDER BY unit = 'nap', check_in LIMIT 1`,
    )
    .bind(roomId, stayId, checkOut, checkIn, Date.now())
    .first<{ unit: string; checkIn: string; checkOut: string }>();
  // Un chevauchement peut aussi venir d'une sieste, qui n'a pas de dates parlantes à afficher.
  const detail = other?.unit === "night" ? ` du ${frenchDate(other.checkIn)} au ${frenchDate(other.checkOut)}` : "";
  return new HttpError(409, "room_unavailable", `Cette chambre est déjà prise${detail || " à ce moment"}.`);
}

/** Tolère la veille : un client arrivé après minuit occupe encore la nuit précédente. */
export function assertBookable(property: Property, checkIn: string) {
  const today = todayIn(property.timezone);
  if (checkIn < addDays(today, -1)) {
    throw new HttpError(400, "date_in_past", "La date d'arrivée est déjà passée.");
  }
  if (checkIn > addDays(today, 730)) {
    throw new HttpError(400, "date_too_far", "La date d'arrivée est trop lointaine (2 ans maximum).");
  }
}

export const findStay = (db: D1Database, propertyId: string, id: string) =>
  db
    .prepare(`SELECT ${STAY_COLUMNS} FROM stays WHERE id = ? AND property_id = ?`)
    .bind(id, propertyId)
    .first<Stay>();

export async function listStays(db: D1Database, propertyId: string, from: string, to: string): Promise<Stay[]> {
  const { results } = await db
    .prepare(
      `SELECT ${STAY_COLUMNS} FROM stays
       WHERE property_id = ? AND check_in < ? AND check_out > ? AND ${OCCUPYING} ORDER BY check_in`,
    )
    .bind(propertyId, to, from, Date.now())
    .all<Stay>();
  return results;
}

/**
 * Crée un séjour et réserve ses nuits. db.batch est une transaction : si une seule nuit est déjà prise,
 * la clé primaire de room_nights fait tout annuler.
 */
export async function createStay(
  db: D1Database,
  property: Property,
  userId: string,
  input: z.infer<typeof createStaySchema>,
): Promise<{ stay: Stay; created: boolean }> {
  assertBookable(property, input.checkIn);
  const now = Date.now();
  const nights = listNights(input.checkIn, input.checkOut).length;
  const paid = input.kind === "blocked" ? 0 : 1;
  try {
    const [, inserted] = await db.batch([
      expireHolds(db, input.roomId, now),
      db
        .prepare(
          `INSERT INTO stays (id, property_id, room_id, kind, status, check_in, check_out, guest_name, guest_phone,
             note, nightly_rate, total_amount, created_by, created_at, updated_at)
           SELECT ?, property_id, id, ?, 'confirmed', ?, ?, ?, ?, ?, price_per_night * ?, price_per_night * ?, ?, ?, ?
           FROM rooms WHERE id = ? AND property_id = ? AND active = 1`,
        )
        .bind(
          input.id, input.kind, input.checkIn, input.checkOut, input.guestName, input.guestPhone, input.note,
          paid, paid * nights, userId, now, now, input.roomId, property.id,
        ),
      claimNights(db, input.id, input.checkIn, input.checkOut),
    ]);
    if (!inserted?.meta.changes) throw new HttpError(404, "room_not_found", "Chambre introuvable.");
  } catch (error) {
    if (isUniqueViolation(error, "stays.id")) {
      const existing = await findStay(db, property.id, input.id);
      if (
        existing && existing.roomId === input.roomId &&
        existing.checkIn === input.checkIn && existing.checkOut === input.checkOut
      ) {
        return { stay: existing, created: false };
      }
      throw new HttpError(409, "duplicate_id", "Cette demande a déjà été enregistrée.");
    }
    if (isRoomTaken(error)) {
      throw await conflictError(db, input.roomId, input.id, input.checkIn, input.checkOut);
    }
    throw error;
  }
  return { stay: (await findStay(db, property.id, input.id))!, created: true };
}

const CANCELLABLE = "kind IN ('direct', 'blocked') AND status IN ('confirmed', 'checked_in')";
/** Seuls les séjours saisis par l'équipe se modifient ici ; une réservation en ligne a de l'argent derrière elle. */
const EDITABLE = `unit = 'night' AND ${CANCELLABLE}`;

export async function updateStay(
  db: D1Database,
  property: Property,
  id: string,
  input: z.infer<typeof updateStaySchema>,
): Promise<Stay> {
  const current = await findStay(db, property.id, id);
  if (!current) throw new HttpError(404, "stay_not_found", "Séjour introuvable.");
  if (input.checkIn !== current.checkIn) assertBookable(property, input.checkIn);
  const now = Date.now();
  const nights = listNights(input.checkIn, input.checkOut).length;
  try {
    const [, updated] = await db.batch([
      expireHolds(db, current.roomId, now),
      db
        .prepare(
          `UPDATE stays SET check_in = ?, check_out = ?, guest_name = ?, guest_phone = ?, note = ?,
             total_amount = nightly_rate * ?, updated_at = ?
           WHERE id = ? AND property_id = ? AND ${EDITABLE}`,
        )
        .bind(
          input.checkIn, input.checkOut, input.guestName, input.guestPhone, input.note, nights, now, id, property.id,
        ),
      db
        .prepare(`DELETE FROM room_nights WHERE stay_id IN (SELECT id FROM stays WHERE id = ? AND ${EDITABLE})`)
        .bind(id),
      claimNights(db, id, input.checkIn, input.checkOut),
    ]);
    if (!updated?.meta.changes) throw notEditable();
  } catch (error) {
    if (isRoomTaken(error)) {
      throw await conflictError(db, current.roomId, id, input.checkIn, input.checkOut);
    }
    throw error;
  }
  return (await findStay(db, property.id, id))!;
}

export async function cancelStay(db: D1Database, property: Property, id: string): Promise<void> {
  const { meta } = await db
    .prepare(
      `UPDATE stays SET status = 'cancelled', updated_at = ? WHERE id = ? AND property_id = ? AND ${CANCELLABLE}`,
    )
    .bind(Date.now(), id, property.id)
    .run();
  if (meta.changes) return;
  const status = await db
    .prepare("SELECT status FROM stays WHERE id = ? AND property_id = ?")
    .bind(id, property.id)
    .first<string>("status");
  if (!status) throw new HttpError(404, "stay_not_found", "Séjour introuvable.");
  // Annuler deux fois (double appui, réseau lent) donne le même résultat.
  if (status !== "cancelled") throw notEditable();
}

/** Réservation en ligne annulée par le gérant. Un acompte à rendre passe dans « À rembourser ». */
export async function cancelBooking(db: D1Database, property: Property, id: string, keepAdvance: boolean): Promise<void> {
  const { meta } = await db
    .prepare(
      `UPDATE stays SET status = 'cancelled', advance_kept = ?, updated_at = ?
       WHERE id = ? AND property_id = ? AND kind = 'online' AND status = 'confirmed'`,
    )
    .bind(Number(keepAdvance), Date.now(), id, property.id)
    .run();
  if (meta.changes) return;
  const current = await db
    .prepare("SELECT status, advance_kept AS kept FROM stays WHERE id = ? AND property_id = ? AND kind = 'online'")
    .bind(id, property.id)
    .first<{ status: string; kept: number }>();
  if (!current) throw new HttpError(404, "stay_not_found", "Réservation introuvable.");
  if (current.status !== "cancelled" || current.kept !== Number(keepAdvance)) throw notEditable();
}

const notEditable = () => new HttpError(409, "stay_not_editable", "Ce séjour ne peut plus être modifié ici.");
