import { expect, test } from "vitest";
import type { Booking, PaymentsToHandle } from "../src/shared/api";
import app from "../src/worker/index";
import { Client, day, env, setup } from "./helpers";

type Failure = { error: { code: string } };

async function paidBooking() {
  const hotel = await setup();
  const { client, base } = hotel;
  await client.call("PUT", `${base}/payment-settings`, {
    advancePercent: 30, channels: [{ operator: "mtn", ussdCode: "*126*9*4321*{montant}#", merchantName: "ETOILE" }],
  });
  const slug = hotel.me.properties[0]!.slug;
  const guest = new Client();
  const id = crypto.randomUUID();
  const hold = (over: object = {}) => guest.call<{ token: string } & Failure>("POST", `/public/properties/${slug}/holds`, {
    id, roomId: hotel.rooms[0]!.id, checkIn: day(1), checkOut: day(3), guestName: "Paul", guestPhone: "677000000", ...over,
  });
  const { token } = (await hold()).body;
  await guest.call("POST", `/public/bookings/${token}/payment`, { operator: "mtn", reference: id.slice(0, 8) });
  const payments = async () => (await client.call<PaymentsToHandle>("GET", `${base}/payments`)).body;
  const paymentId = (await payments()).toReview[0]!.id;
  const confirm = () => client.call("POST", `${base}/payments/${paymentId}/confirm`, { receivedAmount: 9000 });
  const view = async () => (await guest.call<Booking>("GET", `/public/bookings/${token}`)).body;
  const cancel = (keepAdvance: boolean, by = client, at = base) =>
    by.call<Failure>("POST", `${at}/stays/${id}/cancel-booking`, { keepAdvance });
  return { ...hotel, slug, guest, hold, view, payments, paymentId, confirm, cancel };
}

test("annulation avec remboursement : chambre libérée, acompte à rendre puis rendu", async () => {
  const h = await paidBooking();
  expect((await h.cancel(false)).status).toBe(409);
  await h.confirm();
  const other = await setup();
  expect((await h.cancel(false, other.client, other.base)).status).toBe(404);
  expect((await h.cancel(false)).status).toBe(200);
  expect((await h.cancel(false)).status).toBe(200);
  expect((await h.cancel(true)).status).toBe(409);
  expect(await h.view()).toMatchObject({ state: "cancelled", refund: "due", pass: null });
  expect((await h.payments()).toRefund).toMatchObject([{ id: h.paymentId, receivedAmount: 9000 }]);
  expect((await h.hold({ id: crypto.randomUUID() })).status).toBe(201);

  await h.client.call("POST", `${h.base}/payments/${h.paymentId}/refunds`, { id: crypto.randomUUID(), amount: 9000 });
  expect((await h.view()).refund).toBe("done");
  expect((await h.payments()).toRefund).toEqual([]);
});

test("annulation en gardant l'acompte : rien à rembourser", async () => {
  const h = await paidBooking();
  await h.confirm();
  expect((await h.cancel(true)).status).toBe(200);
  expect((await h.view()).refund).toBe("kept");
  expect((await h.payments()).toRefund).toEqual([]);
});

test("le widget lit la fiche publique depuis un autre site, et rien d'autre", async () => {
  const { me } = await setup();
  const read = (path: string) => app.request(`https://app.test/api${path}`, { headers: { origin: "https://hotel.example" } }, env);
  expect((await read(`/public/properties/${me.properties[0]!.slug}`)).headers.get("access-control-allow-origin")).toBe("*");
  expect((await read("/auth/me")).headers.get("access-control-allow-origin")).toBeNull();
  expect((await read("/public/bookings/inconnu")).headers.get("access-control-allow-origin")).toBeNull();
});
