import type { z } from "zod";
import type { Operator, PaymentSettings, PaymentsToHandle, PaymentToHandle, Property } from "../shared/api";
import type { refundSchema } from "../shared/schemas";
import { minutesIn, todayIn } from "../shared/dates";
import { HttpError, isUniqueViolation } from "./http";
import { claimNights, expireHolds, isRoomTaken } from "./stays";

export async function readPaymentSettings(db: D1Database, propertyId: string): Promise<PaymentSettings> {
  const [property, channels] = await Promise.all([
    db.prepare("SELECT advance_percent AS p FROM properties WHERE id = ?").bind(propertyId).first<number>("p"),
    db
      .prepare(
        `SELECT operator, ussd_code AS ussdCode, merchant_name AS merchantName FROM payment_channels
         WHERE property_id = ? AND active = 1 ORDER BY operator`,
      )
      .bind(propertyId)
      .all<PaymentSettings["channels"][number]>(),
  ]);
  return { advancePercent: property ?? 30, channels: channels.results };
}

export async function savePaymentSettings(db: D1Database, propertyId: string, input: PaymentSettings) {
  await db.batch([
    db.prepare("UPDATE properties SET advance_percent = ? WHERE id = ?").bind(input.advancePercent, propertyId),
    db.prepare("DELETE FROM payment_channels WHERE property_id = ?").bind(propertyId),
    ...input.channels.map((channel) =>
      db
        .prepare("INSERT INTO payment_channels (property_id, operator, ussd_code, merchant_name) VALUES (?, ?, ?, ?)")
        .bind(propertyId, channel.operator, channel.ussdCode, channel.merchantName)),
  ]);
}

export async function listToHandle(db: D1Database, propertyId: string): Promise<PaymentsToHandle> {
  const { results } = await db
    .prepare(
      `SELECT * FROM (
         SELECT p.id, p.status, p.operator, p.reference, p.amount, p.received_amount AS receivedAmount,
           (SELECT COALESCE(SUM(amount), 0) FROM refunds WHERE payment_id = p.id) AS refundedAmount,
           p.declared_at AS declaredAt, r.name AS roomName, s.start_min AS startMin, s.end_min AS endMin, s.check_in AS checkIn, s.check_out AS checkOut,
           s.guest_name AS guestName, s.guest_phone AS guestPhone, s.status IN ('expired', 'cancelled') AND NOT s.advance_kept AS roomLost
         FROM payments p JOIN stays s ON s.id = p.stay_id JOIN rooms r ON r.id = s.room_id
         WHERE p.property_id = ? AND p.status IN ('declared', 'confirmed')
       ) WHERE status = 'declared' OR (roomLost AND refundedAmount < receivedAmount)
       ORDER BY declaredAt`,
    )
    .bind(propertyId)
    .all<Omit<PaymentToHandle, "roomLost"> & { status: string; roomLost: number }>();
  const pick = (status: string) =>
    results.filter((row) => row.status === status).map((row) => ({ ...row, roomLost: !!row.roomLost }));
  return { toReview: pick("declared"), toRefund: pick("confirmed") };
}

export interface DeclaringStay {
  id: string;
  propertyId: string;
  roomId: string;
  checkIn: string;
  checkOut: string;
  startMin: number | null;
  timezone: string;
  currency: string;
  advanceAmount: number;
  guestPhone: string;
}

/**
 * Le client dit avoir payé. S'il déclare après l'expiration du blocage (USSD lent, coupure), on lui rend la
 * chambre si elle est encore libre. Sinon le paiement est quand même noté, pour que l'argent ne se perde pas.
 */
export async function declarePayment(db: D1Database, stay: DeclaringStay, operator: Operator, reference: string) {
  const now = Date.now();
  const insert = (allowed: string) =>
    db
      .prepare(
        `INSERT INTO payments (id, property_id, stay_id, purpose, operator, amount, currency, status, reference,
           payer_phone, declared_at, created_at, updated_at)
         SELECT ?, property_id, id, 'advance', ?, advance_amount, ?, 'declared', ?, guest_phone, ?, ?, ?
         FROM stays WHERE id = ? AND status IN (${allowed})`,
      )
      .bind(crypto.randomUUID(), operator, stay.currency, reference, now, now, now, stay.id);
  const reclaim = [
    // Libère les holds échus, le nôtre compris : la ligne suivante le réactive aussitôt.
    expireHolds(db, stay.roomId, now),
    db
      .prepare(
        `UPDATE stays SET status = 'verifying', hold_expires_at = NULL, updated_at = ?
         WHERE id = ? AND status IN ('hold', 'expired')`,
      )
      .bind(now, stay.id),
    claimNights(db, stay.id, stay.checkIn, stay.checkOut),
    insert("'verifying'"),
  ];
  const recordOnly = [expireHolds(db, stay.roomId, now), insert("'expired'")];

  try {
    const today = todayIn(stay.timezone);
    const started = stay.checkIn < today ||
      (stay.startMin !== null && stay.checkIn === today && stay.startMin <= minutesIn(stay.timezone));
    let results: D1Result[];
    try {
      results = await db.batch(started ? recordOnly : reclaim);
    } catch (error) {
      if (!isRoomTaken(error)) throw error;
      results = await db.batch(recordOnly);
    }
    if (!results.at(-1)?.meta.changes) {
      throw new HttpError(409, "not_payable", "Cette réservation n'attend plus de paiement.");
    }
  } catch (error) {
    const sameStay = isUniqueViolation(error, "payments.stay_id");
    if (sameStay || isUniqueViolation(error, "payments_reference") || isUniqueViolation(error, "payments.property_id")) {
      // La même déclaration renvoyée après une coupure est déjà enregistrée.
      const repeated = await db
        .prepare("SELECT 1 FROM payments WHERE stay_id = ? AND status = 'declared' AND operator = ? AND reference = ?")
        .bind(stay.id, operator, reference)
        .first();
      if (repeated) return;
      throw sameStay
        ? new HttpError(409, "already_declared", "Une référence est déjà en cours de vérification.")
        : new HttpError(409, "reference_used", "Cette référence a déjà servi pour une autre réservation.");
    }
    throw error;
  }
}

async function findDeclared(db: D1Database, propertyId: string, paymentId: string) {
  const payment = await db
    .prepare(
      `SELECT p.status, s.id AS stayId, s.room_id AS roomId, s.check_in AS checkIn, s.check_out AS checkOut
       FROM payments p JOIN stays s ON s.id = p.stay_id WHERE p.id = ? AND p.property_id = ?`,
    )
    .bind(paymentId, propertyId)
    .first<{ status: string; stayId: string; roomId: string; checkIn: string; checkOut: string }>();
  if (!payment) throw new HttpError(404, "payment_not_found", "Paiement introuvable.");
  return payment;
}

const alreadyReviewed = () => new HttpError(409, "already_reviewed", "Ce paiement a déjà été traité.");
const STILL_DECLARED = "EXISTS (SELECT 1 FROM payments WHERE id = ? AND status = 'declared')";

/** roomLost : l'argent est noté comme reçu, mais la chambre a été reprise ; il faut reloger ou rembourser. */
export async function confirmPayment(
  db: D1Database, property: Property, userId: string, paymentId: string, receivedAmount: number,
): Promise<{ roomLost: boolean }> {
  const payment = await findDeclared(db, property.id, paymentId);
  const now = Date.now();
  const markReceived = db
    .prepare(
      `UPDATE payments SET status = 'confirmed', received_amount = ?, reviewed_at = ?, reviewed_by = ?, updated_at = ?
       WHERE id = ? AND status = 'declared'`,
    )
    .bind(receivedAmount, now, userId, now, paymentId);
  try {
    const results = await db.batch([
      expireHolds(db, payment.roomId, now),
      db
        .prepare(
          `UPDATE stays SET status = 'confirmed', updated_at = ?
           WHERE id = ? AND (status = 'verifying' OR (status = 'expired' AND check_in >= ?)) AND ${STILL_DECLARED}`,
        )
        .bind(now, payment.stayId, todayIn(property.timezone), paymentId),
      claimNights(db, payment.stayId, payment.checkIn, payment.checkOut),
      markReceived,
    ]);
    if (!results[3]?.meta.changes) throw alreadyReviewed();
    return { roomLost: !results[1]?.meta.changes };
  } catch (error) {
    if (!isRoomTaken(error)) throw error;
    const { meta } = await markReceived.run();
    if (!meta.changes) throw alreadyReviewed();
    return { roomLost: true };
  }
}

/** Référence introuvable : la chambre est annulée, ou regardée quelques minutes le temps que le client corrige. */
export async function rejectPayment(
  db: D1Database, property: Property, userId: string, paymentId: string, release: boolean,
) {
  const payment = await findDeclared(db, property.id, paymentId);
  const now = Date.now();
  const results = await db.batch([
    db
      .prepare(
        release
          ? `UPDATE stays SET status = 'cancelled', updated_at = ?1
             WHERE id = ?2 AND status IN ('verifying', 'expired') AND ${STILL_DECLARED.replace("?", "?3")}`
          : `UPDATE stays SET status = 'hold', updated_at = ?1, hold_expires_at = ?1 + 60000 *
               (SELECT hold_minutes FROM properties WHERE id = stays.property_id)
             WHERE id = ?2 AND status = 'verifying' AND ${STILL_DECLARED.replace("?", "?3")}`,
      )
      .bind(now, payment.stayId, paymentId),
    db
      .prepare(
        `UPDATE payments SET status = 'rejected', reviewed_at = ?, reviewed_by = ?, updated_at = ?
         WHERE id = ? AND status = 'declared'`,
      )
      .bind(now, userId, now, paymentId),
  ]);
  if (!results[1]?.meta.changes) throw alreadyReviewed();
}

export async function recordRefund(
  db: D1Database, propertyId: string, userId: string, paymentId: string, input: z.infer<typeof refundSchema>,
) {
  try {
    const { meta } = await db
      .prepare(
        `INSERT INTO refunds (id, payment_id, amount, reason, reference, created_by, created_at)
         SELECT ?, id, ?, (SELECT CASE status WHEN 'cancelled' THEN 'cancelled' ELSE 'room_lost' END FROM stays WHERE id = payments.stay_id), ?, ?, ? FROM payments WHERE id = ? AND property_id = ?`,
      )
      .bind(input.id, input.amount, input.reference || null, userId, Date.now(), paymentId, propertyId)
      .run();
    if (!meta.changes) throw new HttpError(404, "payment_not_found", "Paiement introuvable.");
  } catch (error) {
    // Le même remboursement renvoyé après une coupure : il est déjà noté.
    const recorded = await db
      .prepare("SELECT 1 FROM refunds WHERE id = ? AND payment_id = ? AND amount = ?")
      .bind(input.id, paymentId, input.amount)
      .first();
    if (recorded) return;
    if (error instanceof Error && error.message.includes("refund_exceeds_payment")) {
      throw new HttpError(409, "refund_too_high", "Le remboursement dépasse le montant reçu.");
    }
    throw error;
  }
}
