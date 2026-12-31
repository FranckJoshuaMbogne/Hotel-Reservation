import { expect, test } from "vitest";
import { env, setup } from "./helpers";

async function context() {
  const { client, base, propertyId, stay } = await setup();
  const input = stay();
  await client.call("POST", `${base}/stays`, input);
  const pay = async (status: string, reference: string | null, received: number | null = null) => {
    const id = crypto.randomUUID();
    await env.DB
      .prepare(
        `INSERT INTO payments (id, property_id, stay_id, purpose, operator, amount, currency, status, reference,
           received_amount, created_at, updated_at) VALUES (?, ?, ?, 'advance', 'mtn', 10000, 'XAF', ?, ?, ?, 0, 0)`,
      )
      .bind(id, propertyId, input.id, status, reference, received)
      .run();
    return id;
  };
  return pay;
}

const refund = (paymentId: string, amount: number) =>
  env.DB
    .prepare("INSERT INTO refunds (id, payment_id, amount, reason, created_at) VALUES (?, ?, ?, 'test', 0)")
    .bind(crypto.randomUUID(), paymentId, amount)
    .run();

test("remboursements partiels : jamais plus que le montant réellement reçu", async () => {
  const pay = await context();
  const id = await pay("confirmed", "TX1", 9000);
  await refund(id, 6000);
  await refund(id, 3000);
  await expect(refund(id, 1)).rejects.toThrow("refund_exceeds_payment");
  await expect(refund(await pay("declared", "TX2"), 1)).rejects.toThrow("refund_exceeds_payment");
});

test("une référence de transaction ne sert qu'une fois, sauf après un rejet", async () => {
  const pay = await context();
  await pay("rejected", "MP123");
  await pay("declared", "MP123");
  await expect(pay("declared", "mp123")).rejects.toThrow("UNIQUE");
  // Un autre établissement ne peut pas être bloqué par cette référence.
  await (await context())("declared", "MP123");
  await expect(pay("declared", null)).rejects.toThrow("CHECK");
});
