import { expect, test } from "vitest";
import type { Booking, PaymentsToHandle, Room } from "../src/shared/api";
import { advanceFor } from "../src/worker/public";
import { Client, day, env, setup } from "./helpers";

const channels = [{ operator: "mtn", ussdCode: "*126*9*4321*{montant}#", merchantName: "ETOILE SARL" }];

async function online() {
  const hotel = await setup();
  await hotel.client.call("PUT", `${hotel.base}/payment-settings`, { advancePercent: 30, channels });
  const slug = hotel.me.properties[0]!.slug;
  const guest = new Client();
  const hold = (over: object = {}) => ({
    id: crypto.randomUUID(), roomId: hotel.rooms[0]!.id, checkIn: day(1), checkOut: day(3),
    guestName: "Paul", guestPhone: `6${Math.random().toString().slice(2, 10)}`, ...over,
  });
  const book = async (over: object = {}) => {
    const response = await guest.call<{ token: string }>("POST", `/public/properties/${slug}/holds`, hold(over));
    if (response.status !== 201) throw new Error(JSON.stringify(response.body));
    return response.body.token;
  };
  const view = async (token: string) => (await guest.call<Booking>("GET", `/public/bookings/${token}`)).body;
  const declare = (token: string, reference: string) =>
    guest.call<Booking & { error: { code: string } }>("POST", `/public/bookings/${token}/payment`, { operator: "mtn", reference });
  const payments = async () => (await hotel.client.call<PaymentsToHandle>("GET", `${hotel.base}/payments`)).body;
  const review = (id: string, action: string, body: object) =>
    hotel.client.call<{ roomLost: boolean }>("POST", `${hotel.base}/payments/${id}/${action}`, body);
  const lapse = (token: string) =>
    env.DB.prepare("UPDATE stays SET hold_expires_at = 1 WHERE access_token = ?").bind(token).run();
  return { ...hotel, slug, guest, hold, book, view, declare, payments, review, lapse };
}

test("parcours complet : blocage, code avec montant, référence, confirmation", async () => {
  const h = await online();
  const token = await h.book();
  const free = await h.guest.call<Room[]>("GET", `/public/properties/${h.slug}/rooms?checkIn=${day(2)}&checkOut=${day(4)}`);
  expect(free.body.map((r) => r.name)).toEqual(["102"]);

  const waiting = await h.view(token);
  expect(waiting).toMatchObject({ state: "awaiting_payment", totalAmount: 30000, advanceAmount: 9000 });
  expect(waiting.channels[0]!.code).toBe("*126*9*4321*9000#");
  expect(waiting.expiresInMs).toBeGreaterThan(14 * 60_000);

  expect((await h.declare(token, " mp 1234 ")).body).toMatchObject({ state: "verifying", reference: "MP1234" });
  expect((await h.declare(token, "MP1234")).status).toBe(200);
  expect((await h.declare(token, "AUTRE1")).body.error.code).toBe("already_declared");
  // La vérification ne dépend plus du minuteur.
  await h.lapse(token);
  expect((await h.view(token)).state).toBe("verifying");

  const [payment] = (await h.payments()).toReview;
  expect((await h.review(payment!.id, "confirm", { receivedAmount: 9000 })).body).toEqual({ roomLost: false });
  expect((await h.view(token)).state).toBe("confirmed");
  expect((await h.review(payment!.id, "reject", { release: true })).status).toBe(409);
  expect((await h.view(token)).state).toBe("confirmed");
  expect(await h.payments()).toEqual({ toReview: [], toRefund: [] });
});

test("deux clients en même temps : un seul obtient la chambre", async () => {
  const h = await online();
  const results = await Promise.all(
    Array.from({ length: 6 }, () => h.guest.call("POST", `/public/properties/${h.slug}/holds`, h.hold())));
  expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
});

test("paiement déclaré en retard : la chambre encore libre est rendue au client", async () => {
  const h = await online();
  const token = await h.book();
  await h.lapse(token);
  expect((await h.view(token)).state).toBe("expired");
  expect((await h.declare(token, "TARD1")).body.state).toBe("verifying");
  // Même chose si le blocage a déjà été nettoyé en base.
  const second = await h.book({ checkIn: day(5), checkOut: day(6) });
  await env.DB.prepare("UPDATE stays SET status = 'expired' WHERE access_token = ?").bind(second).run();
  expect((await h.declare(second, "TARD2")).body.state).toBe("verifying");
  await expect(h.book({ checkIn: day(5), checkOut: day(6) })).rejects.toThrow("room_unavailable");
});

test("paiement déclaré en retard, chambre reprise : l'argent est suivi jusqu'au remboursement", async () => {
  const h = await online();
  const late = await h.book();
  await h.lapse(late);
  const winner = await h.book();
  expect((await h.declare(late, "PERDU1")).body.state).toBe("late");
  expect((await h.view(winner)).state).toBe("awaiting_payment");

  const [payment] = (await h.payments()).toReview;
  expect(payment!.roomLost).toBe(true);
  expect((await h.review(payment!.id, "confirm", { receivedAmount: 9000 })).body).toEqual({ roomLost: true });
  expect((await h.payments()).toRefund).toHaveLength(1);

  const refund = { id: crypto.randomUUID(), amount: 4000 };
  expect((await h.review(payment!.id, "refunds", refund)).status).toBe(201);
  expect((await h.review(payment!.id, "refunds", refund)).status).toBe(201);
  expect((await h.payments()).toRefund[0]!.refundedAmount).toBe(4000);
  expect((await h.review(payment!.id, "refunds", { id: crypto.randomUUID(), amount: 6000 })).status).toBe(409);
  await h.review(payment!.id, "refunds", { id: crypto.randomUUID(), amount: 5000 });
  expect((await h.payments()).toRefund).toHaveLength(0);
});

test("référence introuvable : le client peut corriger, puis le gérant peut libérer", async () => {
  const h = await online();
  const token = await h.book();
  await h.declare(token, "FAUTE1");
  await h.review((await h.payments()).toReview[0]!.id, "reject", { release: false });
  expect(await h.view(token)).toMatchObject({ state: "awaiting_payment", rejectedReference: "FAUTE1", reference: null });
  expect((await h.declare(token, "BONNE1")).body.state).toBe("verifying");
  await h.review((await h.payments()).toReview[0]!.id, "reject", { release: true });
  expect((await h.view(token)).state).toBe("cancelled");
  await h.book();
});

test("une référence déjà utilisée est refusée et ne bloque pas la chambre plus longtemps", async () => {
  const h = await online();
  await h.declare(await h.book(), "DOUBLE");
  const token = await h.book({ checkIn: day(5), checkOut: day(6) });
  expect((await h.declare(token, "double")).body.error.code).toBe("reference_used");
  expect((await h.view(token)).state).toBe("awaiting_payment");
});

test("limites : trop de blocages, annulation par le client, établissement sans code marchand", async () => {
  const h = await online();
  const guestPhone = "699112233";
  const token = await h.book({ guestPhone });
  await h.book({ guestPhone, checkIn: day(5), checkOut: day(6) });
  await expect(h.book({ guestPhone, checkIn: day(7), checkOut: day(8) })).rejects.toThrow("too_many_holds");
  expect((await h.guest.call("POST", `/public/bookings/${token}/cancel`)).status).toBe(200);
  await h.book({ guestPhone, checkIn: day(7), checkOut: day(8) });

  await h.client.call("PUT", `${h.base}/payment-settings`, { advancePercent: 30, channels: [] });
  await expect(h.book({ checkIn: day(9), checkOut: day(10) })).rejects.toThrow("not_bookable");
});

test("la page publique ne révèle rien des autres clients ni des autres établissements", async () => {
  const h = await online();
  const other = await online();
  await h.declare(await h.book(), "SECRET");
  const [payment] = (await h.payments()).toReview;
  expect((await other.client.call("POST", `${other.base}/payments/${payment!.id}/confirm`, { receivedAmount: 1 })).status).toBe(404);
  await expect(h.book({ roomId: other.rooms[0]!.id })).rejects.toThrow("room_not_found");
  const page = await h.guest.call<object>("GET", `/public/properties/${h.slug}`);
  expect(Object.keys(page.body).sort()).toEqual(
    ["accentColor", "bookable", "brandColor", "city", "currency", "district", "logoPath", "name", "napMinutes", "naps",
      "phone", "slug", "today", "type"]);
});

test("codes marchands invalides refusés ; acompte arrondi à la centaine", async () => {
  const h = await online();
  for (const ussdCode of ["126*1#", "*126*1", "*126*{prix}#", "*#"]) {
    const channel = { ...channels[0], ussdCode };
    expect((await h.client.call("PUT", `${h.base}/payment-settings`, { advancePercent: 30, channels: [channel] })).status).toBe(400);
  }
  expect(advanceFor(12500, 30)).toBe(3800);
  expect(advanceFor(50, 30)).toBe(50);
});
