import { Hono } from "hono";
import { type Booking, MAX_ONLINE_NIGHTS, type PublicProperty, type Room, ussdFor } from "../shared/api";
import { declarePaymentSchema, holdSchema } from "../shared/schemas";
import { addDays, isDate, nightsBetween, todayIn } from "../shared/dates";
import { limit } from "./auth";
import { randomToken } from "./crypto";
import type { AppEnv } from "./env";
import { HttpError, isUniqueViolation, readBody } from "./http";
import { declarePayment, readPaymentSettings } from "./payments";
import { claimNights, conflictError, expireHolds } from "./stays";

/** Blocages impayés simultanés pour un même numéro : empêche de geler tout un hôtel sans payer. */
const MAX_HOLDS_PER_PHONE = 2;

type PropertyRow = Omit<PublicProperty, "today" | "bookable"> & {
  id: string; timezone: string; holdMinutes: number; advancePercent: number; channelCount: number;
};

async function findProperty(db: D1Database, slug: string): Promise<PropertyRow> {
  const row = await db
    .prepare(
      `SELECT id, slug, name, type, city, district, phone, currency, timezone, hold_minutes AS holdMinutes,
         advance_percent AS advancePercent, brand_color AS brandColor, accent_color AS accentColor,
         logo_path AS logoPath,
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
  today: todayIn(p.timezone), bookable: p.channelCount > 0,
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
  checkIn: string; checkOut: string; guestName: string; guestPhone: string; totalAmount: number;
  advanceAmount: number; status: string; holdExpiresAt: number | null; timezone: string; currency: string;
}

async function findBooking(db: D1Database, token: string): Promise<BookingRow> {
  const row = await db
    .prepare(
      `SELECT s.id, s.property_id AS propertyId, s.room_id AS roomId, p.slug, p.timezone, p.currency,
         r.name AS roomName, r.deposit_amount AS depositAmount, s.check_in AS checkIn, s.check_out AS checkOut,
         s.guest_name AS guestName, s.guest_phone AS guestPhone, s.total_amount AS totalAmount,
         s.advance_amount AS advanceAmount, s.status, s.hold_expires_at AS holdExpiresAt
       FROM stays s JOIN rooms r ON r.id = s.room_id JOIN properties p ON p.id = s.property_id
       WHERE s.access_token = ?`,
    )
    .bind(token)
    .first<BookingRow>();
  if (!row) throw new HttpError(404, "booking_not_found", "Réservation introuvable. Vérifiez le lien.");
  return row;
}

async function toBooking(db: D1Database, row: BookingRow): Promise<Booking> {
  const [property, settings, payment] = await Promise.all([
    findProperty(db, row.slug),
    readPaymentSettings(db, row.propertyId),
    db
      .prepare("SELECT status, reference FROM payments WHERE stay_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .bind(row.id)
      .first<{ status: string; reference: string }>(),
  ]);
  const expiresInMs = row.status === "hold" ? Math.max(0, (row.holdExpiresAt ?? 0) - Date.now()) : 0;
  const paid = payment?.status === "declared" || payment?.status === "confirmed";
  const states: Record<string, Booking["state"]> = {
    hold: expiresInMs > 0 ? "awaiting_payment" : "expired",
    expired: paid ? "late" : "expired",
    verifying: "verifying",
    cancelled: "cancelled",
  };
  return {
    property: toPublic(property),
    roomName: row.roomName, checkIn: row.checkIn, checkOut: row.checkOut, guestName: row.guestName,
    totalAmount: row.totalAmount, advanceAmount: row.advanceAmount, depositAmount: row.depositAmount,
    state: states[row.status] ?? "confirmed",
    expiresInMs,
    reference: paid ? payment.reference : null,
    rejectedReference: payment?.status === "rejected" ? payment.reference : null,
    channels: settings.channels.map((c) => ({
      operator: c.operator, merchantName: c.merchantName, code: ussdFor(c.ussdCode, row.advanceAmount),
    })),
  };
}

export const publicBooking = new Hono<AppEnv>()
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
    const { results } = await c.env.DB
      .prepare(
        `SELECT id, name, category, capacity, price_per_night AS pricePerNight, deposit_amount AS depositAmount
         FROM rooms WHERE property_id = ? AND active = 1 AND price_per_night > 0
           AND NOT EXISTS (
             SELECT 1 FROM room_nights n JOIN stays s ON s.id = n.stay_id
             WHERE n.room_id = rooms.id AND n.night >= ? AND n.night < ?
               AND (s.status <> 'hold' OR s.hold_expires_at > ?))
         ORDER BY price_per_night, name`,
      )
      .bind(property.id, checkIn, checkOut, Date.now())
      .all<Room>();
    return c.json(results);
  })
  .post("/properties/:slug/holds", async (c) => {
    const input = await readBody(c, holdSchema);
    await limit(c, "hold", "");
    const db = c.env.DB;
    const property = await findProperty(db, c.req.param("slug"));
    if (!property.channelCount) {
      throw new HttpError(409, "not_bookable", "La réservation en ligne n'est pas encore ouverte. Appelez l'établissement.");
    }
    assertDates(property, input.checkIn);
    const now = Date.now();
    const token = randomToken();
    const room = await db
      .prepare(
        "SELECT price_per_night AS price FROM rooms WHERE id = ? AND property_id = ? AND active = 1 AND price_per_night > 0",
      )
      .bind(input.roomId, property.id)
      .first<{ price: number }>();
    if (!room) throw new HttpError(404, "room_not_found", "Cette chambre n'est plus proposée.");
    const total = room.price * nightsBetween(input.checkIn, input.checkOut);
    try {
      const [, inserted] = await db.batch([
        expireHolds(db, input.roomId, now),
        db
          .prepare(
            `INSERT INTO stays (id, property_id, room_id, kind, status, check_in, check_out, guest_name, guest_phone,
               nightly_rate, total_amount, advance_amount, access_token, hold_expires_at, created_at, updated_at)
             SELECT ?, property_id, id, 'online', 'hold', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
             FROM rooms WHERE id = ? AND active = 1 AND ? > (
               SELECT COUNT(*) FROM stays
               WHERE property_id = ? AND guest_phone = ? AND status = 'hold' AND hold_expires_at > ? AND id <> ?)`,
          )
          .bind(
            input.id, input.checkIn, input.checkOut, input.guestName, input.guestPhone, room.price, total,
            advanceFor(total, property.advancePercent), token, now + property.holdMinutes * 60_000, now, now,
            input.roomId, MAX_HOLDS_PER_PHONE, property.id, input.guestPhone, now, input.id,
          ),
        claimNights(db, input.id, input.checkIn, input.checkOut),
      ]);
      if (!inserted?.meta.changes) {
        throw new HttpError(409, "too_many_holds", "Vous avez déjà des réservations à payer ici. Terminez-les ou annulez-les d'abord.");
      }
    } catch (error) {
      if (isUniqueViolation(error, "stays.id")) {
        const existing = await db
          .prepare("SELECT access_token AS token FROM stays WHERE id = ? AND room_id = ? AND guest_phone = ?")
          .bind(input.id, input.roomId, input.guestPhone)
          .first<string>("token");
        if (existing) return c.json({ token: existing });
        throw new HttpError(409, "duplicate_id", "Cette demande a déjà été enregistrée.");
      }
      if (isUniqueViolation(error, "room_nights")) {
        throw await conflictError(db, input.roomId, input.id, input.checkIn, input.checkOut);
      }
      throw error;
    }
    return c.json({ token }, 201);
  })
  .get("/bookings/:token", async (c) =>
    c.json(await toBooking(c.env.DB, await findBooking(c.env.DB, c.req.param("token")))))
  .post("/bookings/:token/payment", async (c) => {
    const input = await readBody(c, declarePaymentSchema);
    const token = c.req.param("token");
    await limit(c, "declare", token);
    await declarePayment(c.env.DB, await findBooking(c.env.DB, token), input.operator, input.reference);
    return c.json(await toBooking(c.env.DB, await findBooking(c.env.DB, token)));
  })
  .post("/bookings/:token/cancel", async (c) => {
    const { meta } = await c.env.DB
      .prepare("UPDATE stays SET status = 'cancelled', updated_at = ? WHERE access_token = ? AND status IN ('hold', 'cancelled')")
      .bind(Date.now(), c.req.param("token"))
      .run();
    if (!meta.changes) throw new HttpError(409, "not_cancellable", "Contactez l'établissement pour annuler.");
    return c.json({ ok: true });
  });
