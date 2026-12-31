import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import type { Room, Stay } from "../../shared/api";
import { addDays, nightsBetween } from "../../shared/dates";
import { api } from "../api";
import { describeStay, money, plural, shortDate } from "../format";
import { useAction } from "../hooks";
import { useSession } from "../session";
import { Choice, ErrorText, Field, Sheet } from "./ui";

export type StayTarget = { room: Room; date: string } | { room: Room; stay: Stay };

const KINDS = [["direct", "Client direct"], ["blocked", "Indisponible"]] as const;

interface Props {
  target: StayTarget;
  today: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

/** Saisie ou modification d'un séjour. Les valeurs par défaut permettent d'enregistrer en un seul appui. */
export function StaySheet({ target, today, onClose, onSaved }: Props) {
  const { property } = useSession();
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
  const [confirming, setConfirming] = useState(false);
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
      if (stay) await api(`${base}/${stay.id}`, "PATCH", fields);
      else await api(base, "POST", { id, roomId: room.id, kind, ...fields });
      await finish();
    });
  };

  const moveCheckIn = (value: string) => {
    setCheckIn(value);
    // Garder la durée du séjour quand on déplace l'arrivée.
    if (value && nights > 0) setCheckOut(addDays(value, nights));
  };

  const title = `Chambre ${room.name}`;

  if (stay && (stay.kind === "online" || stay.status === "checked_out")) {
    return (
      <Sheet title={title} onClose={onClose}>
        <p><strong>{describeStay(stay).label}</strong></p>
        <p>Du {shortDate(stay.checkIn)} au {shortDate(stay.checkOut)}, {money(stay.totalAmount, property.currency)}</p>
        {stay.status === "hold" && <p className="muted">Le client est en train de payer. La chambre se libère seule s'il abandonne.</p>}
        {stay.status === "verifying" && <Link className="button primary" to="/paiements">Vérifier le paiement</Link>}
        {stay.guestPhone && <p><a href={`tel:${stay.guestPhone}`}>{stay.guestPhone}</a></p>}
      </Sheet>
    );
  }

  return (
    <Sheet title={title} onClose={onClose}>
      <form onSubmit={submit}>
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
        <button className="primary" disabled={pending || nights < 1}>
          {pending ? "Enregistrement…" : stay ? "Enregistrer les changements" : kind === "blocked" ? "Bloquer la chambre" : "Occuper la chambre"}
        </button>
        {stay && (confirming ? (
          <div className="confirm">
            <p>Libérer la chambre du {shortDate(stay.checkIn)} au {shortDate(stay.checkOut)} ?</p>
            <div className="row">
              <button type="button" onClick={() => setConfirming(false)}>Garder</button>
              <button type="button" className="danger" disabled={pending}
                onClick={() => void run(async () => {
                  await api(`${base}/${stay.id}/cancel`, "POST");
                  await finish();
                })}>Libérer</button>
            </div>
          </div>
        ) : (
          <button type="button" className="quiet danger-text" onClick={() => setConfirming(true)}>
            {stay.kind === "blocked" ? "Lever le blocage" : "Annuler ce séjour"}
          </button>
        ))}
      </form>
    </Sheet>
  );
}
