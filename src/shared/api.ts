import { z } from "zod";
import { isDate, nightsBetween } from "./dates";

export const MAX_NIGHTS = 365;
export const MAX_ROOMS_PER_REQUEST = 50;

const text = (max: number) => z.string().trim().max(max);
const required = (max: number, message: string) => text(max).min(1, message);
const phone = z
  .string()
  .transform((v) => v.replace(/[\s.()-]/g, ""))
  .pipe(z.string().regex(/^\+?\d{8,15}$/, "Numéro de téléphone invalide."));
const amount = z.number().int("Montant sans décimales.").min(0).max(100_000_000);
const date = z.string().refine(isDate, "Date invalide.");

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().max(200).pipe(z.email("Adresse e-mail invalide.")),
  password: z.string().min(1, "Mot de passe requis.").max(200),
});

export const signupSchema = credentialsSchema.extend({
  name: required(100, "Indiquez votre nom."),
  phone,
  password: z.string().min(8, "Le mot de passe doit faire au moins 8 caractères.").max(200),
});

export const propertySchema = z.object({
  name: required(100, "Indiquez le nom de l'établissement."),
  type: z.enum(["hotel", "motel", "furnished"]),
  city: required(80, "Indiquez la ville."),
  district: text(80).default(""),
  phone,
});

const roomFields = {
  category: text(60),
  capacity: z.number().int().min(1).max(30),
  pricePerNight: amount,
  depositAmount: amount,
};
const roomName = required(40, "Indiquez le nom ou le numéro de la chambre.");

export const createRoomsSchema = z.object({
  names: z
    .array(roomName)
    .min(1)
    .max(MAX_ROOMS_PER_REQUEST)
    .refine((n) => new Set(n.map((v) => v.toLowerCase())).size === n.length, "Deux chambres ont le même nom."),
  ...roomFields,
});

export const updateRoomSchema = z.object({ name: roomName, ...roomFields });

const validRange = (v: { checkIn: string; checkOut: string }) => {
  const nights = nightsBetween(v.checkIn, v.checkOut);
  return nights >= 1 && nights <= MAX_NIGHTS;
};
const rangeError = { message: "Le départ doit être après l'arrivée (365 nuits maximum).", path: ["checkOut"] };

const stayFields = {
  checkIn: date,
  checkOut: date,
  guestName: text(100).default(""),
  guestPhone: text(30).default(""),
  note: text(500).default(""),
};

export const createStaySchema = z
  .object({
    /** Généré par le client : renvoyer la même demande après une coupure réseau ne crée pas de doublon. */
    id: z.uuid(),
    roomId: z.string().min(1).max(64),
    kind: z.enum(["direct", "blocked"]),
    ...stayFields,
  })
  .refine(validRange, rangeError);

export const updateStaySchema = z.object(stayFields).refine(validRange, rangeError);

export type Role = "owner" | "manager" | "receptionist";
export type PropertyType = z.infer<typeof propertySchema>["type"];

export interface Property {
  id: string;
  slug: string;
  name: string;
  type: PropertyType;
  city: string;
  district: string;
  phone: string;
  currency: string;
  timezone: string;
}

export interface Me {
  user: { id: string; name: string; email: string };
  role: Role;
  trialEndsAt: number;
  properties: Property[];
}

export interface Room {
  id: string;
  name: string;
  category: string;
  capacity: number;
  pricePerNight: number;
  depositAmount: number;
}

export interface Stay {
  id: string;
  roomId: string;
  kind: "online" | "direct" | "blocked";
  status: "hold" | "verifying" | "confirmed" | "checked_in" | "checked_out";
  checkIn: string;
  checkOut: string;
  guestName: string;
  guestPhone: string;
  note: string;
  totalAmount: number;
}

export interface Calendar {
  today: string;
  from: string;
  days: number;
  rooms: Room[];
  stays: Stay[];
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
