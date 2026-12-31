import * as z from "zod";
import { MAX_NIGHTS, MAX_ONLINE_NIGHTS, MAX_ROOMS_PER_REQUEST, OPERATORS, ussdFor } from "./api";
import { isDate, nightsBetween } from "./dates";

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
  napPrice: amount.default(0),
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

const minute = z.number().int().min(0).max(1440);
export const scheduleSchema = z
  .object({
    checkInMin: minute.max(1439),
    checkOutMin: minute.max(1439),
    napOpenMin: minute.max(1439),
    napCloseMin: minute,
    napMinutes: z.number().int().min(30, "Une sieste dure de 30 minutes à 12 heures.").max(720, "Une sieste dure de 30 minutes à 12 heures."),
  })
  .refine((v) => v.checkOutMin <= v.checkInMin, "L'heure de départ doit précéder l'heure d'arrivée.")
  .refine((v) => v.napOpenMin + v.napMinutes <= v.napCloseMin, "La plage des siestes est plus courte qu'une sieste.");

export const napStaySchema = z.object({
  id: z.uuid(),
  roomId: z.string().min(1).max(64),
  day: date,
  startMin: minute,
  guestName: text(100).default(""),
  guestPhone: text(30).default(""),
});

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

export const paymentSettingsSchema = z.object({
  advancePercent: z.number().int().min(10, "L'acompte va de 10 à 100 %.").max(100, "L'acompte va de 10 à 100 %."),
  channels: z
    .array(
      z.object({
        operator: z.enum(OPERATORS),
        ussdCode: z
          .string()
          .max(80)
          .transform((v) => v.replace(/\s/g, "").toLowerCase())
          .refine((v) => /^[*#][0-9*#]+#$/.test(ussdFor(v, 1)), "Code invalide : il commence par * ou # et finit par #."),
        merchantName: required(60, "Indiquez le nom affiché au client lors du paiement."),
      }),
    )
    .max(OPERATORS.length)
    .refine((c) => new Set(c.map((v) => v.operator)).size === c.length, "Un seul code par opérateur."),
});

export const holdSchema = z
  .object({
    id: z.uuid(),
    roomId: z.string().min(1).max(64),
    checkIn: date,
    checkOut: date,
    guestName: required(100, "Indiquez votre nom."),
    guestPhone: phone,
  })
  .refine(
    (v) => nightsBetween(v.checkIn, v.checkOut) >= 1 && nightsBetween(v.checkIn, v.checkOut) <= MAX_ONLINE_NIGHTS,
    { message: `Le séjour doit durer de 1 à ${MAX_ONLINE_NIGHTS} nuits.`, path: ["checkOut"] },
  );

export const napHoldSchema = z.object({
  id: z.uuid(),
  roomId: z.string().min(1).max(64),
  day: date,
  startMin: minute,
  guestName: required(100, "Indiquez votre nom."),
  guestPhone: phone,
});

export const declarePaymentSchema = z.object({
  operator: z.enum(OPERATORS),
  reference: z
    .string()
    .transform((v) => v.replace(/\s/g, "").toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9.\-_/]{4,40}$/, "Recopiez la référence reçue par SMS, sans autre texte.")),
});

export const arrivalSchema = z.object({ balanceReceived: amount, depositReceived: amount });
export const departureSchema = z.object({ depositReturned: amount });
export const roomStatusSchema = z.object({ status: z.enum(["ready", "dirty"]) });
export const arrivalTimeSchema = z.object({ arrivalMin: minute.max(1439) });
export const stayInfoSchema = z.object({ wifiName: text(60), wifiPassword: text(80), houseRules: text(2000) });

export const cancelBookingSchema = z.object({ keepAdvance: z.boolean() });
export const confirmPaymentSchema = z.object({ receivedAmount: amount.min(1, "Indiquez le montant reçu.") });
export const rejectPaymentSchema = z.object({ release: z.boolean() });
export const refundSchema = z.object({
  id: z.uuid(),
  amount: amount.min(1, "Indiquez le montant remboursé."),
  reference: text(40).default(""),
});
