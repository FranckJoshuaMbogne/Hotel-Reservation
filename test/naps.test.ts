import { expect, test } from "vitest";
import type { Booking, NapRoom, Room, Stay } from "../src/shared/api";
import { minutesIn, toTime } from "../src/shared/dates";
import { Client, day, env, setup } from "./helpers";

const H = 60;

async function hotel() {
  const h = await setup();
  const room = h.rooms[0]!;
  await h.client.call("PATCH", `${h.base}/rooms/${room.id}`, {
    name: "101", category: "", capacity: 2, pricePerNight: 5000, depositAmount: 0, napPrice: 3000,
  });
  await h.client.call("PUT", `${h.base}/payment-settings`, {
    advancePercent: 50, channels: [{ operator: "orange", ussdCode: "#150*47*1*{montant}#", merchantName: "NID" }],
  });
  const slug = h.me.properties[0]!.slug;
  const guest = new Client();
  const nap = (startMin: number, over: object = {}) =>
    h.client.call<Stay & { error: { code: string } }>("POST", `${h.base}/naps`, {
      id: crypto.randomUUID(), roomId: room.id, day: day(2), startMin, ...over,
    });
  const night = (from: number, to: number) =>
    h.client.call<Stay>("POST", `${h.base}/stays`, h.stay({ checkIn: day(from), checkOut: day(to) }));
  const starts = async (offset = 2) =>
    (await guest.call<NapRoom[]>("GET", `/public/properties/${slug}/naps?day=${day(offset)}`)).body[0]!.starts;
  const nightFree = async (from: number, to: number) =>
    (await guest.call<Room[]>("GET", `/public/properties/${slug}/rooms?checkIn=${day(from)}&checkOut=${day(to)}`))
      .body.some((r) => r.id === room.id);
  return { ...h, room, slug, guest, nap, night, starts, nightFree };
}

test("20 siestes simultanées sur le même créneau : une seule passe", async () => {
  const h = await hotel();
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => h.nap(10 * H + (i % 3) * 30)));
  expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  expect(results.filter((r) => r.status === 409)).toHaveLength(19);
});

test("deux siestes peuvent se suivre, et le prix est celui de la sieste", async () => {
  const h = await hotel();
  expect((await h.nap(8 * H)).body).toMatchObject({ unit: "nap", startMin: 480, endMin: 600, totalAmount: 3000 });
  expect((await h.nap(10 * H)).status).toBe(201);
  expect((await h.nap(9 * H)).status).toBe(409);
  expect((await h.nap(5 * H)).body.error.code).toBe("outside_nap_hours");
  expect((await h.nap(17 * H)).body.error.code).toBe("outside_nap_hours");
  expect((await h.nap(12 * H, { roomId: h.rooms[1]!.id })).status).toBe(404);
});

test("nuit vendue d'abord : seule la sieste entre départ et arrivée reste possible", async () => {
  const h = await hotel();
  await h.night(1, 2); // libère la chambre à 12 h le jour 2
  expect((await h.nap(11 * H + 30)).status).toBe(409);
  expect((await h.starts())[0]).toBe(12 * H);
  await h.night(2, 3); // reprend la chambre à 14 h le jour 2
  expect(await h.starts()).toEqual([12 * H]);
  expect((await h.nap(12 * H + 30)).status).toBe(409);
  expect((await h.nap(12 * H)).status).toBe(201);
});

test("pas de sieste au milieu du séjour d'un même client", async () => {
  const h = await hotel();
  await h.night(1, 3);
  expect(await h.starts()).toEqual([]);
  expect((await h.nap(12 * H)).status).toBe(409);
});

test("sieste vendue d'abord : les nuits qui la chevauchent sont refusées", async () => {
  const h = await hotel();
  const first = (await h.nap(12 * H)).body;
  // Un séjour qui traverse la journée chevauche la sieste ; l'arrivée et le départ autour ne gênent pas.
  expect(await h.nightFree(1, 3)).toBe(false);
  expect((await h.night(1, 3)).status).toBe(409);
  expect(await h.nightFree(1, 2)).toBe(true);
  expect((await h.night(1, 2)).status).toBe(201);
  expect(await h.nightFree(2, 3)).toBe(true);
  await h.client.call("POST", `${h.base}/stays/${first.id}/cancel`);
  expect((await h.nap(15 * H)).status).toBe(201);
  expect(await h.nightFree(2, 3)).toBe(false);
  expect((await h.night(2, 3)).status).toBe(409);
});

test("prolonger une nuit par-dessus une sieste est refusé sans rien perdre", async () => {
  const h = await hotel();
  const stay = (await h.night(1, 2)).body;
  await h.nap(12 * H);
  expect((await h.client.call("PATCH", `${h.base}/stays/${stay.id}`, { checkIn: day(1), checkOut: day(3) })).status).toBe(409);
  expect(await env.DB.prepare("SELECT COUNT(*) n FROM room_nights WHERE stay_id = ?").bind(stay.id).first("n")).toBe(1);
});

test("sieste en ligne : blocage, renvoi sans doublon, retard, puis chambre reprise", async () => {
  const h = await hotel();
  const input = { id: crypto.randomUUID(), roomId: h.room.id, day: day(2), startMin: 10 * H, guestName: "Paul", guestPhone: "699112233" };
  const post = (over: object = {}) =>
    h.guest.call<{ token: string }>("POST", `/public/properties/${h.slug}/nap-holds`, { ...input, ...over });
  const first = await post();
  expect(first.status).toBe(201);
  expect((await post()).body.token).toBe(first.body.token);
  const path = `/public/bookings/${first.body.token}`;
  expect((await h.guest.call<Booking>("GET", path)).body).toMatchObject({
    state: "awaiting_payment", startMin: 600, endMin: 720, totalAmount: 3000, advanceAmount: 1500,
  });
  expect((await h.nap(11 * H)).status).toBe(409);

  const lapse = (token: string) => env.DB.prepare("UPDATE stays SET hold_expires_at = 1 WHERE access_token = ?").bind(token).run();
  await lapse(first.body.token);
  expect(await h.starts()).toContain(10 * H);
  const declare = (token: string, reference: string) =>
    h.guest.call<Booking>("POST", `/public/bookings/${token}/payment`, { operator: "orange", reference });
  expect((await declare(first.body.token, "NAP1")).body.state).toBe("verifying");
  expect((await h.nap(10 * H)).status).toBe(409);

  const second = await post({ id: crypto.randomUUID(), startMin: 14 * H });
  await lapse(second.body.token);
  expect((await h.nap(14 * H)).status).toBe(201);
  expect((await declare(second.body.token, "NAP2")).body.state).toBe("late");
});

test("horaires réglables, et une chambre avec une sieste à venir ne se retire pas", async () => {
  const h = await hotel();
  const schedule = { checkInMin: 780, checkOutMin: 660, napOpenMin: 540, napCloseMin: 1020, napMinutes: 180 };
  expect((await h.client.call("PUT", `${h.base}/schedule`, { ...schedule, checkOutMin: 800 })).status).toBe(400);
  expect((await h.client.call("PUT", `${h.base}/schedule`, { ...schedule, napCloseMin: 600 })).status).toBe(400);
  expect((await h.client.call("PUT", `${h.base}/schedule`, schedule)).status).toBe(200);
  expect((await h.nap(9 * H)).body.endMin).toBe(12 * H);
  expect((await h.calendar()).schedule).toEqual(schedule);
  expect((await h.client.call("DELETE", `${h.base}/rooms/${h.room.id}`)).status).toBe(409);
});

test("heures locales", () => {
  expect(minutesIn("Africa/Douala", Date.parse("2026-12-31T23:30:00Z"))).toBe(30);
  expect(toTime(1110)).toBe("18:30");
});
