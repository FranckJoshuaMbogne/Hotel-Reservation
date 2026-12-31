import { type FormEvent, useEffect, useState } from "react";
import type { Visit } from "../../shared/api";
import { toTime } from "../../shared/dates";
import { api } from "../api";
import { clock, money, period } from "../format";
import { useAction } from "../hooks";
import { useSession } from "../session";
import { ErrorText, Field, Sheet } from "./ui";

interface Actions {
  onClose: () => void;
  /** Appelé après chaque changement enregistré. */
  onChanged?: () => Promise<void>;
}

/** Accueil d'un client : tout est prérempli, un seul appui suffit dans le cas normal. */
export function VisitSheet({ stayId, ...actions }: { stayId: string } & Actions) {
  const { property } = useSession();
  const [visit, setVisit] = useState<Visit>();
  const { error, run } = useAction();
  useEffect(() => void run(async () =>
    setVisit(await api<Visit>(`/properties/${property.id}/stays/${stayId}`))), [property.id, stayId]);
  return (
    <Sheet title={visit ? `Chambre ${visit.roomName}` : "Séjour"} onClose={actions.onClose}>
      {visit ? <VisitCard initial={visit} {...actions} /> : error ? <ErrorText>{error}</ErrorText> : <p className="muted">Chargement…</p>}
    </Sheet>
  );
}

export function VisitCard({ initial, onClose, onChanged }: { initial: Visit } & Actions) {
  const { property, desk } = useSession();
  const [visit, setVisit] = useState(initial);
  const { pending, error, run } = useAction();
  const price = (value: number) => money(value, property.currency);
  const due = Math.max(0, visit.totalAmount - visit.paidAmount);
  const base = `/properties/${property.id}`;

  const refresh = async () => {
    await Promise.all([desk.reload(), onChanged?.()]);
  };
  const send = (action: "arrival" | "departure", fields: string[]) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(fields.map((name) => [name, Number(form.get(name) ?? 0)]));
    void run(async () => {
      setVisit(await api<Visit>(`${base}/stays/${visit.id}/${action}`, "POST", body));
      await refresh();
    });
  };
  const amount = (label: string, name: string, value: number, hint?: string) => (
    <Field label={`${label} (FCFA)`} name={name} type="number" inputMode="numeric" min={0} step={1} required
      defaultValue={value} hint={hint} />
  );

  return (
    <div className="visit">
      <div>
        <strong className="guest-name">{visit.guestName || "Client direct"}</strong>
        <p>{visit.unit === "nap" ? "Sieste" : "Nuits"} {period(visit)}</p>
        {visit.status === "confirmed" && visit.arrivalMin !== null && <p>Arrivée annoncée vers {toTime(visit.arrivalMin)}</p>}
        {visit.guestPhone && <p><a href={`tel:${visit.guestPhone}`}>{visit.guestPhone}</a></p>}
      </div>
      <dl>
        <dt>Total</dt><dd>{price(visit.totalAmount)}</dd>
        {visit.kind === "online" && <><dt>Acompte reçu</dt><dd>{price(visit.paidAmount)}</dd></>}
        {visit.status !== "confirmed" && <><dt>Reçu à l'arrivée</dt><dd>{price(visit.balanceReceived)}</dd></>}
        {visit.status !== "confirmed" && visit.depositReceived > 0 && <><dt>Caution reçue</dt><dd>{price(visit.depositReceived)}</dd></>}
      </dl>

      {visit.status === "confirmed" && visit.roomStatus === "dirty" && (
        <div className="notice">
          <p>La chambre {visit.roomName} est notée « à nettoyer ».</p>
          <button type="button" disabled={pending} onClick={() => void run(async () => {
            await api(`${base}/rooms/${visit.roomId}/status`, "PUT", { status: "ready" });
            setVisit({ ...visit, roomStatus: "ready" });
            await refresh();
          })}>Elle est prête</button>
        </div>
      )}
      {visit.status === "confirmed" && visit.roomStatus === "occupied" && (
        <p className="notice">Le client précédent est encore dans la chambre. Enregistrez d'abord son départ.</p>
      )}
      {visit.status === "confirmed" && visit.roomStatus !== "occupied" && (
        <form onSubmit={send("arrival", ["balanceReceived", "depositReceived"])}>
          {visit.kind === "online" && <p className="muted">Vérifiez que ce nom est celui de sa pièce d'identité.</p>}
          {due > 0 && amount("Reste payé", "balanceReceived", due, `À payer : ${price(due)}`)}
          {visit.depositAmount > 0 && amount("Caution reçue", "depositReceived", visit.depositAmount)}
          <button className="primary" disabled={pending || visit.roomStatus !== "ready"}>
            {pending ? "Enregistrement…" : "Enregistrer l'arrivée"}</button>
        </form>
      )}
      {visit.status === "checked_in" && (
        <form onSubmit={send("departure", ["depositReturned"])}>
          <p className="success" role="status">Client arrivé{visit.checkedInAt && ` ${clock(visit.checkedInAt, property.timezone)}`}</p>
          {visit.depositReceived > 0 && amount("Caution rendue", "depositReturned", visit.depositReceived,
            "Baissez le montant en cas de dégât.")}
          <button disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer le départ"}</button>
        </form>
      )}
      {visit.status === "checked_out" && (
        <p className="success" role="status">Départ enregistré. La chambre {visit.roomName} est à nettoyer.</p>
      )}
      {["hold", "verifying", "expired", "cancelled"].includes(visit.status) && (
        <p className="error">Cette réservation n'est pas confirmée.</p>
      )}
      <ErrorText>{error}</ErrorText>
      <button type="button" className="quiet" onClick={onClose}>Terminé</button>
    </div>
  );
}
