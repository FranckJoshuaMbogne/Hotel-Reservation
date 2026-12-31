import { type FormEvent, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { type Booking, MAX_ONLINE_NIGHTS, type NapRoom, type PublicProperty, type Room } from "../../shared/api";
import { addDays, nightsBetween, toTime } from "../../shared/dates";
import { api } from "../api";
import { Logo, useBranding } from "../components/Brand";
import { Choice, ErrorText, Field, Sheet } from "../components/ui";
import { duration, money, period, plural } from "../format";
import { messageOf, useAction } from "../hooks";
import { recall, remember } from "./pending";

export function BookPage({ slug }: { slug: string }) {
  const [property, setProperty] = useState<PublicProperty>();
  const [error, setError] = useState("");
  const [resume, setResume] = useState<{ token: string; booking: Booking }>();
  const [unit, setUnit] = useState<"night" | "nap">("night");
  useEffect(() => {
    api<PublicProperty>(`/public/properties/${slug}`).then((p) => {
      setProperty(p);
      document.title = `Réserver, ${p.name}`;
    }, (cause) => setError(messageOf(cause)));
    const token = recall(slug);
    if (token) api<Booking>(`/public/bookings/${token}`).then((booking) => setResume({ token, booking }), () => {});
  }, [slug]);

  useBranding(property);
  if (!property) return <main className="narrow"><ErrorText>{error}</ErrorText>{!error && <p className="muted">Chargement…</p>}</main>;
  const resumable = resume && ["awaiting_payment", "verifying", "late"].includes(resume.booking.state);

  return (
    <>
      <header className="top guest-top">
        <Logo branding={property} />
        <div>
          <strong>{property.name}</strong>
          <span>{[property.district, property.city].filter(Boolean).join(", ")}</span>
        </div>
      </header>
      <main className="guest">
        {resumable && (
          <Link className="resume" to={`/sejour/${resume.token}`}>
            <strong>{resume.booking.state === "awaiting_payment" ? "Terminer votre paiement" : "Suivre votre réservation"}</strong>
            <span>Chambre {resume.booking.roomName}, {period(resume.booking)}</span>
          </Link>
        )}
        <h1>Réservez votre chambre</h1>
        {property.naps && (
          <Choice legend="Vous venez pour" name="unit" value={unit} onChange={setUnit}
            options={[["night", "Nuit"], ["nap", `Sieste (${duration(property.napMinutes)})`]] as const} />
        )}
        {!property.bookable && (
          <p>La réservation en ligne n'est pas encore ouverte. <a href={`tel:${property.phone}`}>Appeler le {property.phone}</a></p>
        )}
        {unit === "nap" ? <Naps property={property} /> : <Nights property={property} />}
      </main>
    </>
  );
}

/** Disponibilités pour une recherche. Le résultat reste lié à son adresse : jamais les chambres d'une autre date. */
function useAvailability<T>(path: string) {
  const [result, setResult] = useState<{ path: string; list: T[] }>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setError("");
    if (!path) return;
    let stale = false;
    api<T[]>(path).then(
      (list) => !stale && setResult({ path, list }),
      (cause) => !stale && setError(messageOf(cause)),
    );
    return () => {
      stale = true;
    };
  }, [path, attempt]);
  return { list: result?.path === path ? result.list : undefined, error, retry: () => setAttempt((n) => n + 1) };
}

function Nights({ property }: { property: PublicProperty }) {
  const [dates, setDates] = useState({ checkIn: property.today, checkOut: addDays(property.today, 1) });
  const [chosen, setChosen] = useState<Room>();
  const nights = dates.checkIn && dates.checkOut ? nightsBetween(dates.checkIn, dates.checkOut) : 0;
  const query = nights >= 1 && nights <= MAX_ONLINE_NIGHTS ? new URLSearchParams(dates).toString() : "";
  const { list, error, retry } = useAvailability<Room>(query && `/public/properties/${property.slug}/rooms?${query}`);
  return (
    <>
        <div className="row">
          <Field label="Arrivée" type="date" required value={dates.checkIn} min={property.today} max={addDays(property.today, 365)}
            onChange={({ target: { value } }) => setDates((d) => ({
              checkIn: value, checkOut: value && nights > 0 ? addDays(value, nights) : d.checkOut,
            }))} />
          <Field label="Départ" type="date" required value={dates.checkOut} min={dates.checkIn ? addDays(dates.checkIn, 1) : undefined}
            onChange={({ target: { value } }) => setDates((d) => ({ ...d, checkOut: value }))} />
        </div>
        {!query && <p className="muted">Le séjour doit durer de 1 à {MAX_ONLINE_NIGHTS} nuits.</p>}
        <ErrorText>{error}</ErrorText>
        {error && <button type="button" onClick={retry}>Réessayer</button>}
        {query && !error && (
          <h2 aria-live="polite">{!list ? "Recherche des chambres…"
            : list.length ? `${plural(list.length, "chambre libre", "chambres libres")} pour ${plural(nights, "nuit")}`
            : "Complet à ces dates. Essayez d'autres jours."}</h2>
        )}
        <ul className="rooms">
          {list?.map((room) => (
            <li key={room.id}>
              <div>
                <strong>Chambre {room.name}</strong>
                <span>{[room.category, plural(room.capacity, "personne")].filter(Boolean).join(", ")}</span>
                <span><b>{money(room.pricePerNight * nights, property.currency)}</b>
                  {nights > 1 && ` (${money(room.pricePerNight, property.currency)} par nuit)`}</span>
              </div>
              {property.bookable && <button type="button" className="primary" aria-label={`Réserver la chambre ${room.name}`}
                onClick={() => setChosen(room)}>Réserver</button>}
            </li>
          ))}
        </ul>
      {chosen && query && (
        <GuestSheet property={property} room={chosen} price={chosen.pricePerNight * nights} path="holds" body={dates}
          when={period({ ...dates, startMin: null, endMin: null })}
          onClose={() => {
            setChosen(undefined);
            retry();
          }} />
      )}
    </>
  );
}

function Naps({ property }: { property: PublicProperty }) {
  const [day, setDay] = useState(property.today);
  const [chosen, setChosen] = useState<{ room: NapRoom; start: number }>();
  const { list, error, retry } = useAvailability<NapRoom>(day && `/public/properties/${property.slug}/naps?day=${day}`);
  const open = list?.filter((room) => room.starts.length > 0);
  return (
    <>
      <Field label="Jour" type="date" required value={day} min={property.today} max={addDays(property.today, 365)}
        onChange={(e) => setDay(e.target.value)} />
      <ErrorText>{error}</ErrorText>
      {error && <button type="button" onClick={retry}>Réessayer</button>}
      {day && !error && (
        <h2 aria-live="polite">{!open ? "Recherche des chambres…"
          : open.length ? "Choisissez votre heure d'arrivée" : "Plus de sieste possible ce jour-là. Essayez un autre jour."}</h2>
      )}
      {open?.map((room) => (
        <article key={room.id} className="card">
          <p><strong>Chambre {room.name}</strong>, {money(room.napPrice, property.currency)}
            {room.category && <><br /><span className="muted">{room.category}</span></>}</p>
          <div className="times">
            {room.starts.map((start) => (
              <button key={start} type="button" disabled={!property.bookable} aria-label={`Chambre ${room.name} à ${toTime(start)}`}
                onClick={() => setChosen({ room, start })}>{toTime(start)}</button>
            ))}
          </div>
        </article>
      ))}
      {chosen && (
        <GuestSheet property={property} room={chosen.room} price={chosen.room.napPrice} path="nap-holds"
          body={{ day, startMin: chosen.start }}
          when={period({ checkIn: day, checkOut: day, startMin: chosen.start, endMin: chosen.start + property.napMinutes })}
          onClose={() => {
            setChosen(undefined);
            retry();
          }} />
      )}
    </>
  );
}

function GuestSheet({ property, room, price, when, path, body, onClose }: {
  property: PublicProperty; room: Room; price: number; when: string; path: string; body: object; onClose: () => void;
}) {
  const navigate = useNavigate();
  const [id] = useState(() => crypto.randomUUID());
  const { pending, error, run } = useAction();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const { token } = await api<{ token: string }>(`/public/properties/${property.slug}/${path}`, "POST", {
        ...body, id, roomId: room.id, guestName: form.get("name"), guestPhone: form.get("phone"),
      });
      remember(property.slug, token);
      await navigate(`/sejour/${token}`);
    });
  };
  return (
    <Sheet title={`Chambre ${room.name}`} onClose={onClose}>
      <p>{when[0]!.toUpperCase() + when.slice(1)}, <strong>{money(price, property.currency)}</strong></p>
      {room.depositAmount > 0 && <p className="muted">Caution de {money(room.depositAmount, property.currency)} à remettre à l'arrivée.</p>}
      <form onSubmit={submit}>
        <Field label="Votre nom" name="name" autoComplete="name" required maxLength={100} />
        <Field label="Votre téléphone" name="phone" type="tel" autoComplete="tel" required placeholder="6 99 00 00 00" />
        <ErrorText>{error}</ErrorText>
        <button className="primary" disabled={pending}>{pending ? "Réservation…" : "Continuer vers le paiement"}</button>
        <p className="muted">La chambre est gardée quelques minutes, le temps de payer l'acompte.</p>
      </form>
    </Sheet>
  );
}
