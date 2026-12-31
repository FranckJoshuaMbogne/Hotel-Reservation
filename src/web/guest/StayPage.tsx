import { type FormEvent, useEffect, useState } from "react";
import { Link } from "react-router";
import { type Booking, OPERATOR_NAMES, type Operator } from "../../shared/api";
import { api } from "../api";
import { Logo, useBranding } from "../components/Brand";
import { Choice, CopyButton, ErrorText, Field } from "../components/ui";
import { money, shortDate, whatsappLink } from "../format";
import { useAction, useLive } from "../hooks";

export function StayPage({ token }: { token: string }) {
  const { data: booking, error, reload } = useLive<Booking>(`/public/bookings/${token}`, 15_000);
  useBranding(booking?.property);
  if (!booking) {
    return <main className="narrow"><ErrorText>{error}</ErrorText>{!error && <p className="muted">Chargement…</p>}</main>;
  }
  const { property } = booking;
  const price = (value: number) => money(value, property.currency);
  return (
    <>
      <header className="top guest-top">
        <Logo branding={property} />
        <div>
          <strong>{property.name}</strong>
          <span>Chambre {booking.roomName}, du {shortDate(booking.checkIn)} au {shortDate(booking.checkOut)}</span>
        </div>
      </header>
      <main className="guest">
        <ErrorText>{error}</ErrorText>
        <Status booking={booking} token={token} reload={reload} />
        <section>
          <h2>Votre séjour</h2>
          <dl>
            <dt>Total</dt><dd>{price(booking.totalAmount)}</dd>
            <dt>Acompte</dt><dd>{price(booking.advanceAmount)}</dd>
            {booking.totalAmount > booking.advanceAmount && <><dt>À payer à l'arrivée</dt><dd>{price(booking.totalAmount - booking.advanceAmount)}</dd></>}
            {booking.depositAmount > 0 && <><dt>Caution à l'arrivée</dt><dd>{price(booking.depositAmount)}</dd></>}
          </dl>
        </section>
      </main>
    </>
  );
}

function Status({ booking, token, reload }: { booking: Booking; token: string; reload: () => Promise<void> }) {
  const { property } = booking;
  const contact = (message: string) => (
    <div className="row">
      <a className="button" href={whatsappLink(property.phone, message)} target="_blank" rel="noreferrer">WhatsApp</a>
      <a className="button" href={`tel:${property.phone}`}>Appeler</a>
    </div>
  );
  switch (booking.state) {
    case "awaiting_payment":
      return <Pay booking={booking} token={token} reload={reload} />;
    case "verifying":
      return (
        <>
          <h1>Paiement en cours de vérification</h1>
          <p>Votre chambre est gardée. {property.name} vérifie la référence <strong>{booking.reference}</strong>.
            Cette page se met à jour toute seule, et vous pouvez la rouvrir plus tard.</p>
          <p className="muted">Pour aller plus vite, prévenez la réception :</p>
          {contact(`Bonjour, je viens de payer l'acompte de la chambre ${booking.roomName}, du ${shortDate(booking.checkIn)} au ${shortDate(booking.checkOut)}. Référence : ${booking.reference}. Nom : ${booking.guestName}.`)}
        </>
      );
    case "confirmed":
      return (
        <>
          <h1>Réservation confirmée</h1>
          <p>Merci {booking.guestName}. {property.name} vous attend. Gardez cette page, elle sert de preuve.</p>
          {contact(`Bonjour, au sujet de ma réservation de la chambre ${booking.roomName}, au nom de ${booking.guestName}.`)}
        </>
      );
    case "late":
      return (
        <>
          <h1>Votre paiement est noté, mais la chambre a été reprise</h1>
          <p>La référence <strong>{booking.reference}</strong> est arrivée après la fin du délai. Contactez {property.name}
            {" "}pour une autre chambre ou un remboursement.</p>
          {contact(`Bonjour, j'ai payé la chambre ${booking.roomName} après le délai. Référence : ${booking.reference}. Nom : ${booking.guestName}.`)}
        </>
      );
    case "cancelled":
      return (
        <>
          <h1>Réservation annulée</h1>
          {booking.rejectedReference && <p>{property.name} n'a pas retrouvé le paiement {booking.rejectedReference}.</p>}
          <Link className="button primary" to={`/r/${property.slug}`}>Faire une nouvelle réservation</Link>
          {booking.rejectedReference && contact(`Bonjour, ma réservation a été annulée. Référence de paiement : ${booking.rejectedReference}. Nom : ${booking.guestName}.`)}
        </>
      );
    case "expired":
      return (
        <>
          <h1>Le délai de paiement est passé</h1>
          <p>Vous n'avez pas payé ? Recommencez, la chambre est peut-être encore libre.</p>
          <Link className="button primary" to={`/r/${property.slug}`}>Recommencer</Link>
          <section>
            <h2>Vous avez déjà payé ?</h2>
            <p className="muted">Ne payez pas une deuxième fois. Saisissez votre référence : si la chambre est encore libre, elle vous revient.</p>
            <ReferenceForm booking={booking} token={token} reload={reload} />
          </section>
        </>
      );
  }
}

function Pay({ booking, token, reload }: { booking: Booking; token: string; reload: () => Promise<void> }) {
  const [operator, setOperator] = useState<Operator>(booking.channels[0]?.operator ?? "mtn");
  const [confirming, setConfirming] = useState(false);
  const { pending, error, run } = useAction();
  const channel = booking.channels.find((c) => c.operator === operator) ?? booking.channels[0];
  if (!channel) return <p>Le paiement mobile est indisponible. <a href={`tel:${booking.property.phone}`}>Appelez l'établissement.</a></p>;
  return (
    <>
      <h1>Payez {money(booking.advanceAmount, booking.property.currency)} pour garder la chambre</h1>
      <Countdown ms={booking.expiresInMs} onEnd={reload} />
      {booking.rejectedReference && (
        <p className="error">La référence {booking.rejectedReference} n'a pas été retrouvée. Vérifiez-la dans votre SMS et
          saisissez-la à nouveau. Ne payez pas une deuxième fois.</p>
      )}
      {booking.channels.length > 1 && (
        <Choice legend="Payer avec" name="operator" value={channel.operator} onChange={setOperator}
          options={booking.channels.map((c) => [c.operator, OPERATOR_NAMES[c.operator]] as const)} />
      )}
      <ol className="steps">
        <li>
          <h2>Composez ce code</h2>
          <p className="code">{channel.code}</p>
          <div className="row">
            <a className="button primary" href={`tel:${encodeURIComponent(channel.code)}`}>Composer</a>
            <CopyButton key={channel.code} value={channel.code} label="Copier" />
          </div>
        </li>
        <li>
          <h2>Validez avec votre code secret</h2>
          <p>Vérifiez le nom <strong>{channel.merchantName}</strong> et le montant
            {" "}<strong>{money(booking.advanceAmount, booking.property.currency)}</strong>. Ne donnez votre code secret à personne :
            il ne se tape que dans le menu {OPERATOR_NAMES[channel.operator]}.</p>
        </li>
        <li>
          <h2>Revenez saisir la référence</h2>
          <p>Elle se trouve dans le SMS de confirmation.</p>
          <ReferenceForm booking={booking} token={token} reload={reload} operator={channel.operator} />
        </li>
      </ol>
      <ErrorText>{error}</ErrorText>
      {confirming ? (
        <div className="confirm">
          <p>Annuler et libérer la chambre ? Si vous avez déjà payé, saisissez plutôt votre référence.</p>
          <div className="row">
            <button type="button" onClick={() => setConfirming(false)}>Garder</button>
            <button type="button" className="danger" disabled={pending} onClick={() => void run(async () => {
              await api(`/public/bookings/${token}/cancel`, "POST");
              await reload();
            })}>Annuler</button>
          </div>
        </div>
      ) : <button type="button" className="quiet danger-text" onClick={() => setConfirming(true)}>Annuler la réservation</button>}
    </>
  );
}

function ReferenceForm({ booking, token, reload, operator }: {
  booking: Booking; token: string; reload: () => Promise<void>; operator?: Operator;
}) {
  const [picked, setPicked] = useState<Operator>(booking.channels[0]?.operator ?? "mtn");
  const { pending, error, run } = useAction();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reference = new FormData(event.currentTarget).get("reference");
    void run(async () => {
      await api(`/public/bookings/${token}/payment`, "POST", { operator: operator ?? picked, reference });
      await reload();
    });
  };
  return (
    <form onSubmit={submit}>
      {!operator && booking.channels.length > 1 && (
        <Choice legend="Payé avec" name="paid-with" value={picked} onChange={setPicked}
          options={booking.channels.map((c) => [c.operator, OPERATOR_NAMES[c.operator]] as const)} />
      )}
      <Field label="Référence de la transaction" name="reference" required minLength={4} maxLength={60} autoComplete="off"
        autoCapitalize="characters" spellCheck={false} />
      <ErrorText>{error}</ErrorText>
      <button className="primary" disabled={pending}>{pending ? "Envoi…" : "J'ai payé"}</button>
    </form>
  );
}

function Countdown({ ms, onEnd }: { ms: number; onEnd: () => Promise<void> }) {
  const [left, setLeft] = useState(ms);
  useEffect(() => {
    const end = performance.now() + ms;
    setLeft(ms);
    const timer = setInterval(() => {
      const remaining = Math.max(0, end - performance.now());
      setLeft(remaining);
      if (remaining === 0) {
        clearInterval(timer);
        void onEnd();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [ms, onEnd]);
  const seconds = Math.ceil(left / 1000);
  return (
    <p className={seconds < 180 ? "countdown urgent" : "countdown"}>
      Chambre gardée encore <strong role="timer">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</strong>
    </p>
  );
}
