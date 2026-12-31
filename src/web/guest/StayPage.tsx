import { BedDouble, Check, Clock, KeyRound, MessageCircle, Phone, ScanLine, Wifi } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Link } from "react-router";
import { Facade } from "./Art";
import { type Booking, type StayInfo, OPERATOR_NAMES, type Operator } from "../../shared/api";
import { api } from "../api";
import { toTime, fromTime } from "../../shared/dates";
import { Logo, useBranding } from "../components/Brand";
import { QrCode } from "../components/QrCode";
import { Choice, CopyButton, ErrorText, Field } from "../components/ui";
import { money, period, shortDate, whatsappLink } from "../format";
import { useAction, useLive } from "../hooks";

export function StayPage({ token }: { token: string }) {
  const { data: booking, error, reload } = useLive<Booking>(`/public/bookings/${token}`, 15_000);
  useBranding(booking?.property);
  if (!booking) {
    return <main className="narrow"><ErrorText>{error}</ErrorText>{!error && <p className="muted">Chargement…</p>}</main>;
  }
  const { property } = booking;
  const price = (value: number) => money(value, property.currency);
  const before = booking.state !== "arrived" && booking.state !== "left";
  return (
    <>
      <header className="top guest-top">
        <Logo branding={property} />
        <div>
          <strong>{property.name}</strong>
          <span>Chambre {booking.roomName}, {period(booking)}</span>
        </div>
      </header>
      <main className="guest">
        <ErrorText>{error}</ErrorText>
        <Progress state={booking.state} />
        <Status booking={booking} token={token} reload={reload} />
        <section>
          <h2><BedDouble aria-hidden="true" />Votre séjour</h2>
          <dl>
            <dt>Total</dt><dd>{price(booking.totalAmount)}</dd>
            <dt>Acompte</dt><dd>{price(booking.advanceAmount)}</dd>
            {before && booking.totalAmount > booking.advanceAmount && <><dt>À payer à l'arrivée</dt><dd>{price(booking.totalAmount - booking.advanceAmount)}</dd></>}
            {before && booking.depositAmount > 0 && <><dt>Caution à l'arrivée</dt><dd>{price(booking.depositAmount)}</dd></>}
          </dl>
        </section>
      </main>
    </>
  );
}

/** Où en est le client. Masqué quand la réservation n'avance plus. */
function Progress({ state }: { state: Booking["state"] }) {
  const current = { awaiting_payment: 1, verifying: 2, confirmed: 3 }[state as string];
  if (!current) return null;
  return (
    <ol className="progress" aria-label="Étapes de la réservation">
      {["Chambre", "Paiement", "Vérification", "Pass"].map((label, i) => {
        const done = i < current || state === "confirmed";
        return (
          <li key={label} className={done ? "done" : i === current ? "now" : undefined} aria-current={i === current ? "step" : undefined}>
            <i aria-hidden="true">{done ? <Check /> : i + 1}</i>{label}
          </li>
        );
      })}
    </ol>
  );
}

function Status({ booking, token, reload }: { booking: Booking; token: string; reload: () => Promise<void> }) {
  const { property } = booking;
  const contact = (message: string) => (
    <div className="row">
      <a className="button" href={whatsappLink(property.phone, message)} target="_blank" rel="noreferrer"><MessageCircle aria-hidden="true" />WhatsApp</a>
      <a className="button" href={`tel:${property.phone}`}><Phone aria-hidden="true" />Appeler</a>
    </div>
  );
  switch (booking.state) {
    case "awaiting_payment":
      return <Pay booking={booking} token={token} reload={reload} />;
    case "verifying":
      return (
        <>
          <div className="waiting" aria-hidden="true"><Clock /></div>
          <h1>Paiement en cours de vérification</h1>
          <p>Votre chambre est gardée. {property.name} vérifie la référence <strong>{booking.reference}</strong>.
            Cette page se met à jour toute seule, et vous pouvez la rouvrir plus tard.</p>
          <p className="muted">Pour aller plus vite, prévenez la réception :</p>
          {contact(`Bonjour, je viens de payer l'acompte de la chambre ${booking.roomName}, ${period(booking)}. Référence : ${booking.reference}. Nom : ${booking.guestName}.`)}
        </>
      );
    case "confirmed":
      return (
        <>
          <div className="arrival-scene"><Facade mine /></div>
          <h1><span className="done" aria-hidden="true"><Check /></span>Réservation confirmée</h1>
          <Pass booking={booking} />
          {booking.startMin === null && <ArrivalTime booking={booking} token={token} reload={reload} />}
          {contact(`Bonjour, au sujet de ma réservation de la chambre ${booking.roomName}, au nom de ${booking.guestName}.`)}
        </>
      );
    case "arrived":
      return (
        <>
          <div className="arrival-scene"><Facade mine /></div>
          <h1><span className="done" aria-hidden="true"><KeyRound /></span>Bienvenue {booking.guestName}</h1>
          <p>{booking.endMin === null
            ? `Départ le ${shortDate(booking.checkOut)}, avant ${toTime(booking.checkOutMin)}.`
            : `Votre sieste se termine à ${toTime(booking.endMin)}.`}</p>
          {booking.info && <Info info={booking.info} />}
          {contact(`Bonjour, je suis dans la chambre ${booking.roomName}, au nom de ${booking.guestName}.`)}
          <details><summary>Afficher mon pass</summary><Pass booking={booking} /></details>
        </>
      );
    case "left":
      return (
        <>
          <h1>Merci de votre visite</h1>
          <p>Votre départ est enregistré. À bientôt chez {property.name}.</p>
          <Link className="button primary" to={`/r/${property.slug}`}>Réserver à nouveau</Link>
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
          {booking.refund === "due" && <p>{property.name} doit vous rendre l'acompte (référence {booking.reference}).</p>}
          {booking.refund === "done" && <p>{property.name} indique vous avoir rendu l'acompte.</p>}
          {booking.refund === "kept" && <p>{property.name} indique que l'acompte n'est pas remboursé. Contactez l'établissement si vous n'êtes pas d'accord.</p>}
          {booking.refund && contact(`Bonjour, au sujet de ma réservation annulée. Référence de paiement : ${booking.reference}. Nom : ${booking.guestName}.`)}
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

/** Carte d'embarquement. Le QR est renouvelé par la page, donc une capture d'écran cesse vite de fonctionner. */
function Pass({ booking }: { booking: Booking }) {
  if (!booking.pass) return null;
  return (
    <div className="pass">
      <QrCode value={`${location.origin}/passe/${booking.pass}`} label="QR à montrer à la réception" />
      <dl>
        <div><dt>Client</dt><dd>{booking.guestName}</dd></div>
        <div><dt>Chambre</dt><dd>{booking.roomName}</dd></div>
        <div><dt>Séjour</dt><dd>{period(booking)}</dd></div>
      </dl>
      <p><ScanLine aria-hidden="true" />Montrez cette page à la réception. Le QR change toutes les 5 minutes : une capture d'écran ne suffit pas.</p>
    </div>
  );
}

function ArrivalTime({ booking, token, reload }: { booking: Booking; token: string; reload: () => Promise<void> }) {
  const [saved, setSaved] = useState(false);
  const { pending, error, run } = useAction();
  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      const time = String(new FormData(event.currentTarget).get("time"));
      setSaved(false);
      void run(async () => {
        await api(`/public/bookings/${token}/arrival-time`, "POST", { arrivalMin: fromTime(time) });
        await reload();
        setSaved(true);
      });
    }}>
      <div className="row">
        <Field label="Vers quelle heure arrivez-vous ?" name="time" type="time" required
          defaultValue={toTime(booking.arrivalMin ?? booking.checkInMin)} />
        <button disabled={pending}>{pending ? "Envoi…" : "Prévenir"}</button>
      </div>
      <p role="status" className="muted">{saved ? "Heure transmise à la réception." : `Chambre disponible dès ${toTime(booking.checkInMin)}.`}</p>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

function Info({ info }: { info: StayInfo }) {
  return (
    <>
      {info.wifiName && (
        <div className="card">
          <p><Wifi aria-hidden="true" /> Wi-Fi <strong>{info.wifiName}</strong></p>
          {info.wifiPassword && <><p className="code">{info.wifiPassword}</p><CopyButton value={info.wifiPassword} label="Copier le code" /></>}
        </div>
      )}
      {info.houseRules && <section><h2>À savoir</h2><p className="rules">{info.houseRules}</p></section>}
    </>
  );
}

function Pay({ booking, token, reload }: { booking: Booking; token: string; reload: () => Promise<void> }) {
  const [operator, setOperator] = useState<Operator>(booking.channels[0]?.operator ?? "mtn");
  const [confirming, setConfirming] = useState(false);
  const { pending, error, run } = useAction();
  const channel = booking.channels.find((c) => c.operator === operator) ?? booking.channels[0];
  if (!channel) return <p>Le paiement mobile est indisponible. <a href={`tel:${booking.property.phone}`}>Appelez l'établissement.</a></p>;
  return (
    <>
      <div className="pay-head">
        <h1>Payez {money(booking.advanceAmount, booking.property.currency)} pour garder la chambre</h1>
        <Countdown ms={booking.expiresInMs} onEnd={reload} />
      </div>
      {booking.rejectedReference && (
        <p className="error">La référence {booking.rejectedReference} n'a pas été retrouvée. Vérifiez-la dans votre SMS et
          saisissez-la à nouveau. Ne payez pas une deuxième fois.</p>
      )}
      {booking.channels.length > 1 && (
        <fieldset className="operators">
          <legend>Payer avec</legend>
          {booking.channels.map((c) => (
            <label key={c.operator} className={c.operator}>
              <input type="radio" name="operator" checked={c.operator === channel.operator} onChange={() => setOperator(c.operator)} />
              <span>{OPERATOR_NAMES[c.operator]}</span>
            </label>
          ))}
        </fieldset>
      )}
      <ol className="steps">
        <li>
          <h2>Composez ce code</h2>
          <p className="code" key={channel.code}>{channel.code}</p>
          <div className="row">
            <a className="button primary" href={`tel:${encodeURIComponent(channel.code)}`}><Phone aria-hidden="true" />Composer</a>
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
      <button className={pending ? "primary busy" : "primary"} disabled={pending}>{pending ? "Envoi…" : "J'ai payé"}</button>
    </form>
  );
}

/** Durée du blocage par défaut ; au-delà, l'anneau reste plein. */
const FULL_HOLD_S = 15 * 60;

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
      <svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="35" /><circle className="left" cx="40" cy="40" r="35"
        pathLength={1} style={{ strokeDashoffset: 1 - Math.min(1, seconds / FULL_HOLD_S) }} /></svg>
      <strong role="timer" aria-label="Temps restant">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</strong>
      <span>Chambre gardée</span>
    </p>
  );
}
