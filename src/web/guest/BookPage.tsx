import { type FormEvent, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { type Booking, MAX_ONLINE_NIGHTS, type PublicProperty, type Room } from "../../shared/api";
import { addDays, nightsBetween } from "../../shared/dates";
import { api } from "../api";
import { Logo, useBranding } from "../components/Brand";
import { ErrorText, Field, Sheet } from "../components/ui";
import { money, plural, shortDate } from "../format";
import { messageOf, useAction } from "../hooks";
import { recall, remember } from "./pending";

export function BookPage({ slug }: { slug: string }) {
  const [property, setProperty] = useState<PublicProperty>();
  const [error, setError] = useState("");
  const [resume, setResume] = useState<{ token: string; booking: Booking }>();
  const [dates, setDates] = useState({ checkIn: "", checkOut: "" });
  /** Associé aux dates demandées, pour ne jamais montrer les chambres d'une autre période. */
  const [rooms, setRooms] = useState<{ query: string; list: Room[] }>();
  const [chosen, setChosen] = useState<Room>();

  useEffect(() => {
    api<PublicProperty>(`/public/properties/${slug}`).then((p) => {
      setProperty(p);
      setDates({ checkIn: p.today, checkOut: addDays(p.today, 1) });
      document.title = `Réserver, ${p.name}`;
    }, (cause) => setError(messageOf(cause)));
    const token = recall(slug);
    if (token) api<Booking>(`/public/bookings/${token}`).then((booking) => setResume({ token, booking }), () => {});
  }, [slug]);

  useBranding(property);
  const nights = dates.checkIn && dates.checkOut ? nightsBetween(dates.checkIn, dates.checkOut) : 0;
  const query = nights >= 1 && nights <= MAX_ONLINE_NIGHTS ? new URLSearchParams(dates).toString() : "";
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!query) return;
    let stale = false;
    setError("");
    api<Room[]>(`/public/properties/${slug}/rooms?${query}`).then(
      (list) => !stale && setRooms({ query, list }),
      (cause) => !stale && setError(messageOf(cause)),
    );
    return () => {
      stale = true;
    };
  }, [slug, query, attempt]);

  if (!property) return <main className="narrow"><ErrorText>{error}</ErrorText>{!error && <p className="muted">Chargement…</p>}</main>;
  const list = rooms?.query === query ? rooms.list : undefined;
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
            <span>Chambre {resume.booking.roomName}, dès le {shortDate(resume.booking.checkIn)}</span>
          </Link>
        )}
        <h1>Choisissez vos dates</h1>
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
        {error && <button type="button" onClick={() => setAttempt(attempt + 1)}>Réessayer</button>}
        {query && !error && (
          <h2 aria-live="polite">{!list ? "Recherche des chambres…"
            : list.length ? `${plural(list.length, "chambre libre", "chambres libres")} pour ${plural(nights, "nuit")}`
            : "Complet à ces dates. Essayez d'autres jours."}</h2>
        )}
        {!property.bookable && (
          <p>La réservation en ligne n'est pas encore ouverte. <a href={`tel:${property.phone}`}>Appeler le {property.phone}</a></p>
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
      </main>
      {chosen && query && (
        <GuestSheet property={property} room={chosen} {...dates}
          onClose={() => {
            setChosen(undefined);
            setAttempt(attempt + 1);
          }} />
      )}
    </>
  );
}

function GuestSheet({ property, room, checkIn, checkOut, onClose }: {
  property: PublicProperty; room: Room; checkIn: string; checkOut: string; onClose: () => void;
}) {
  const navigate = useNavigate();
  const [id] = useState(() => crypto.randomUUID());
  const { pending, error, run } = useAction();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const { token } = await api<{ token: string }>(`/public/properties/${property.slug}/holds`, "POST", {
        id, roomId: room.id, checkIn, checkOut, guestName: form.get("name"), guestPhone: form.get("phone"),
      });
      remember(property.slug, token);
      await navigate(`/sejour/${token}`);
    });
  };
  return (
    <Sheet title={`Chambre ${room.name}`} onClose={onClose}>
      <p>Du {shortDate(checkIn)} au {shortDate(checkOut)}, <strong>
        {money(room.pricePerNight * nightsBetween(checkIn, checkOut), property.currency)}</strong></p>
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
