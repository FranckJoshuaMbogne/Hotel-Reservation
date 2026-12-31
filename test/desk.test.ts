import { expect, test } from "vitest";
import type { Booking, Desk, Visit } from "../src/shared/api";
import { readPass, signPass } from "../src/worker/passes";
import { Client, day, env, setup } from "./helpers";

type Failure = { error: { code: string } };

async function reception(depositAmount = 5000) {
  const hotel = await setup(["1", "2"]);
  const [room, other] = hotel.rooms;
  const { client, base } = hotel;
  await client.call("PATCH", `${base}/rooms/${room!.id}`, {
    name: "1", category: "", capacity: 2, pricePerNight: 15000, depositAmount, napPrice: 3000,
  });
  await client.call("PUT", `${base}/payment-settings`, {
    advancePercent: 30, channels: [{ operator: "mtn", ussdCode: "*126*9*4321*{montant}#", merchantName: "ETOILE" }],
  });
  const guest = new Client();
  const view = async (token: string) => (await guest.call<Booking>("GET", `/public/bookings/${token}`)).body;
  /** Réservation en ligne payée et confirmée. */
  const confirmed = async (checkIn = day(0), checkOut = day(2)) => {
    const id = crypto.randomUUID();
    const { body: { token } } = await guest.call<{ token: string }>(
      "POST", `/public/properties/${hotel.me.properties[0]!.slug}/holds`,
      { id, roomId: room!.id, checkIn, checkOut, guestName: "Paul", guestPhone: "677000000" });
    await guest.call("POST", `/public/bookings/${token}/payment`, { operator: "mtn", reference: id.slice(0, 8) });
    const payments = await client.call<{ toReview: { id: string }[] }>("GET", `${base}/payments`);
    await client.call("POST", `${base}/payments/${payments.body.toReview[0]!.id}/confirm`, { receivedAmount: 9000 });
    return { id, token };
  };
  const scan = async (pass: string, by = client, at = base) =>
    by.call<Visit & Failure>("GET", `${at}/passes/${pass}`);
  const arrive = (id: string, balanceReceived = 0, depositReceived = 0) =>
    client.call<Visit & Failure>("POST", `${base}/stays/${id}/arrival`, { balanceReceived, depositReceived });
  const depart = (id: string, depositReturned = 0) =>
    client.call<Visit & Failure>("POST", `${base}/stays/${id}/departure`, { depositReturned });
  const mark = (status: string, roomId = room!.id) => client.call<Failure>("PUT", `${base}/rooms/${roomId}/status`, { status });
  const desk = async () => (await client.call<Desk>("GET", `${base}/desk`)).body;
  const status = async () => (await hotel.calendar()).rooms[0]!.status;
  return { ...hotel, room: room!, other: other!, view, confirmed, scan, arrive, depart, mark, desk, status };
}

test("pass : signature, expiration et falsification", async () => {
  const id = crypto.randomUUID();
  const pass = await signPass("secret", id);
  expect(await readPass("secret", pass)).toBe(id);
  await expect(readPass("autre", pass)).rejects.toMatchObject({ code: "pass_invalid" });
  const [stay, expires, signature] = pass.split(".");
  await expect(readPass("secret", `${stay}.zzzzzz.${signature}`)).rejects.toMatchObject({ code: "pass_invalid" });
  await expect(readPass("secret", `${"0".repeat(32)}.${expires}.${signature}`)).rejects.toMatchObject({ code: "pass_invalid" });
  await expect(readPass("secret", "n'importe quoi")).rejects.toMatchObject({ code: "pass_invalid" });
  const later = Date.now() + 10 * 60_000 + 1000;
  await expect(readPass("secret", pass, later)).rejects.toMatchObject({ code: "pass_expired" });
  expect(await readPass("secret", pass, Date.now() + 5 * 60_000 - 1000)).toBe(id);
});

test("séjour complet : pass, arrivée, Wi-Fi, départ, chambre à nettoyer puis prête", async () => {
  const h = await reception();
  await h.client.call("PUT", `${h.base}/stay-info`, { wifiName: "NID", wifiPassword: "bienvenue", houseRules: "Calme après 22 h." });
  const { id, token } = await h.confirmed();
  const before = await h.view(token);
  expect(before).toMatchObject({ state: "confirmed", info: null });

  const scanned = await h.scan(before.pass!);
  expect(scanned.body).toMatchObject({ id, guestName: "Paul", totalAmount: 30000, paidAmount: 9000, depositAmount: 5000, status: "confirmed" });
  expect((await h.arrive(id, 21000, 5000)).body).toMatchObject({ status: "checked_in", balanceReceived: 21000, roomStatus: "occupied" });
  // Renvoi identique après une coupure : accepté. Autre saisie : déjà arrivé.
  expect((await h.arrive(id, 21000, 5000)).status).toBe(200);
  expect((await h.arrive(id, 0, 0)).body.error.code).toBe("already_arrived");
  // Le pass montré une seconde fois révèle que le client est déjà là.
  expect((await h.scan(before.pass!)).body.status).toBe("checked_in");
  expect(await h.view(token)).toMatchObject({ state: "arrived", info: { wifiPassword: "bienvenue" } });
  expect((await h.mark("ready")).body.error.code).toBe("room_occupied");
  expect((await h.client.call("DELETE", `${h.base}/rooms/${h.room.id}`)).status).toBe(409);

  expect((await h.depart(id, 6000)).body.error.code).toBe("deposit_too_high");
  expect((await h.depart(id, 5000)).body).toMatchObject({ status: "checked_out", roomStatus: "dirty" });
  expect((await h.depart(id, 5000)).status).toBe(200);
  expect(await h.view(token)).toMatchObject({ state: "left", pass: null, info: null });
  expect((await h.mark("ready")).status).toBe(200);
  expect(await h.status()).toBe("ready");
});

test("arrivée refusée : chambre à nettoyer, client précédent présent, mauvaise date, séjour non confirmé", async () => {
  const h = await reception();
  const { id } = await h.confirmed();
  await h.mark("dirty");
  expect((await h.arrive(id)).body.error.code).toBe("room_not_ready");
  expect((await h.desk()).alerts).toMatchObject([{ kind: "room_not_ready", visit: { id } }]);
  await h.mark("ready");

  const previous = h.stay({ roomId: h.room.id, checkIn: day(-1), checkOut: day(0) });
  await h.client.call("POST", `${h.base}/stays`, previous);
  await env.DB.prepare("UPDATE stays SET status = 'checked_in' WHERE id = ?").bind(previous.id).run();
  expect((await h.arrive(id)).body.error.code).toBe("room_occupied");
  expect((await h.desk()).visits.map((v) => v.id)).toContain(previous.id);
  await h.depart(previous.id);
  await h.mark("ready");
  expect((await h.arrive(id)).status).toBe(200);

  const later = h.stay({ roomId: h.other.id, checkIn: day(3), checkOut: day(4) });
  await h.client.call("POST", `${h.base}/stays`, later);
  expect((await h.arrive(later.id)).body.error.code).toBe("too_early");
  const blocked = h.stay({ roomId: h.other.id, kind: "blocked", checkIn: day(0), checkOut: day(1) });
  await h.client.call("POST", `${h.base}/stays`, blocked);
  expect((await h.arrive(blocked.id)).status).toBe(404);
  expect((await h.depart(later.id)).body.error.code).toBe("not_arrived");
});

test("départ anticipé : les nuits restantes redeviennent vendables", async () => {
  const h = await reception();
  const long = h.stay({ roomId: h.room.id, checkIn: day(-1), checkOut: day(5) });
  await h.client.call("POST", `${h.base}/stays`, long);
  await h.arrive(long.id);
  const next = h.stay({ roomId: h.room.id, checkIn: day(0), checkOut: day(2) });
  expect((await h.client.call("POST", `${h.base}/stays`, next)).status).toBe(409);
  expect((await h.depart(long.id)).body).toMatchObject({ status: "checked_out", checkOut: day(0) });
  expect((await h.client.call("POST", `${h.base}/stays`, next)).status).toBe(201);
});

test("annuler le séjour d'un client présent rend la chambre à nettoyer ; départ en retard signalé", async () => {
  const h = await reception();
  const stay = h.stay({ roomId: h.room.id, checkIn: day(0), checkOut: day(1) });
  await h.client.call("POST", `${h.base}/stays`, stay);
  await h.arrive(stay.id);
  await env.DB.prepare("UPDATE stays SET check_in = ?, check_out = ? WHERE id = ?").bind(day(-2), day(-1), stay.id).run();
  expect((await h.desk()).alerts).toMatchObject([{ kind: "late_departure", visit: { id: stay.id } }]);
  await h.client.call("POST", `${h.base}/stays/${stay.id}/cancel`);
  expect(await h.status()).toBe("dirty");
});

test("deux réceptionnistes en même temps : une seule arrivée enregistrée", async () => {
  const h = await reception();
  const { id } = await h.confirmed();
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => h.arrive(id, i)));
  expect(results.filter((r) => r.status === 200)).toHaveLength(1);
});

test("heure d'arrivée annoncée par le client", async () => {
  const h = await reception();
  const { id, token } = await h.confirmed();
  const guest = new Client();
  expect((await guest.call<Booking>("POST", `/public/bookings/${token}/arrival-time`, { arrivalMin: 1110 })).body.arrivalMin).toBe(1110);
  expect((await guest.call("POST", `/public/bookings/${token}/arrival-time`, { arrivalMin: 1440 })).status).toBe(400);
  expect((await h.desk()).visits.find((v) => v.id === id)?.arrivalMin).toBe(1110);
  await h.arrive(id);
  expect((await guest.call("POST", `/public/bookings/${token}/arrival-time`, { arrivalMin: 60 })).status).toBe(409);
});

test("un autre établissement ne lit ni le pass, ni le séjour, ni la chambre", async () => {
  const h = await reception();
  const intruder = await reception();
  const { id, token } = await h.confirmed();
  const { pass } = await h.view(token);
  expect((await h.scan(pass!, intruder.client, intruder.base)).status).toBe(404);
  expect((await intruder.arrive(id)).status).toBe(404);
  expect((await intruder.depart(id)).status).toBe(404);
  expect((await intruder.mark("dirty", h.room.id)).status).toBe(404);
  expect((await h.scan(pass!, new Client())).status).toBe(401);
  expect((await h.view(token)).state).toBe("confirmed");
});
