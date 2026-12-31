import type { z } from "zod";
import type { NapRoom, Property, Room, Schedule, Stay } from "../shared/api";
import { addDays, minutesIn, todayIn } from "../shared/dates";
import type { napStaySchema } from "../shared/schemas";
import { HttpError, isUniqueViolation } from "./http";
import { assertBookable, conflictError, expireHolds, findStay, isRoomTaken } from "./stays";

/** Un départ possible toutes les 30 minutes. */
const STEP = 30;

type Place = Pick<Property, "id" | "timezone">;

export async function readSchedule(db: D1Database, propertyId: string): Promise<Schedule> {
  const row = await db
    .prepare(
      `SELECT check_in_min AS checkInMin, check_out_min AS checkOutMin, nap_open_min AS napOpenMin,
         nap_close_min AS napCloseMin, nap_minutes AS napMinutes FROM properties WHERE id = ?`,
    )
    .bind(propertyId)
    .first<Schedule>();
  return row!;
}

export async function saveSchedule(db: D1Database, propertyId: string, input: Schedule) {
  await db
    .prepare(
      `UPDATE properties SET check_in_min = ?, check_out_min = ?, nap_open_min = ?, nap_close_min = ?, nap_minutes = ?
       WHERE id = ?`,
    )
    .bind(input.checkInMin, input.checkOutMin, input.napOpenMin, input.napCloseMin, input.napMinutes, propertyId)
    .run();
}

/** Fin de la sieste, après avoir vérifié qu'elle tient dans la plage d'ouverture et n'est pas déjà passée. */
export async function napEnd(db: D1Database, place: Place, day: string, startMin: number): Promise<number> {
  const schedule = await readSchedule(db, place.id);
  const endMin = startMin + schedule.napMinutes;
  if (startMin < schedule.napOpenMin || endMin > schedule.napCloseMin) {
    throw new HttpError(400, "outside_nap_hours", "Cette heure est en dehors des horaires de sieste.");
  }
  if (day === todayIn(place.timezone) && startMin < minutesIn(place.timezone) - STEP) {
    throw new HttpError(400, "date_in_past", "Cette heure est déjà passée.");
  }
  return endMin;
}

/** Chambres à la sieste et leurs débuts possibles. Même règle que room_naps_guard (migration 0004). */
export async function listNapRooms(db: D1Database, place: Place, day: string): Promise<NapRoom[]> {
  const now = Date.now();
  const yesterday = addDays(day, -1);
  const live = "(s.status <> 'hold' OR s.hold_expires_at > ?)";
  const [schedule, rooms, naps, nights] = await Promise.all([
    readSchedule(db, place.id),
    db
      .prepare(
        `SELECT id, name, category, capacity, price_per_night AS pricePerNight, deposit_amount AS depositAmount,
           nap_price AS napPrice, photo_path AS photoPath FROM rooms WHERE property_id = ? AND active = 1 AND nap_price > 0
         ORDER BY nap_price, name`,
      )
      .bind(place.id)
      .all<Room>(),
    db
      .prepare(
        `SELECT z.room_id AS roomId, z.start_min AS startMin, z.end_min AS endMin FROM room_naps z
         JOIN stays s ON s.id = z.stay_id WHERE s.property_id = ? AND z.day = ? AND ${live}`,
      )
      .bind(place.id, day, now)
      .all<{ roomId: string; startMin: number; endMin: number }>(),
    db
      .prepare(
        `SELECT n.room_id AS roomId, n.night, n.stay_id AS stayId FROM room_nights n JOIN stays s ON s.id = n.stay_id
         WHERE s.property_id = ? AND n.night IN (?, ?) AND ${live}`,
      )
      .bind(place.id, yesterday, day, now)
      .all<{ roomId: string; night: string; stayId: string }>(),
  ]);
  const earliest = day === todayIn(place.timezone) ? minutesIn(place.timezone) : 0;
  return rooms.results.map((room) => {
    const before = nights.results.find((n) => n.roomId === room.id && n.night === yesterday);
    const after = nights.results.find((n) => n.roomId === room.id && n.night === day);
    const taken = naps.results.filter((n) => n.roomId === room.id);
    const starts: number[] = [];
    if (!before || before.stayId !== after?.stayId) {
      for (let start = schedule.napOpenMin; start + schedule.napMinutes <= schedule.napCloseMin; start += STEP) {
        const end = start + schedule.napMinutes;
        if (
          start >= earliest &&
          (!before || start >= schedule.checkOutMin) &&
          (!after || end <= schedule.checkInMin) &&
          !taken.some((nap) => nap.startMin < end && nap.endMin > start)
        ) starts.push(start);
      }
    }
    return { ...room, starts };
  });
}

/** Sieste vendue au comptoir. La base refuse tout chevauchement avec une autre sieste ou une nuit. */
export async function createNap(
  db: D1Database, property: Property, userId: string, input: z.infer<typeof napStaySchema>,
): Promise<{ stay: Stay; created: boolean }> {
  if (input.day < todayIn(property.timezone)) {
    throw new HttpError(400, "date_in_past", "Ce jour est déjà passé.");
  }
  assertBookable(property, input.day);
  const endMin = await napEnd(db, property, input.day, input.startMin);
  const now = Date.now();
  const next = addDays(input.day, 1);
  try {
    const [, inserted] = await db.batch([
      expireHolds(db, input.roomId, now),
      db
        .prepare(
          `INSERT INTO stays (id, property_id, room_id, kind, status, unit, start_min, end_min, check_in, check_out,
             guest_name, guest_phone, nightly_rate, total_amount, created_by, created_at, updated_at)
           SELECT ?, property_id, id, 'direct', 'confirmed', 'nap', ?, ?, ?, ?, ?, ?, nap_price, nap_price, ?, ?, ?
           FROM rooms WHERE id = ? AND property_id = ? AND active = 1 AND nap_price > 0`,
        )
        .bind(
          input.id, input.startMin, endMin, input.day, next, input.guestName, input.guestPhone, userId, now, now,
          input.roomId, property.id,
        ),
    ]);
    if (!inserted?.meta.changes) {
      throw new HttpError(404, "room_not_found", "Cette chambre n'est pas proposée à la sieste.");
    }
  } catch (error) {
    if (!isUniqueViolation(error, "stays.id") && !isRoomTaken(error)) throw error;
    const existing = await findStay(db, property.id, input.id);
    if (existing?.roomId === input.roomId && existing.checkIn === input.day && existing.startMin === input.startMin) {
      return { stay: existing, created: false };
    }
    if (isRoomTaken(error)) throw await conflictError(db, input.roomId, input.id, input.day, next);
    throw new HttpError(409, "duplicate_id", "Cette demande a déjà été enregistrée.");
  }
  return { stay: (await findStay(db, property.id, input.id))!, created: true };
}
