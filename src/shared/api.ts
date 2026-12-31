// Types et constantes partagés. Les schémas de validation sont dans schemas.ts, côté serveur seulement :
// l'interface n'embarque ainsi pas la bibliothèque de validation.

export const MAX_NIGHTS = 365;
export const MAX_ROOMS_PER_REQUEST = 50;

export const MAX_ONLINE_NIGHTS = 30;
export const OPERATORS = ["mtn", "orange"] as const;
export type Operator = (typeof OPERATORS)[number];
export const OPERATOR_NAMES: Record<Operator, string> = { mtn: "MTN Mobile Money", orange: "Orange Money" };

/**
 * Début du code de paiement marchand au Cameroun, modifiable par l'établissement.
 * Orange : #150*47# est publié par Orange Cameroun. MTN : usage courant, sans source officielle trouvée.
 */
export const USSD_PREFIXES: Record<Operator, string> = { mtn: "*126*4*", orange: "#150*47*" };

/** Remplace {montant} dans le code marchand saisi par l'établissement. */
export const ussdFor = (template: string, amount: number) => template.replaceAll("{montant}", String(amount));

export type Role = "owner" | "manager" | "receptionist";
export type PropertyType = "hotel" | "motel" | "furnished";

export interface PaymentSettings {
  advancePercent: number;
  channels: { operator: Operator; ussdCode: string; merchantName: string }[];
}

/** Charte de l'établissement ; null : présentation par défaut. */
export interface Branding {
  brandColor: string | null;
  accentColor: string | null;
  logoPath: string | null;
}

export interface Property extends Branding {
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

/** Horaires en minutes depuis minuit, heure de l'établissement. */
export interface Schedule {
  checkInMin: number;
  checkOutMin: number;
  napOpenMin: number;
  napCloseMin: number;
  napMinutes: number;
}

export interface NapRoom extends Room {
  /** Débuts possibles ce jour-là, en minutes depuis minuit. */
  starts: number[];
}

export interface Room {
  id: string;
  name: string;
  category: string;
  capacity: number;
  pricePerNight: number;
  depositAmount: number;
  /** 0 : pas de sieste dans cette chambre. */
  napPrice: number;
  /** null : pas encore de photo. */
  photoPath: string | null;
}

export type RoomStatus = "ready" | "occupied" | "dirty";
export const ROOM_STATUS_NAMES: Record<RoomStatus, string> = { ready: "Prête", occupied: "Occupée", dirty: "À nettoyer" };

/** Chambre vue par l'équipe ; son état d'entretien ne regarde pas les clients. */
export interface ManagedRoom extends Room {
  status: RoomStatus;
}

/** Affichées au client une fois arrivé. */
export interface StayInfo {
  wifiName: string;
  wifiPassword: string;
  houseRules: string;
}

/** Un séjour vu depuis la réception. */
export interface Visit extends Omit<Stay, "note"> {
  roomName: string;
  roomStatus: RoomStatus;
  /** Heure annoncée par le client, en minutes depuis minuit. */
  arrivalMin: number | null;
  /** Reçu par Mobile Money, remboursements déduits. */
  paidAmount: number;
  depositAmount: number;
  balanceReceived: number;
  depositReceived: number;
  checkedInAt: number | null;
  checkedOutAt: number | null;
}

export interface Alert {
  kind: "late_departure" | "room_not_ready";
  visit: Visit;
}

export interface Desk {
  today: string;
  visits: Visit[];
  alerts: Alert[];
}

export interface Stay {
  id: string;
  roomId: string;
  unit: "night" | "nap";
  /** Heures d'une sieste, le jour checkIn ; null pour une nuit. */
  startMin: number | null;
  endMin: number | null;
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
  schedule: Schedule;
  rooms: ManagedRoom[];
  stays: Stay[];
}

export interface PublicProperty extends Pick<Property, "slug" | "name" | "type" | "city" | "district" | "phone" | "currency">, Branding {
  today: string;
  /** Vrai si au moins une chambre se vend à la sieste. */
  naps: boolean;
  napMinutes: number;
  /** Faux tant que l'établissement n'a enregistré aucun code marchand. */
  bookable: boolean;
}

export interface Booking {
  property: PublicProperty;
  roomName: string;
  startMin: number | null;
  endMin: number | null;
  checkIn: string;
  checkOut: string;
  guestName: string;
  totalAmount: number;
  advanceAmount: number;
  depositAmount: number;
  /** late : paiement déclaré ou reçu, mais la chambre a été reprise après l'expiration du blocage. */
  state: "awaiting_payment" | "verifying" | "confirmed" | "arrived" | "left" | "expired" | "late" | "cancelled";
  /** Durée restante plutôt qu'une heure : l'horloge du téléphone peut être fausse. */
  expiresInMs: number;
  /** La dernière référence déclarée n'a pas été retrouvée par l'établissement. */
  rejectedReference: string | null;
  reference: string | null;
  /** Réservation annulée après paiement : ce que devient l'acompte. */
  refund: "due" | "done" | "kept" | null;
  /** Contenu du QR, signé et de courte durée. null si le séjour n'est pas confirmé ou si le client est parti. */
  pass: string | null;
  arrivalMin: number | null;
  /** Heure à partir de laquelle la chambre est disponible. */
  checkInMin: number;
  checkOutMin: number;
  /** null tant que la réception n'a pas enregistré l'arrivée. */
  info: StayInfo | null;
  channels: { operator: Operator; code: string; merchantName: string }[];
}

export interface PaymentToHandle {
  id: string;
  operator: Operator;
  reference: string;
  amount: number;
  receivedAmount: number | null;
  refundedAmount: number;
  declaredAt: number;
  roomName: string;
  startMin: number | null;
  endMin: number | null;
  checkIn: string;
  checkOut: string;
  guestName: string;
  guestPhone: string;
  /** La chambre n'est plus gardée pour ce client. */
  roomLost: boolean;
}

export interface PaymentsToHandle {
  toReview: PaymentToHandle[];
  toRefund: PaymentToHandle[];
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
