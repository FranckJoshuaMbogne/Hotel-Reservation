import type { Stay } from "../shared/api";
import { minutesIn, todayIn, toTime } from "../shared/dates";

const utc = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat("fr-FR", { ...options, timeZone: "UTC" });
  return (date: string) => format.format(new Date(date));
};

export const shortDate = utc({ day: "numeric", month: "short" });
export const longDate = utc({ weekday: "long", day: "numeric", month: "long" });
export const weekday = utc({ weekday: "short" });
export const dayNumber = utc({ day: "numeric" });

export const money = (amount: number, currency = "XAF") =>
  `${new Intl.NumberFormat("fr-FR").format(amount)} ${currency === "XAF" ? "FCFA" : currency}`;

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count > 1 ? many : one}`;

/** Couleur et libellé d'un séjour, partagés par la liste du jour et le calendrier. */
export function describeStay(stay: Stay): { tone: "guest" | "blocked" | "pending"; label: string } {
  if (stay.kind === "blocked") return { tone: "blocked", label: stay.note || "Bloquée" };
  if (stay.status === "hold" || stay.status === "verifying") return { tone: "pending", label: stay.guestName };
  return { tone: "guest", label: stay.guestName || "Client direct" };
}

/** Numéro au format international pour wa.me ; un numéro camerounais à 9 chiffres reçoit l'indicatif 237. */
export function whatsappLink(phone: string, message: string): string {
  const digits = phone.replace(/\D/g, "").replace(/^00/, "");
  return `https://wa.me/${digits.length === 9 ? `237${digits}` : digits}?text=${encodeURIComponent(message)}`;
}

/** « du 2 janv. au 4 janv. » pour des nuits, « le 2 janv. de 10:00 à 12:00 » pour une sieste. */
export function period(stay: { checkIn: string; checkOut: string; startMin: number | null; endMin: number | null }) {
  return stay.startMin !== null && stay.endMin !== null
    ? `le ${shortDate(stay.checkIn)} de ${toTime(stay.startMin)} à ${toTime(stay.endMin)}`
    : `du ${shortDate(stay.checkIn)} au ${shortDate(stay.checkOut)}`;
}

/** « à 14:05 » le jour même, « le 2 janv. à 14:05 » sinon. */
export function clock(instant: number, timezone: string) {
  const time = `à ${toTime(minutesIn(timezone, instant))}`;
  const date = todayIn(timezone, instant);
  return date === todayIn(timezone) ? time : `le ${shortDate(date)} ${time}`;
}

/** 120 donne « 2 h », 150 donne « 2 h 30 ». */
export function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours} h${rest ? ` ${String(rest).padStart(2, "0")}` : ""}` : `${rest} min`;
}
