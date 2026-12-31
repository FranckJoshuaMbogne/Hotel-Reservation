import type { Stay } from "../shared/api";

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
  if (stay.status === "hold" || stay.status === "verifying") {
    return { tone: "pending", label: stay.guestName || "En attente de paiement" };
  }
  return { tone: "guest", label: stay.guestName || "Client direct" };
}
