import { expect, test } from "vitest";
import type { Stay } from "../src/shared/api";
import { addDays, listNights, todayIn } from "../src/shared/dates";
import { day, env, setup } from "./helpers";

const nightsOf = (id: string) =>
  env.DB.prepare("SELECT COUNT(*) n FROM room_nights WHERE stay_id = ?").bind(id).first<number>("n");

test("20 demandes simultanées sur la même chambre : une seule passe", async () => {
  const { client, base, calendar, stay } = await setup();
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      client.call("POST", `${base}/stays`, stay({ checkIn: day(1 + (i % 2)), checkOut: day(4) }))),
  );
  expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  expect(results.filter((r) => r.status === 409)).toHaveLength(19);
  expect((await calendar()).stays).toHaveLength(1);
});

test("un conflit partiel n'enregistre rien", async () => {
  const { client, base, stay } = await setup();
  await client.call("POST", `${base}/stays`, stay({ checkIn: day(4), checkOut: day(5) }));
  const overlapping = stay({ checkIn: day(2), checkOut: day(6) });
  const refused = await client.call("POST", `${base}/stays`, overlapping);
  expect(refused.status).toBe(409);
  expect(refused.body.error.message).toMatch(/déjà prise du .+ au .+/);
  expect(await nightsOf(overlapping.id)).toBe(0);
  expect(await env.DB.prepare("SELECT 1 FROM stays WHERE id = ?").bind(overlapping.id).first()).toBeNull();
});

test("le jour du départ est revendable, et l'autre chambre reste libre", async () => {
  const { client, base, rooms, stay } = await setup();
  expect((await client.call("POST", `${base}/stays`, stay())).status).toBe(201);
  expect((await client.call("POST", `${base}/stays`, stay({ checkIn: day(3), checkOut: day(4) }))).status).toBe(201);
  expect((await client.call("POST", `${base}/stays`, stay({ roomId: rooms[1]!.id }))).status).toBe(201);
});

test("renvoyer la même demande ne crée pas de doublon", async () => {
  const { client, base, stay } = await setup();
  const input = stay();
  expect((await client.call("POST", `${base}/stays`, input)).status).toBe(201);
  expect((await client.call("POST", `${base}/stays`, input)).status).toBe(200);
  expect((await client.call("POST", `${base}/stays`, { ...input, checkOut: day(9) })).status).toBe(409);
});

test("prolonger recalcule le total et refuse un chevauchement sans perdre les nuits", async () => {
  const { client, base, stay } = await setup();
  const input = stay();
  await client.call("POST", `${base}/stays`, input);
  await client.call("POST", `${base}/stays`, stay({ checkIn: day(5), checkOut: day(6) }));
  const extended = await client.call<Stay>("PATCH", `${base}/stays/${input.id}`, { ...input, checkOut: day(5) });
  expect(extended.body).toMatchObject({ checkOut: day(5), totalAmount: 60000 });
  expect((await client.call("PATCH", `${base}/stays/${input.id}`, { ...input, checkOut: day(6) })).status).toBe(409);
  expect(await nightsOf(input.id)).toBe(4);
});

test("annuler libère la chambre, et deux annulations valent une", async () => {
  const { client, base, calendar, stay } = await setup();
  const input = stay();
  await client.call("POST", `${base}/stays`, input);
  expect((await client.call("POST", `${base}/stays/${input.id}/cancel`)).status).toBe(200);
  expect((await client.call("POST", `${base}/stays/${input.id}/cancel`)).status).toBe(200);
  expect((await calendar()).stays).toHaveLength(0);
  expect((await client.call("PATCH", `${base}/stays/${input.id}`, input)).status).toBe(409);
  expect(await nightsOf(input.id)).toBe(0);
  expect((await client.call("POST", `${base}/stays`, stay())).status).toBe(201);
});

test("un hold bloque la chambre jusqu'à son expiration, puis la rend", async () => {
  const { client, base, propertyId, rooms, calendar, stay } = await setup();
  const hold = async (expiresAt: number, night: string) => {
    const id = crypto.randomUUID();
    await env.DB.batch([
      env.DB
        .prepare(
          `INSERT INTO stays (id, property_id, room_id, kind, status, check_in, check_out, nightly_rate, total_amount,
             hold_expires_at, created_at, updated_at) VALUES (?, ?, ?, 'online', 'hold', ?, ?, 0, 0, ?, 0, 0)`,
        )
        .bind(id, propertyId, rooms[0]!.id, night, addDays(night, 1), expiresAt),
      env.DB.prepare("INSERT INTO room_nights VALUES (?, ?, ?)").bind(rooms[0]!.id, night, id),
    ]);
    return id;
  };
  const active = await hold(Date.now() + 60_000, day(1));
  const stale = await hold(Date.now() - 1, day(2));
  expect((await calendar()).stays.map((s) => s.id)).toEqual([active]);
  expect((await client.call("POST", `${base}/stays`, stay({ checkOut: day(2) }))).status).toBe(409);
  expect((await client.call("POST", `${base}/stays`, stay({ checkIn: day(2) }))).status).toBe(201);
  expect(await env.DB.prepare("SELECT status FROM stays WHERE id = ?").bind(stale).first("status")).toBe("expired");
  // Une réservation en ligne ne s'annule pas depuis le calendrier : un paiement peut être en cours.
  expect((await client.call("POST", `${base}/stays/${active}/cancel`)).status).toBe(409);
  // Idem pour la modification, même si ses propres nuits sont déjà posées.
  expect((await client.call("PATCH", `${base}/stays/${active}`, { checkIn: day(1), checkOut: day(2) })).status).toBe(409);
});

test("dates refusées : passées, inversées, inexistantes ; la veille reste permise", async () => {
  const { client, base, stay } = await setup();
  const post = async (checkIn: string, checkOut: string) =>
    (await client.call("POST", `${base}/stays`, stay({ checkIn, checkOut }))).status;
  expect(await post(day(-2), day(1))).toBe(400);
  expect(await post(day(3), day(3))).toBe(400);
  expect(await post("2027-02-30", "2027-03-02")).toBe(400);
  expect(await post(day(-1), day(0))).toBe(201);
});

test("chambres : ajout groupé tout ou rien, tri naturel, retrait impossible si occupée", async () => {
  const { client, base, rooms, calendar, stay } = await setup(["10", "9"]);
  expect(rooms.map((r) => r.name)).toEqual(["9", "10"]);
  const fields = { category: "", capacity: 2, pricePerNight: 1000, depositAmount: 0 };
  expect((await client.call("POST", `${base}/rooms`, { names: ["11", "10"], ...fields })).status).toBe(409);
  expect((await calendar()).rooms).toHaveLength(2);

  const input = stay();
  await client.call("POST", `${base}/stays`, input);
  expect((await client.call("DELETE", `${base}/rooms/${input.roomId}`)).status).toBe(409);
  await client.call("POST", `${base}/stays/${input.id}/cancel`);
  expect((await client.call("DELETE", `${base}/rooms/${input.roomId}`)).status).toBe(200);
  expect((await client.call("POST", `${base}/stays`, stay())).status).toBe(404);
  // Le nom redevient disponible
  expect((await client.call("POST", `${base}/rooms`, { names: ["9"], ...fields })).status).toBe(201);
});

test("dates : changement de mois, année bissextile, fuseau de Douala", () => {
  expect(listNights("2028-02-28", "2028-03-01")).toEqual(["2028-02-28", "2028-02-29"]);
  expect(todayIn("Africa/Douala", Date.parse("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
});
