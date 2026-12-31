import type { z } from "zod";
import type { Alert, Desk, Property, StayInfo, Visit } from "../shared/api";
import type { arrivalSchema, departureSchema } from "../shared/schemas";
import { minutesIn, todayIn } from "../shared/dates";
import { HttpError } from "./http";
import { readSchedule } from "./naps";

const VISITS = `
  SELECT s.id, s.room_id AS roomId, r.name AS roomName, r.housekeeping_status AS roomStatus, s.unit, s.kind, s.status,
    s.start_min AS startMin, s.end_min AS endMin, s.check_in AS checkIn, s.check_out AS checkOut,
    s.guest_name AS guestName, s.guest_phone AS guestPhone, s.arrival_min AS arrivalMin,
    s.total_amount AS totalAmount, r.deposit_amount AS depositAmount, s.balance_received AS balanceReceived,
    s.deposit_received AS depositReceived, s.checked_in_at AS checkedInAt, s.checked_out_at AS checkedOutAt,
    (SELECT COALESCE(SUM(p.received_amount), 0) FROM payments p WHERE p.stay_id = s.id AND p.status = 'confirmed')
      - (SELECT COALESCE(SUM(f.amount), 0) FROM refunds f JOIN payments p ON p.id = f.payment_id WHERE p.stay_id = s.id)
      AS paidAmount
  FROM stays s JOIN rooms r ON r.id = s.room_id
  WHERE s.property_id = ? AND s.kind <> 'blocked'`;

export async function findVisit(db: D1Database, propertyId: string, stayId: string): Promise<Visit> {
  const visit = await db.prepare(`${VISITS} AND s.id = ?`).bind(propertyId, stayId).first<Visit>();
  if (!visit) throw new HttpError(404, "stay_not_found", "Séjour introuvable dans cet établissement.");
  return visit;
}

/** Clients attendus ou présents aujourd'hui, et ce qui demande une action. L'heure du serveur fait foi. */
export async function readDesk(db: D1Database, property: Property): Promise<Desk> {
  const today = todayIn(property.timezone);
  const now = minutesIn(property.timezone);
  const [visits, schedule] = await Promise.all([
    db
      .prepare(
        `${VISITS} AND (s.status = 'checked_in' OR (s.status = 'confirmed' AND s.check_in <= ? AND s.check_out > ?))
         ORDER BY s.check_out, r.name`,
      )
      .bind(property.id, today, today)
      .all<Visit>(),
    readSchedule(db, property.id),
  ]);
  const alerts: Alert[] = [];
  for (const visit of visits.results) {
    const isLate = visit.unit === "nap"
      ? visit.checkIn < today || now > visit.endMin!
      : visit.checkOut < today || (visit.checkOut === today && now > schedule.checkOutMin);
    if (visit.status === "checked_in" && isLate) alerts.push({ kind: "late_departure", visit });
    if (visit.status === "confirmed" && visit.roomStatus === "dirty") alerts.push({ kind: "room_not_ready", visit });
  }
  return { today, visits: visits.results, alerts };
}

/** Un pass déjà utilisé ne fait entrer personne d'autre : seul un séjour confirmé peut passer à « arrivé ». */
export async function arrive(
  db: D1Database, property: Property, userId: string, stayId: string, input: z.infer<typeof arrivalSchema>,
): Promise<Visit> {
  const now = Date.now();
  const today = todayIn(property.timezone);
  const { meta } = await db
    .prepare(
      `UPDATE stays SET status = 'checked_in', checked_in_at = ?1, checked_in_by = ?2, balance_received = ?3,
         deposit_received = ?4, updated_at = ?1
       WHERE id = ?5 AND property_id = ?6 AND kind <> 'blocked' AND status = 'confirmed'
         AND check_in <= ?7 AND check_out > ?7
         AND EXISTS (SELECT 1 FROM rooms WHERE id = stays.room_id AND housekeeping_status = 'ready')`,
    )
    .bind(now, userId, input.balanceReceived, input.depositReceived, stayId, property.id, today)
    .run();
  const visit = await findVisit(db, property.id, stayId);
  if (meta.changes) return visit;
  if (visit.status === "checked_in") {
    // La même arrivée renvoyée après une coupure réseau.
    if (visit.balanceReceived === input.balanceReceived && visit.depositReceived === input.depositReceived) return visit;
    throw new HttpError(409, "already_arrived", "L'arrivée de ce client est déjà enregistrée.");
  }
  if (visit.status !== "confirmed") throw new HttpError(409, "not_confirmed", "Cette réservation n'est pas confirmée.");
  if (visit.checkIn > today) throw new HttpError(409, "too_early", "Ce séjour n'a pas encore commencé.");
  if (visit.checkOut <= today) throw new HttpError(409, "stay_over", "Les dates de ce séjour sont passées.");
  throw visit.roomStatus === "occupied"
    ? new HttpError(409, "room_occupied", "Le client précédent est encore dans la chambre. Enregistrez d'abord son départ.")
    : new HttpError(409, "room_not_ready", "La chambre est encore à nettoyer.");
}

/** Départ : la chambre passe « à nettoyer » et les nuits non utilisées redeviennent vendables. */
export async function depart(
  db: D1Database, property: Property, userId: string, stayId: string, input: z.infer<typeof departureSchema>,
): Promise<Visit> {
  const now = Date.now();
  const today = todayIn(property.timezone);
  const gone = "SELECT id FROM stays WHERE id = ? AND property_id = ? AND status = 'checked_out'";
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE stays SET status = 'checked_out', checked_out_at = ?1, checked_out_by = ?2, deposit_returned = ?3,
           check_out = CASE unit WHEN 'night' THEN MIN(check_out, MAX(?4, date(check_in, '+1 day'))) ELSE check_out END,
           updated_at = ?1
         WHERE id = ?5 AND property_id = ?6 AND status = 'checked_in' AND deposit_received >= ?3`,
      )
      .bind(now, userId, input.depositReturned, today, stayId, property.id),
    db
      .prepare(
        `DELETE FROM room_nights WHERE stay_id IN (${gone})
           AND night >= (SELECT check_out FROM stays WHERE id = room_nights.stay_id)`,
      )
      .bind(stayId, property.id),
    db.prepare(`DELETE FROM room_naps WHERE stay_id IN (${gone})`).bind(stayId, property.id),
  ]);
  const visit = await findVisit(db, property.id, stayId);
  // Un second appui sur « départ » retrouve le client déjà parti.
  if (updated?.meta.changes || visit.status === "checked_out") return visit;
  if (visit.status === "checked_in") {
    throw new HttpError(400, "deposit_too_high", "La caution rendue dépasse la caution reçue.");
  }
  throw new HttpError(409, "not_arrived", "L'arrivée de ce client n'est pas enregistrée.");
}

export async function setRoomStatus(db: D1Database, propertyId: string, roomId: string, status: "ready" | "dirty") {
  const { meta } = await db
    .prepare(
      `UPDATE rooms SET housekeeping_status = ?
       WHERE id = ? AND property_id = ? AND active = 1 AND housekeeping_status <> 'occupied'`,
    )
    .bind(status, roomId, propertyId)
    .run();
  if (meta.changes) return;
  const exists = await db
    .prepare("SELECT 1 FROM rooms WHERE id = ? AND property_id = ? AND active = 1")
    .bind(roomId, propertyId)
    .first();
  if (!exists) throw new HttpError(404, "room_not_found", "Chambre introuvable.");
  throw new HttpError(409, "room_occupied", "Un client est dans cette chambre. Enregistrez d'abord son départ.");
}

export async function readStayInfo(db: D1Database, propertyId: string): Promise<StayInfo> {
  const row = await db
    .prepare(
      `SELECT wifi_name AS wifiName, wifi_password AS wifiPassword, house_rules AS houseRules
       FROM properties WHERE id = ?`,
    )
    .bind(propertyId)
    .first<StayInfo>();
  return row!;
}

export async function saveStayInfo(db: D1Database, propertyId: string, input: StayInfo) {
  await db
    .prepare("UPDATE properties SET wifi_name = ?, wifi_password = ?, house_rules = ? WHERE id = ?")
    .bind(input.wifiName, input.wifiPassword, input.houseRules, propertyId)
    .run();
}
