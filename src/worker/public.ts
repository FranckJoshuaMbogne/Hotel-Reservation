import { Hono } from "hono";
import { type Booking, MAX_ONLINE_NIGHTS, type PublicProperty, type Room, ussdFor } from "../shared/api";
import { arrivalTimeSchema, declarePaymentSchema, holdSchema, napHoldSchema } from "../shared/schemas";
import { addDays, isDate, nightsBetween, todayIn } from "../shared/dates";
import { limit } from "./auth";
import { randomToken } from "./crypto";
import { readStayInfo } from "./desk";
import type { AppEnv, Env } from "./env";
import { HttpError, isUniqueViolation, readBody } from "./http";
import { listNapRooms, napEnd, readSchedule } from "./naps";
import { signPass } from "./passes";
import { declarePayment, readPaymentSettings } from "./payments";
import { claimNights, conflictError, expireHolds, isRoomTaken } from "./stays";

/** Blocages impayés simultanés pour un même numéro : empêche de geler tout un hôtel sans payer. */
const MAX_HOLDS_PER_PHONE = 2;

type PropertyRow = Omit<PublicProperty, "today" | "bookable" | "naps"> & {
  id: string; timezone: string; holdMinutes: number; advancePercent: number; channelCount: number; napRooms: number;
};

async function findProperty(db: D1Database, slug: string): Promise<PropertyRow> {
  const row = await db
    .prepare(
      `SELECT id, slug, name, type, city, district, phone, currency, timezone, hold_minutes AS holdMinutes,
         advance_percent AS advancePercent, brand_color AS brandColor, accent_color AS accentColor,
         logo_path AS logoPath,
         nap_minutes AS napMinutes,
         (SELECT COUNT(*) FROM rooms WHERE property_id = properties.id AND active = 1 AND nap_price > 0) AS napRooms,
         (SELECT COUNT(*) FROM payment_channels WHERE property_id = properties.id AND active = 1) AS channelCount
       FROM properties WHERE slug = ?`,
    )
    .bind(slug)
    .first<PropertyRow>();
  if (!row) throw new HttpError(404, "property_not_found", "Cet établissement n'existe pas ou plus.");
  return row;
}

const toPublic = (p: PropertyRow): PublicProperty => ({
  slug: p.slug, name: p.name, type: p.type, city: p.city, district: p.district, phone: p.phone, currency: p.currency,
  brandColor: p.brandColor, accentColor: p.accentColor, logoPath: p.logoPath,
  today: todayIn(p.timezone), naps: p.napRooms > 0, napMinutes: p.napMinutes, bookable: p.channelCount > 0,
});

/** Acompte arrondi à la centaine supérieure, plus simple à saisir sur un téléphone. */
export const advanceFor = (total: number, percent: number) =>
  Math.min(total, Math.ceil((total * percent) / 100 / 100) * 100);

function assertDates(property: PropertyRow, checkIn: string) {
  const today = todayIn(property.timezone);
  if (checkIn < today) throw new HttpError(400, "date_in_past", "La date d'arrivée est déjà passée.");
  if (checkIn > addDays(today, 365)) throw new HttpError(400, "date_too_far", "Réservez au plus un an à l'avance.");
}

interface BookingRow {
  id: string; propertyId: string; roomId: string; slug: string; roomName: string; depositAmount: number;
  checkIn: string; checkOut: string; startMin: number | null; endMin: number | null;
  guestName: string; guestPhone: string; totalAmount: number;
  advanceAmount: number; status: string; holdExpiresAt: number | null; timezone: string; currency: string;
  arrivalMin: number | null; advanceKept: number;
}

async function findBooking(db: D1Database, token: string): Promise<BookingRow> {
  const row = await db
    .prepare(
      `SELECT s.id, s.property_id AS propertyId, s.room_id AS roomId, p.slug, p.timezone, p.currency,
         r.name AS roomName, r.deposit_amount AS depositAmount, s.check_in AS checkIn, s.check_out AS checkOut,
         s.start_min AS startMin, s.end_min AS endMin, s.guest_name AS guestName, s.guest_phone AS guestPhone, s.total_amount AS totalAmount,
         s.advance_amount AS advanceAmount, s.status, s.hold_expires_at AS holdExpiresAt,
         s.arrival_min AS arrivalMin, s.advance_kept AS advanceKept
       FROM stays s JOIN rooms r ON r.id = s.room_id JOIN properties p ON p.id = s.property_id
       WHERE s.access_token = ?`,
    )
    .bind(token)
    .first<BookingRow>();
  if (!row) throw new HttpError(404, "booking_not_found", "Réservation introuvable. Vérifiez le lien.");
  return row;
}

async function toBooking({ DB: db, PASSWORD_PEPPER }: Env, row: BookingRow): Promise<Booking> {
  const [property, settings, payment, schedule, info] = await Promise.all([
    findProperty(db, row.slug),
    readPaymentSettings(db, row.propertyId),
    db
      .prepare("SELECT status, reference, received_amount AS received, (SELECT COALESCE(SUM(amount), 0) FROM refunds WHERE payment_id = payments.id) AS refunded FROM payments WHERE stay_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .bind(row.id)
      .first<{ status: string; reference: string; received: number | null; refunded: number }>(),
    readSchedule(db, row.propertyId),
    row.status === "checked_in" ? readStayInfo(db, row.propertyId) : null,
  ]);
  const expiresInMs = row.status === "hold" ? Math.max(0, (row.holdExpiresAt ?? 0) - Date.now()) : 0;
  const paid = payment?.status === "declared" || payment?.status === "confirmed";
  const states: Record<string, Booking["state"]> = {
    hold: expiresInMs > 0 ? "awaiting_payment" : "expired",
    expired: paid ? "late" : "expired",
    verifying: "verifying",
    cancelled: "cancelled",
    checked_in: "arrived",
    checked_out: "left",
  };
  return {
    property: toPublic(property),
    roomName: row.roomName, startMin: row.startMin, endMin: row.endMin, checkIn: row.checkIn, checkOut: row.checkOut, guestName: row.guestName,
    totalAmount: row.totalAmount, advanceAmount: row.advanceAmount, depositAmount: row.depositAmount,
    state: states[row.status] ?? "confirmed",
    expiresInMs,
    reference: paid ? payment.reference : null,
    rejectedReference: payment?.status === "rejected" ? payment.reference : null,
    refund: row.status !== "cancelled" || payment?.status !== "confirmed" ? null
      : row.advanceKept ? "kept" : payment.refunded >= (payment.received ?? 0) ? "done" : "due",
    pass: row.status === "confirmed" || row.status === "checked_in" ? await signPass(PASSWORD_PEPPER, row.id) : null,
    arrivalMin: row.arrivalMin, checkInMin: schedule.checkInMin, checkOutMin: schedule.checkOutMin, info,
    channels: settings.channels.map((c) => ({
      operator: c.operator, merchantName: c.merchantName, code: ussdFor(c.ussdCode, row.advanceAmount),
    })),
  };
}

interface HoldRequest {
  id: string; roomId: string; unit: "night" | "nap"; checkIn: string; checkOut: string;
  startMin: number | null; endMin: number | null; guestName: string; guestPhone: string;
  /** Nombre de nuits, ou 1 pour une sieste. */
  units: number;
}

async function holdRoom(db: D1Database, property: PropertyRow, input: HoldRequest) {
  if (!property.channelCount) {
    throw new HttpError(409, "not_bookable", "La réservation en ligne n'est pas ouverte. Appelez l'établissement.");
  }
  const now = Date.now();
  const token = randomToken();
  const price = input.unit === "nap" ? "nap_price" : "price_per_night";
  const rate = await db
    .prepare(`SELECT ${price} AS rate FROM rooms WHERE id = ? AND property_id = ? AND active = 1 AND ${price} > 0`)
    .bind(input.roomId, property.id)
    .first<number>("rate");
  if (!rate) throw new HttpError(404, "room_not_found", "Cette chambre n'est plus proposée.");
  const total = rate * input.units;
  try {
    const [, inserted] = await db.batch([
      expireHolds(db, input.roomId, now),
      db
        .prepare(
          `INSERT INTO stays (id, property_id, room_id, kind, status, unit, start_min, end_min, check_in, check_out,
             guest_name, guest_phone, nightly_rate, total_amount, advance_amount, access_token, hold_expires_at,
             created_at, updated_at)
           SELECT ?, property_id, id, 'online', 'hold', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
           FROM rooms WHERE id = ? AND active = 1 AND ? > (
             SELECT COUNT(*) FROM stays
             WHERE property_id = ? AND guest_phone = ? AND status = 'hold' AND hold_expires_at > ? AND id <> ?)`,
        )
        .bind(
          input.id, input.unit, input.startMin, input.endMin, input.checkIn, input.checkOut, input.guestName,
          input.guestPhone, rate, total, advanceFor(total, property.advancePercent), token,
          now + property.holdMinutes * 60_000, now, now,
          input.roomId, MAX_HOLDS_PER_PHONE, property.id, input.guestPhone, now, input.id,
        ),
      claimNights(db, input.id, input.checkIn, input.checkOut),
    ]);
    if (!inserted?.meta.changes) {
      throw new HttpError(409, "too_many_holds", "Vous avez déjà des réservations à payer ici. Terminez-les ou annulez-les d'abord.");
    }
    return { token, created: true };
  } catch (error) {
    if (!isUniqueViolation(error, "stays.id") && !isRoomTaken(error)) throw error;
    // La même demande renvoyée après une coupure : une sieste se heurte à elle-même avant l'unicité de l'id.
    const existing = await db
      .prepare("SELECT access_token AS token FROM stays WHERE id = ? AND room_id = ? AND guest_phone = ?")
      .bind(input.id, input.roomId, input.guestPhone)
      .first<string>("token");
    if (existing) return { token: existing, created: false };
    if (isRoomTaken(error)) throw await conflictError(db, input.roomId, input.id, input.checkIn, input.checkOut);
    throw new HttpError(409, "duplicate_id", "Cette demande a déjà été enregistrée.");
  }
}

export const publicBooking = new Hono<AppEnv>()
  // Lu par widget.js depuis le site des établissements : données publiques, sans cookie.
  .use("/properties/*", async (c, next) => {
    if (c.req.method === "GET") c.header("Access-Control-Allow-Origin", "*");
    await next();
  })
  .get("/properties/:slug", async (c) => c.json(toPublic(await findProperty(c.env.DB, c.req.param("slug")))))
  .get("/properties/:slug/rooms", async (c) => {
    const property = await findProperty(c.env.DB, c.req.param("slug"));
    const checkIn = c.req.query("checkIn") ?? "";
    const checkOut = c.req.query("checkOut") ?? "";
    if (!isDate(checkIn) || !isDate(checkOut)) throw new HttpError(400, "invalid_range", "Choisissez vos dates.");
    const nights = nightsBetween(checkIn, checkOut);
    if (nights < 1 || nights > MAX_ONLINE_NIGHTS) {
      throw new HttpError(400, "invalid_range", `Le séjour doit durer de 1 à ${MAX_ONLINE_NIGHTS} nuits.`);
    }
    assertDates(property, checkIn);
    const now = Date.now();
    const { results } = await c.env.DB
      .prepare(
        `SELECT id, name, category, capacity, price_per_night AS pricePerNight, deposit_amount AS depositAmount,
           nap_price AS napPrice, photo_path AS photoPath
         FROM rooms WHERE property_id = ? AND active = 1 AND price_per_night > 0
           AND NOT EXISTS (
             SELECT 1 FROM room_nights n JOIN stays s ON s.id = n.stay_id
             WHERE n.room_id = rooms.id AND n.night >= ? AND n.night < ?
               AND (s.status <> 'hold' OR s.hold_expires_at > ?))
           -- Même règle que room_nights_guard (migration 0004).
           AND NOT EXISTS (
             SELECT 1 FROM room_naps z JOIN stays s ON s.id = z.stay_id JOIN properties p ON p.id = s.property_id
             WHERE z.room_id = rooms.id AND z.day >= ? AND z.day <= ?
               AND (z.day > ? OR z.end_min > p.check_in_min) AND (z.day < ? OR z.start_min < p.check_out_min)
               AND (s.status <> 'hold' OR s.hold_expires_at > ?))
         ORDER BY price_per_night, name`,
      )
      .bind(property.id, checkIn, checkOut, now, checkIn, checkOut, checkIn, checkOut, now)
      .all<Room>();
    return c.json(results);
  })
  .post("/properties/:slug/holds", async (c) => {
    const input = await readBody(c, holdSchema);
    await limit(c, "hold", "");
    const property = await findProperty(c.env.DB, c.req.param("slug"));
    assertDates(property, input.checkIn);
    const nights = nightsBetween(input.checkIn, input.checkOut);
    const { token, created } = await holdRoom(c.env.DB, property, {
      ...input, unit: "night", startMin: null, endMin: null, units: nights,
    });
    return c.json({ token }, created ? 201 : 200);
  })
  .get("/properties/:slug/naps", async (c) => {
    const property = await findProperty(c.env.DB, c.req.param("slug"));
    const day = c.req.query("day") ?? "";
    if (!isDate(day)) throw new HttpError(400, "invalid_range", "Choisissez un jour.");
    assertDates(property, day);
    return c.json(await listNapRooms(c.env.DB, property, day));
  })
  .post("/properties/:slug/nap-holds", async (c) => {
    const { day, ...input } = await readBody(c, napHoldSchema);
    await limit(c, "hold", "");
    const property = await findProperty(c.env.DB, c.req.param("slug"));
    assertDates(property, day);
    const endMin = await napEnd(c.env.DB, property, day, input.startMin);
    const { token, created } = await holdRoom(c.env.DB, property, {
      ...input, unit: "nap", checkIn: day, checkOut: addDays(day, 1), endMin, units: 1,
    });
    return c.json({ token }, created ? 201 : 200);
  })
  .get("/bookings/:token", async (c) =>
    c.json(await toBooking(c.env, await findBooking(c.env.DB, c.req.param("token")))))
  .post("/bookings/:token/payment", async (c) => {
    const input = await readBody(c, declarePaymentSchema);
    const token = c.req.param("token");
    await limit(c, "declare", token);
    await declarePayment(c.env.DB, await findBooking(c.env.DB, token), input.operator, input.reference);
    return c.json(await toBooking(c.env, await findBooking(c.env.DB, token)));
  })
  .post("/bookings/:token/arrival-time", async (c) => {
    const { arrivalMin } = await readBody(c, arrivalTimeSchema);
    const token = c.req.param("token");
    const { meta } = await c.env.DB
      .prepare(
        "UPDATE stays SET arrival_min = ?, updated_at = ? WHERE access_token = ? AND status = 'confirmed' AND unit = 'night'",
      )
      .bind(arrivalMin, Date.now(), token)
      .run();
    if (!meta.changes) throw new HttpError(409, "not_editable", "L'heure d'arrivée ne peut plus être changée.");
    return c.json(await toBooking(c.env, await findBooking(c.env.DB, token)));
  })
  .post("/bookings/:token/cancel", async (c) => {
    const { meta } = await c.env.DB
      .prepare("UPDATE stays SET status = 'cancelled', updated_at = ? WHERE access_token = ? AND status IN ('hold', 'cancelled')")
      .bind(Date.now(), c.req.param("token"))
      .run();
    if (!meta.changes) throw new HttpError(409, "not_cancellable", "Contactez l'établissement pour annuler.");
    return c.json({ ok: true });
  });
