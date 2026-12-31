import { type ReactNode, useState } from "react";
import { OPERATOR_NAMES, type PaymentToHandle } from "../../shared/api";
import { api } from "../api";
import { ErrorText, Field } from "../components/ui";
import { money, period } from "../format";
import { useAction } from "../hooks";
import { useSession } from "../session";

export function PaymentsPage() {
  const { payments: { data, error } } = useSession();
  return (
    <main>
      <h1>{!data ? "Paiements" : data.toReview.length ? "Paiements à vérifier" : "Aucun paiement à vérifier"}</h1>
      <ErrorText>{error}</ErrorText>
      {!data && !error && <p className="muted">Chargement…</p>}
      {data?.toReview.length === 0 && (
        <p className="lead">Dès qu'un client indique avoir payé, sa référence s'affiche ici.</p>
      )}
      {data?.toReview.map((payment) => <Review key={payment.id} payment={payment} />)}
      {data && data.toRefund.length > 0 && <h2>À rembourser</h2>}
      {data?.toRefund.map((payment) => <Refund key={`${payment.id}-${payment.refundedAmount}`} payment={payment} />)}
    </main>
  );
}

function Summary({ payment, children }: { payment: PaymentToHandle; children: ReactNode }) {
  return (
    <article className="card">
      <p className="reference"><small>{OPERATOR_NAMES[payment.operator]}</small><strong>{payment.reference}</strong></p>
      <p>
        {payment.guestName}, chambre {payment.roomName}<br />
        {payment.startMin === null ? "Nuits" : "Sieste"} {period(payment)}<br />
        <a href={`tel:${payment.guestPhone}`}>{payment.guestPhone}</a>
      </p>
      {children}
    </article>
  );
}

function Review({ payment }: { payment: PaymentToHandle }) {
  const { property, payments } = useSession();
  const [amount, setAmount] = useState(String(payment.amount));
  const [rejecting, setRejecting] = useState(false);
  const { pending, error, run } = useAction();
  const send = (action: string, body: object) => void run(async () => {
    try {
      await api(`/properties/${property.id}/payments/${payment.id}/${action}`, "POST", body);
    } finally {
      // Même en cas d'erreur : un collègue a peut-être déjà traité ce paiement.
      await payments.reload();
    }
  });
  return (
    <Summary payment={payment}>
      {payment.roomLost && (
        <p className="error">Payé après la fin du délai. Si la chambre est encore libre, elle sera rendue au client.
          Sinon, le paiement passera dans « À rembourser ».</p>
      )}
      {rejecting ? (
        <div className="confirm">
          <p>Cette référence n'apparaît pas dans vos paiements reçus ?</p>
          {!payment.roomLost && <button type="button" disabled={pending} onClick={() => send("reject", { release: false })}>
            Laisser le client corriger</button>}
          <button type="button" className="danger" disabled={pending} onClick={() => send("reject", { release: true })}>
            Annuler la réservation</button>
          <button type="button" className="quiet" onClick={() => setRejecting(false)}>Retour</button>
        </div>
      ) : (
        <form onSubmit={(event) => {
          event.preventDefault();
          send("confirm", { receivedAmount: Number(amount) });
        }}>
          <Field label="Montant reçu (FCFA)" type="number" inputMode="numeric" min={1} step={1} required value={amount}
            onChange={(e) => setAmount(e.target.value)} hint={`Attendu : ${money(payment.amount, property.currency)}`} />
          <button className="primary" disabled={pending}>{pending ? "Enregistrement…" : "Paiement bien reçu"}</button>
          <button type="button" className="quiet danger-text" onClick={() => setRejecting(true)}>Paiement introuvable</button>
        </form>
      )}
      <ErrorText>{error}</ErrorText>
    </Summary>
  );
}

function Refund({ payment }: { payment: PaymentToHandle }) {
  const { property, payments, canManage } = useSession();
  const remaining = (payment.receivedAmount ?? 0) - payment.refundedAmount;
  const [id] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState(String(remaining));
  const { pending, error, run } = useAction();
  return (
    <Summary payment={payment}>
      <p>La réservation est annulée ou la chambre n'est plus disponible. Reste à rendre : <strong>{money(remaining, property.currency)}</strong></p>
      {canManage ? (
        <form onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await api(`/properties/${property.id}/payments/${payment.id}/refunds`, "POST", { id, amount: Number(amount) });
            await payments.reload();
          });
        }}>
          <Field label="Montant rendu (FCFA)" type="number" inputMode="numeric" min={1} max={remaining} required value={amount}
            onChange={(e) => setAmount(e.target.value)} hint="Faites d'abord le transfert depuis votre téléphone." />
          <button className="primary" disabled={pending}>{pending ? "Enregistrement…" : "Noter le remboursement"}</button>
        </form>
      ) : <p className="muted">Le gérant doit faire ce remboursement.</p>}
      <ErrorText>{error}</ErrorText>
    </Summary>
  );
}
