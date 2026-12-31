import { type FormEvent, type ReactNode, useState } from "react";
import { Link } from "react-router";
import type { Room, Schedule, Stay } from "../../shared/api";
import { addDays, fromTime, minutesIn, nightsBetween, toTime } from "../../shared/dates";
import { api } from "../api";
import { describeStay, duration, money, period, plural } from "../format";
import { useAction } from "../hooks";
import { useSession } from "../session";
import { VisitSheet } from "./VisitSheet";
import { Choice, ErrorText, Field, Select, Sheet } from "./ui";

export type StayTarget = { room: Room; date: string } | { room: Room; stay: Stay };

const KINDS = [["direct", "Client direct"], ["blocked", "Indisponible"]] as const;

interface Props {
  target: StayTarget;
  today: string;
  schedule: Schedule;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

interface SheetProps extends Props {
  onReceive: (stayId: string) => void;
}

const UNITS = [["night", "Nuit"], ["nap", "Sieste"]] as const;

/** Heures de début proposées, toutes les 30 minutes dans la plage des siestes. */
function napStarts({ napOpenMin, napCloseMin, napMinutes }: Schedule): number[] {
  const starts = [];
  for (let start = napOpenMin; start + napMinutes <= napCloseMin; start += 30) starts.push(start);
  return starts;
}

/** Le client est attendu aujourd'hui ou déjà là : la réception peut l'enregistrer. */
export const canReceive = (stay: Stay, today: string) =>
  stay.kind !== "blocked" &&
  (stay.status === "checked_in" || (stay.status === "confirmed" && stay.checkIn <= today && stay.checkOut > today));

/** Une nouvelle occupation : nuits, ou sieste si la chambre en propose. */
export function StaySheet(props: Props) {
  /** Séjour à accueillir, après une vente au comptoir ou à la demande. */
  const [receiving, setReceiving] = useState<string>();
  if (receiving) return <VisitSheet stayId={receiving} onClose={props.onClose} onChanged={props.onSaved} />;
  return <EditSheet {...props} onReceive={setReceiving} />;
}

function EditSheet(props: SheetProps) {
  const [unit, setUnit] = useState<"night" | "nap">("night");
  const { room } = props.target;
  if ("stay" in props.target || room.napPrice === 0) return <NightSheet {...props} />;
  const picker = <Choice legend="Durée" name="unit" options={UNITS} value={unit} onChange={setUnit} />;
  return unit === "nap" ? <NapSheet {...props} day={props.target.date} picker={picker} /> : <NightSheet {...props} picker={picker} />;
}

function NapSheet({ target: { room }, day: firstDay, today, schedule, picker, onClose, onSaved, onReceive }: SheetProps & {
  day: string; picker: ReactNode;
}) {
  const { property } = useSession();
  const starts = napStarts(schedule);
  const [id] = useState(() => crypto.randomUUID());
  const [day, setDay] = useState(firstDay < today ? today : firstDay);
  const [start, setStart] = useState(() => {
    const now = minutesIn(property.timezone);
    // La demi-heure en cours : le client est déjà au comptoir.
    return toTime((day === today ? starts.find((s) => s > now - 30) : undefined) ?? starts[0] ?? 0);
  });
  const { pending, error, run } = useAction();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const stay = await api<Stay>(`/properties/${property.id}/naps`, "POST", {
        id, roomId: room.id, day, startMin: fromTime(start), guestName: form.get("name"), guestPhone: form.get("phone"),
      });
      await onSaved();
      if (canReceive(stay, today)) onReceive(stay.id);
      else onClose();
    });
  };
  return (
    <Sheet title={`Chambre ${room.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        {picker}
        <div className="row">
          <Field label="Jour" type="date" required min={today} value={day} onChange={(e) => setDay(e.target.value)} />
          <Select label="Début" value={start} onChange={setStart} options={starts.map(toTime)} />
        </div>
        <p>Jusqu'à <strong>{toTime(fromTime(start) + schedule.napMinutes)}</strong> ({duration(schedule.napMinutes)}),
          {" "}{money(room.napPrice, property.currency)}</p>
        <Field label="Nom du client (facultatif)" name="name" autoComplete="off" maxLength={100} />
        <Field label="Téléphone (facultatif)" name="phone" type="tel" autoComplete="off" maxLength={30} />
        <ErrorText>{error}</ErrorText>
        <button className="primary" disabled={pending || !starts.length}>{pending ? "Enregistrement…" : "Vendre la sieste"}</button>
      </form>
    </Sheet>
  );
}

/** Saisie ou modification d'un séjour. Les valeurs par défaut permettent d'enregistrer en un seul appui. */
function NightSheet({ target, today, picker, onClose, onSaved, onReceive }: SheetProps & { picker?: ReactNode }) {
  const { property, canManage } = useSession();
  const { room } = target;
  const stay = "stay" in target ? target.stay : undefined;
  const start = stay?.checkIn ?? ("date" in target ? target.date : today);
  const [id] = useState(() => stay?.id ?? crypto.randomUUID());
  const [kind, setKind] = useState<"direct" | "blocked">(stay?.kind === "blocked" ? "blocked" : "direct");
  const [checkIn, setCheckIn] = useState(start);
  const [checkOut, setCheckOut] = useState(stay?.checkOut ?? addDays(start, 1));
  const [guestName, setGuestName] = useState(stay?.guestName ?? "");
  const [guestPhone, setGuestPhone] = useState(stay?.guestPhone ?? "");
  const [note, setNote] = useState(stay?.note ?? "");
  const { pending, error, run } = useAction();

  const base = `/properties/${property.id}/stays`;
  const nights = checkIn && checkOut ? nightsBetween(checkIn, checkOut) : 0;
  const finish = async () => {
    await onSaved();
    onClose();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const fields = {
      checkIn, checkOut, note,
      guestName: kind === "direct" ? guestName : "",
      guestPhone: kind === "direct" ? guestPhone : "",
    };
    void run(async () => {
      if (stay) {
        await api(`${base}/${stay.id}`, "PATCH", fields);
        return finish();
      }
      const created = await api<Stay>(base, "POST", { id, roomId: room.id, kind, ...fields });
      if (!canReceive(created, today)) return finish();
      // Le client est au comptoir : on enchaîne sur son arrivée.
      await onSaved();
      onReceive(created.id);
    });
  };

  const moveCheckIn = (value: string) => {
    setCheckIn(value);
    // Garder la durée du séjour quand on déplace l'arrivée.
    if (value && nights > 0) setCheckOut(addDays(value, nights));
  };

  const title = `Chambre ${room.name}`;
  const receive = stay && canReceive(stay, today) && (
    <button type="button" className="primary" onClick={() => onReceive(stay.id)}>
      {stay.status === "checked_in" ? "Départ du client" : "Arrivée du client"}</button>
  );

  if (stay && (stay.unit === "nap" || stay.kind === "online" || stay.status === "checked_out")) {
    return (
      <Sheet title={title} onClose={onClose}>
        <p><strong>{describeStay(stay).label}</strong></p>
        <p>{stay.unit === "nap" ? "Sieste" : "Séjour"} {period(stay)}, {money(stay.totalAmount, property.currency)}</p>
        {stay.status === "hold" && <p className="muted">Le client est en train de payer. La chambre se libère seule s'il abandonne.</p>}
        {stay.status === "verifying" && <Link className="button primary" to="/paiements">Vérifier le paiement</Link>}
        {receive}
        {stay.guestPhone && <p><a href={`tel:${stay.guestPhone}`}>{stay.guestPhone}</a></p>}
        {stay.kind === "online" && stay.status === "confirmed" && canManage && <CancelBooking stay={stay} onDone={finish} />}
        {stay.kind !== "online" && stay.status !== "checked_out" && <CancelStay stay={stay} onDone={finish} />}
      </Sheet>
    );
  }

  return (
    <Sheet title={title} onClose={onClose}>
      {receive}
      <form onSubmit={submit}>
        {picker}
        {!stay && <Choice legend="Motif" name="kind" options={KINDS} value={kind} onChange={setKind} />}
        <div className="row">
          <Field label="Arrivée" type="date" required value={checkIn}
            min={stay && stay.checkIn < today ? stay.checkIn : addDays(today, -1)}
            onChange={(e) => moveCheckIn(e.target.value)} />
          <Field label="Départ" type="date" required value={checkOut}
            min={checkIn ? addDays(checkIn, 1) : undefined} onChange={(e) => setCheckOut(e.target.value)} />
        </div>
        <div className="nights">
          <button type="button" aria-label="Retirer une nuit" disabled={nights <= 1}
            onClick={() => setCheckOut(addDays(checkOut, -1))}>−</button>
          <output>{nights > 0 ? plural(nights, "nuit") : "Dates à vérifier"}</output>
          <button type="button" aria-label="Ajouter une nuit" disabled={nights < 1}
            onClick={() => setCheckOut(addDays(checkOut, 1))}>+</button>
        </div>
        {kind === "direct" ? (
          <>
            <Field label="Nom du client (facultatif)" autoComplete="off" maxLength={100} value={guestName}
              onChange={(e) => setGuestName(e.target.value)} />
            <Field label="Téléphone (facultatif)" type="tel" autoComplete="off" maxLength={30} value={guestPhone}
              onChange={(e) => setGuestPhone(e.target.value)} />
          </>
        ) : (
          <Field label="Raison (facultatif)" placeholder="Travaux, usage privé…" maxLength={500} value={note}
            onChange={(e) => setNote(e.target.value)} />
        )}
        <ErrorText>{error}</ErrorText>
        <button className={receive ? undefined : "primary"} disabled={pending || nights < 1}>
          {pending ? "Enregistrement…" : stay ? "Enregistrer les changements" : kind === "blocked" ? "Bloquer la chambre" : "Occuper la chambre"}
        </button>
        {stay && <CancelStay stay={stay} onDone={finish} />}
      </form>
    </Sheet>
  );
}

function CancelBooking({ stay, onDone }: { stay: Stay; onDone: () => Promise<void> }) {
  const { property, payments } = useSession();
  const [confirming, setConfirming] = useState(false);
  const { pending, error, run } = useAction();
  if (!confirming) {
    return <button type="button" className="quiet danger-text" onClick={() => setConfirming(true)}>Annuler cette réservation</button>;
  }
  const cancel = (keepAdvance: boolean) => void run(async () => {
    await api(`/properties/${property.id}/stays/${stay.id}/cancel-booking`, "POST", { keepAdvance });
    await payments.reload();
    await onDone();
  });
  return (
    <div className="confirm">
      <p>{stay.guestName} a déjà payé un acompte. La chambre sera libérée et sa page affichera l'annulation. Que devient l'acompte ?</p>
      <ErrorText>{error}</ErrorText>
      <button type="button" className="danger" disabled={pending} onClick={() => cancel(false)}>Annuler, je rembourse l'acompte</button>
      <button type="button" className="danger" disabled={pending} onClick={() => cancel(true)}>Annuler, je garde l'acompte</button>
      <button type="button" onClick={() => setConfirming(false)}>Ne pas annuler</button>
    </div>
  );
}

function CancelStay({ stay, onDone }: { stay: Stay; onDone: () => Promise<void> }) {
  const { property } = useSession();
  const [confirming, setConfirming] = useState(false);
  const { pending, error, run } = useAction();
  if (!confirming) {
    return (
      <button type="button" className="quiet danger-text" onClick={() => setConfirming(true)}>
        {stay.kind === "blocked" ? "Lever le blocage" : stay.unit === "nap" ? "Annuler cette sieste" : "Annuler ce séjour"}
      </button>
    );
  }
  return (
    <div className="confirm">
      <p>Libérer la chambre {period(stay)} ?</p>
      <ErrorText>{error}</ErrorText>
      <div className="row">
        <button type="button" onClick={() => setConfirming(false)}>Garder</button>
        <button type="button" className="danger" disabled={pending} onClick={() => void run(async () => {
          await api(`/properties/${property.id}/stays/${stay.id}/cancel`, "POST");
          await onDone();
        })}>Libérer</button>
      </div>
    </div>
  );
}
