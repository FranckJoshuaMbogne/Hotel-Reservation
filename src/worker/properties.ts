import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import type { Calendar, PaymentsToHandle, PaymentSettings, Property, Role, ManagedRoom, StayInfo } from "../shared/api";
import { arrivalSchema, cancelBookingSchema, confirmPaymentSchema, createRoomsSchema, createStaySchema, departureSchema, napStaySchema, paymentSettingsSchema, propertySchema, refundSchema, rejectPaymentSchema, roomStatusSchema, scheduleSchema, stayInfoSchema, updateRoomSchema, updateStaySchema } from "../shared/schemas";
import { addDays, isDate, todayIn } from "../shared/dates";
import { PROPERTY_COLUMNS, requireUser } from "./auth";
import { arrive, depart, findVisit, readDesk, readStayInfo, saveStayInfo, setRoomStatus } from "./desk";
import type { AppEnv } from "./env";
import { HttpError, isUniqueViolation, readBody } from "./http";
import { confirmPayment, listToHandle, readPaymentSettings, recordRefund, rejectPayment, savePaymentSettings } from "./payments";
import { readPass } from "./passes";
import { createNap, readSchedule, saveSchedule } from "./naps";
import { cancelBooking, cancelStay, createStay, listStays, updateStay } from "./stays";

const ROOM_COLUMNS = `id, name, category, capacity, price_per_night AS pricePerNight, deposit_amount AS depositAmount, nap_price AS napPrice, photo_path AS photoPath,
  housekeeping_status AS status`;

const slugify = (name: string) =>
  name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) ||
  "etablissement";

/** Charge l'établissement seulement si l'utilisateur en est membre. Sinon 404, sans révéler qu'il existe. */
const requireProperty = createMiddleware<AppEnv>(async (c, next) => {
  const row = await c.env.DB
    .prepare(
      `SELECT ${PROPERTY_COLUMNS}, m.role FROM properties p
       JOIN memberships m ON m.organization_id = p.organization_id WHERE p.id = ? AND m.user_id = ?`,
    )
    .bind(c.req.param("propertyId"), c.get("user").id)
    .first<Property & { role: Role }>();
  if (!row) throw new HttpError(404, "property_not_found", "Établissement introuvable.");
  const { role, ...property } = row;
  c.set("property", property);
  c.set("role", role);
  await next();
});

/** La réception gère les séjours ; tarifs, chambres et fiche restent au propriétaire ou au gérant. */
const requireManager = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get("role") === "receptionist") {
    throw new HttpError(403, "forbidden", "Seul le gérant peut faire cette modification.");
  }
  await next();
});

const duplicateRoom = () => new HttpError(409, "room_name_taken", "Une chambre porte déjà ce nom.");

export const properties = new Hono<AppEnv>()
  .use(requireUser)
  .post("/", async (c) => {
    const input = await readBody(c, propertySchema);
    const membership = await c.env.DB
      .prepare(
        `SELECT m.organization_id AS orgId, m.role FROM memberships m JOIN organizations o ON o.id = m.organization_id
         WHERE m.user_id = ? ORDER BY o.created_at LIMIT 1`,
      )
      .bind(c.get("user").id)
      .first<{ orgId: string; role: Role }>();
    if (membership?.role !== "owner") {
      throw new HttpError(403, "forbidden", "Seul le propriétaire peut ajouter un établissement.");
    }
    const id = crypto.randomUUID();
    const base = slugify(input.name);
    const insert = (slug: string) =>
      c.env.DB
        .prepare(
          `INSERT INTO properties (id, organization_id, slug, name, type, city, district, phone, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, membership.orgId, slug, input.name, input.type, input.city, input.district, input.phone, Date.now())
        .run();
    try {
      await insert(base);
    } catch (error) {
      if (!isUniqueViolation(error, "properties.slug")) throw error;
      await insert(`${base}-${id.slice(0, 6)}`);
    }
    return c.json({ id }, 201);
  })
  .use("/:propertyId/*", requireProperty)
  .patch("/:propertyId/details", requireManager, async (c) => {
    const input = await readBody(c, propertySchema);
    // Le slug ne change pas : les liens déjà partagés doivent continuer à fonctionner.
    await c.env.DB
      .prepare("UPDATE properties SET name = ?, type = ?, city = ?, district = ?, phone = ? WHERE id = ?")
      .bind(input.name, input.type, input.city, input.district, input.phone, c.get("property").id)
      .run();
    return c.json({ ok: true });
  })
  .post("/:propertyId/rooms", requireManager, async (c) => {
    const input = await readBody(c, createRoomsSchema);
    const now = Date.now();
    try {
      await c.env.DB.batch(
        input.names.map((name) =>
          c.env.DB
            .prepare(
              `INSERT INTO rooms (id, property_id, name, category, capacity, price_per_night, deposit_amount, nap_price,
                 created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              crypto.randomUUID(), c.get("property").id, name, input.category, input.capacity,
              input.pricePerNight, input.depositAmount, input.napPrice, now,
            ),
        ),
      );
    } catch (error) {
      if (isUniqueViolation(error, "rooms")) throw duplicateRoom();
      throw error;
    }
    return c.json({ ok: true }, 201);
  })
  .patch("/:propertyId/rooms/:roomId", requireManager, async (c) => {
    const input = await readBody(c, updateRoomSchema);
    try {
      const { meta } = await c.env.DB
        .prepare(
          `UPDATE rooms SET name = ?, category = ?, capacity = ?, price_per_night = ?, deposit_amount = ?, nap_price = ?
           WHERE id = ? AND property_id = ? AND active = 1`,
        )
        .bind(
          input.name, input.category, input.capacity, input.pricePerNight, input.depositAmount, input.napPrice,
          c.req.param("roomId"), c.get("property").id,
        )
        .run();
      if (!meta.changes) throw new HttpError(404, "room_not_found", "Chambre introuvable.");
    } catch (error) {
      if (isUniqueViolation(error, "rooms")) throw duplicateRoom();
      throw error;
    }
    return c.json({ ok: true });
  })
  // Retrait logique : l'historique des séjours et des paiements reste consultable.
  .delete("/:propertyId/rooms/:roomId", requireManager, async (c) => {
    const property = c.get("property");
    const roomId = c.req.param("roomId");
    const today = todayIn(property.timezone);
    const now = Date.now();
    const { meta } = await c.env.DB
      .prepare(
        `UPDATE rooms SET active = 0 WHERE id = ? AND property_id = ? AND active = 1 AND housekeeping_status <> 'occupied'
           AND NOT EXISTS (
             SELECT 1 FROM room_nights n JOIN stays s ON s.id = n.stay_id
             WHERE n.room_id = rooms.id AND n.night >= ? AND (s.status <> 'hold' OR s.hold_expires_at > ?))
           AND NOT EXISTS (
             SELECT 1 FROM room_naps z JOIN stays s ON s.id = z.stay_id
             WHERE z.room_id = rooms.id AND z.day >= ? AND (s.status <> 'hold' OR s.hold_expires_at > ?))`,
      )
      .bind(roomId, property.id, today, now, today, now)
      .run();
    if (!meta.changes) {
      const exists = await c.env.DB
        .prepare("SELECT 1 FROM rooms WHERE id = ? AND property_id = ? AND active = 1")
        .bind(roomId, property.id)
        .first();
      if (!exists) throw new HttpError(404, "room_not_found", "Chambre introuvable.");
      throw new HttpError(409, "room_in_use", "Des séjours sont en cours ou à venir dans cette chambre. Annulez-les d'abord.");
    }
    return c.json({ ok: true });
  })
  .get("/:propertyId/calendar", async (c) => {
    const property = c.get("property");
    const today = todayIn(property.timezone);
    const from = c.req.query("from") ?? today;
    const days = Number(c.req.query("days") ?? 14);
    if (!isDate(from) || !Number.isInteger(days) || days < 1 || days > 62) {
      throw new HttpError(400, "invalid_range", "Période invalide.");
    }
    const [rooms, stays, schedule] = await Promise.all([
      c.env.DB
        .prepare(`SELECT ${ROOM_COLUMNS} FROM rooms WHERE property_id = ? AND active = 1`)
        .bind(property.id)
        .all<ManagedRoom>(),
      listStays(c.env.DB, property.id, from, addDays(from, days)),
      readSchedule(c.env.DB, property.id),
    ]);
    const byName = new Intl.Collator("fr", { numeric: true });
    return c.json<Calendar>({
      today, from, days, stays, schedule,
      rooms: rooms.results.sort((a, b) => byName.compare(a.name, b.name)),
    });
  })
  .post("/:propertyId/stays", async (c) => {
    const input = await readBody(c, createStaySchema);
    const { stay, created } = await createStay(c.env.DB, c.get("property"), c.get("user").id, input);
    return c.json(stay, created ? 201 : 200);
  })
  .post("/:propertyId/naps", async (c) => {
    const { stay, created } = await createNap(
      c.env.DB, c.get("property"), c.get("user").id, await readBody(c, napStaySchema));
    return c.json(stay, created ? 201 : 200);
  })
  .put("/:propertyId/schedule", requireManager, async (c) => {
    await saveSchedule(c.env.DB, c.get("property").id, await readBody(c, scheduleSchema));
    return c.json({ ok: true });
  })
  .patch("/:propertyId/stays/:stayId", async (c) => {
    const input = await readBody(c, updateStaySchema);
    return c.json(await updateStay(c.env.DB, c.get("property"), c.req.param("stayId"), input));
  })
  .post("/:propertyId/stays/:stayId/cancel", async (c) => {
    await cancelStay(c.env.DB, c.get("property"), c.req.param("stayId"));
    return c.json({ ok: true });
  })
  .post("/:propertyId/stays/:stayId/cancel-booking", requireManager, async (c) => {
    const { keepAdvance } = await readBody(c, cancelBookingSchema);
    await cancelBooking(c.env.DB, c.get("property"), c.req.param("stayId"), keepAdvance);
    return c.json({ ok: true });
  })
  .get("/:propertyId/desk", async (c) => c.json(await readDesk(c.env.DB, c.get("property"))))
  .get("/:propertyId/passes/:pass", async (c) => {
    const stayId = await readPass(c.env.PASSWORD_PEPPER, c.req.param("pass"));
    return c.json(await findVisit(c.env.DB, c.get("property").id, stayId));
  })
  .get("/:propertyId/stays/:stayId", async (c) =>
    c.json(await findVisit(c.env.DB, c.get("property").id, c.req.param("stayId"))))
  .post("/:propertyId/stays/:stayId/arrival", async (c) => {
    const input = await readBody(c, arrivalSchema);
    return c.json(await arrive(c.env.DB, c.get("property"), c.get("user").id, c.req.param("stayId"), input));
  })
  .post("/:propertyId/stays/:stayId/departure", async (c) => {
    const input = await readBody(c, departureSchema);
    return c.json(await depart(c.env.DB, c.get("property"), c.get("user").id, c.req.param("stayId"), input));
  })
  .put("/:propertyId/rooms/:roomId/status", async (c) => {
    const { status } = await readBody(c, roomStatusSchema);
    await setRoomStatus(c.env.DB, c.get("property").id, c.req.param("roomId"), status);
    return c.json({ ok: true });
  })
  .get("/:propertyId/stay-info", async (c) =>
    c.json<StayInfo>(await readStayInfo(c.env.DB, c.get("property").id)))
  .put("/:propertyId/stay-info", requireManager, async (c) => {
    await saveStayInfo(c.env.DB, c.get("property").id, await readBody(c, stayInfoSchema));
    return c.json({ ok: true });
  })
  .get("/:propertyId/payment-settings", async (c) =>
    c.json<PaymentSettings>(await readPaymentSettings(c.env.DB, c.get("property").id)))
  .put("/:propertyId/payment-settings", requireManager, async (c) => {
    await savePaymentSettings(c.env.DB, c.get("property").id, await readBody(c, paymentSettingsSchema));
    return c.json({ ok: true });
  })
  .get("/:propertyId/payments", async (c) =>
    c.json<PaymentsToHandle>(await listToHandle(c.env.DB, c.get("property").id)))
  .post("/:propertyId/payments/:paymentId/confirm", async (c) => {
    const { receivedAmount } = await readBody(c, confirmPaymentSchema);
    return c.json(
      await confirmPayment(c.env.DB, c.get("property"), c.get("user").id, c.req.param("paymentId"), receivedAmount),
    );
  })
  .post("/:propertyId/payments/:paymentId/reject", async (c) => {
    const { release } = await readBody(c, rejectPaymentSchema);
    await rejectPayment(c.env.DB, c.get("property"), c.get("user").id, c.req.param("paymentId"), release);
    return c.json({ ok: true });
  })
  .post("/:propertyId/payments/:paymentId/refunds", requireManager, async (c) => {
    const input = await readBody(c, refundSchema);
    await recordRefund(c.env.DB, c.get("property").id, c.get("user").id, c.req.param("paymentId"), input);
    return c.json({ ok: true }, 201);
  });
