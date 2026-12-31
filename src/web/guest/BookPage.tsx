import { AirVent, BedDouble, CalendarDays, ChevronRight, Clock, Fan, MapPin, Moon, Phone, QrCode, ShieldCheck, Smartphone, Sun, Users } from "lucide-react";
import { type CSSProperties, type FormEvent, type ReactNode, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { type Booking, MAX_ONLINE_NIGHTS, type NapRoom, type PublicProperty, type Room } from "../../shared/api";
import { addDays, isDate, nightsBetween, toTime } from "../../shared/dates";
import { api, ApiError } from "../api";
import { Logo, useBranding } from "../components/Brand";
import { ErrorText, Field, Sheet } from "../components/ui";
import { duration, longDate, money, period, plural } from "../format";
import { messageOf, useAction } from "../hooks";
import { comfort, Facade } from "./Art";
import { Gallery, viewsOf } from "./Gallery";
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
  const resumable = resume && ["awaiting_payment", "verifying", "late", "confirmed", "arrived"].includes(resume.booking.state);
  const place = [property.district, property.city].filter(Boolean).join(", ");

  return (
    <div className="book">
      <header className="cover-page">
        <div className="welcome">
          <Logo branding={property} />
          <h1>{property.name}</h1>
          <p><MapPin aria-hidden="true" />{place}</p>
        </div>
        <Facade />
      </header>
      <main>
        {resumable && (
          <Link className="resume" to={`/sejour/${resume.token}`}>
            <span><strong>{resume.booking.state === "awaiting_payment" ? "Terminer votre paiement" : "Voir votre réservation"}</strong>
              Chambre {resume.booking.roomName}, {period(resume.booking)}</span>
            <ChevronRight aria-hidden="true" />
          </Link>
        )}
        {property.naps && (
          <fieldset className="units">
            <legend>Vous venez pour</legend>
            <label>
              <input type="radio" name="unit" checked={unit === "night"} onChange={() => setUnit("night")} />
              <span><Moon aria-hidden="true" /><b>Nuit</b><small>Une nuit ou plus</small></span>
            </label>
            <label>
              <input type="radio" name="unit" checked={unit === "nap"} onChange={() => setUnit("nap")} />
              <span><Sun aria-hidden="true" /><b>Sieste</b><small>{duration(property.napMinutes)} en journée</small></span>
            </label>
          </fieldset>
        )}
        {!property.bookable && (
          <div className="notice call">
            <p>La réservation en ligne n'est pas ouverte pour le moment. Appelez l'établissement pour réserver.</p>
            <a className="button" href={`tel:${property.phone}`}><Phone aria-hidden="true" />{property.phone}</a>
          </div>
        )}
        {unit === "nap" ? <Naps property={property} /> : <Nights property={property} />}
        <ul className="promises">
          <li><Clock aria-hidden="true" /><span><b>Chambre gardée</b>le temps de payer votre acompte</span></li>
          <li><Smartphone aria-hidden="true" /><span><b>Mobile Money ou Orange Money</b>vous payez depuis votre téléphone</span></li>
          <li><QrCode aria-hidden="true" /><span><b>Pass QR</b>à montrer en arrivant</span></li>
        </ul>
      </main>
    </div>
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

/** Chambres identiques réunies : le client choisit un type de chambre, pas un numéro parmi quinze. */
function groupRooms<T extends Room>(rooms: T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const room of rooms) {
    const key = JSON.stringify([room.category.trim().toLowerCase(), room.capacity, room.pricePerNight, room.napPrice, room.depositAmount]);
    groups.set(key, [...(groups.get(key) ?? []), room]);
  }
  return [...groups.values()];
}

const titleOf = (rooms: Room[]) => {
  const category = rooms[0]!.category.trim();
  if (!category) return rooms.length === 1 ? `Chambre ${rooms[0]!.name}` : "Chambre";
  const name = /chambre|studio|suite|appartement/i.test(category) ? category : `Chambre ${category.toLowerCase()}`;
  return name[0]!.toUpperCase() + name.slice(1);
};

function Features({ room }: { room: Room }) {
  const { fan, air } = comfort(room.category);
  return (
    <ul className="features">
      <li><Users aria-hidden="true" />{plural(room.capacity, "personne")}</li>
      {fan && <li><Fan aria-hidden="true" />Ventilateur</li>}
      {air && <li><AirVent aria-hidden="true" />Climatisation</li>}
      {room.depositAmount > 0 && <li><ShieldCheck aria-hidden="true" />Caution</li>}
    </ul>
  );
}

/** Un type de chambre. Si ses chambres ont des photos différentes, le client réserve celle qu'il regarde. */
function Offer<T extends Room>({ rooms, order, children }: { rooms: T[]; order: number; children: (shown: T[], name: string) => ReactNode }) {
  const [index, setIndex] = useState(0);
  const views = viewsOf(rooms);
  const shown = views[index] ?? views[0]!;
  const title = titleOf(rooms);
  const name = views.length > 1 && shown.length === 1 && rooms[0]!.category.trim() ? `${title} ${shown[0]!.name}` : title;
  return (
    <article className="offer" style={{ "--i": order } as CSSProperties}>
      <Gallery views={views} title={title} onView={setIndex} />
      <div className="offer-body">
        <h3>{title}</h3>
        <Features room={rooms[0]!} />
        {children(shown, name)}
      </div>
    </article>
  );
}

const Skeleton = () => <div className="offers" aria-hidden="true"><div className="offer skeleton" /><div className="offer skeleton" /></div>;

/** Prochain vendredi, ou aujourd'hui si le week-end a commencé. */
function weekend(today: string) {
  const weekDay = new Date(`${today}T00:00:00Z`).getUTCDay();
  const start = addDays(today, weekDay === 6 ? 0 : (5 - weekDay + 7) % 7);
  return { checkIn: start, checkOut: addDays(start, weekDay === 6 ? 1 : 2) };
}

/** Dates choisies sur le site de l'établissement, transmises par widget.js. */
function requestedDates(today: string) {
  const query = new URLSearchParams(location.search);
  const checkIn = query.get("arrivee") ?? "";
  const checkOut = query.get("depart") ?? "";
  const valid = isDate(checkIn) && isDate(checkOut) && checkIn >= today && checkOut > checkIn;
  return valid ? { checkIn, checkOut } : { checkIn: today, checkOut: addDays(today, 1) };
}

function Nights({ property }: { property: PublicProperty }) {
  const { today } = property;
  const [dates, setDates] = useState(() => requestedDates(today));
  const [chosen, setChosen] = useState<{ rooms: Room[]; name: string }>();
  const nights = dates.checkIn && dates.checkOut ? nightsBetween(dates.checkIn, dates.checkOut) : 0;
  const query = nights >= 1 && nights <= MAX_ONLINE_NIGHTS ? new URLSearchParams(dates).toString() : "";
  const { list, error, retry } = useAvailability<Room>(query && `/public/properties/${property.slug}/rooms?${query}`);
  const shortcuts = [
    ["Ce soir", { checkIn: today, checkOut: addDays(today, 1) }],
    ["Demain", { checkIn: addDays(today, 1), checkOut: addDays(today, 2) }],
    ["Ce week-end", weekend(today)],
  ] as const;
  return (
    <>
      <div className="when">
        <div className="shortcuts">
          {shortcuts.map(([label, value]) => (
            <button key={label} type="button" aria-pressed={value.checkIn === dates.checkIn && value.checkOut === dates.checkOut}
              onClick={() => setDates(value)}>{label}</button>
          ))}
        </div>
        <div className="row">
          <Field label="Arrivée" type="date" required value={dates.checkIn} min={today} max={addDays(today, 365)}
            onChange={({ target: { value } }) => setDates((d) => ({
              checkIn: value, checkOut: value && nights > 0 ? addDays(value, nights) : d.checkOut,
            }))} />
          <Field label="Départ" type="date" required value={dates.checkOut} min={dates.checkIn ? addDays(dates.checkIn, 1) : undefined}
            onChange={({ target: { value } }) => setDates((d) => ({ ...d, checkOut: value }))} />
        </div>
      </div>
      {!query && <p className="muted">Le séjour doit durer de 1 à {MAX_ONLINE_NIGHTS} nuits.</p>}
      <ErrorText>{error}</ErrorText>
      {error && <button type="button" onClick={retry}>Réessayer</button>}
      {query && !error && (
        <h2 aria-live="polite">{!list ? "Recherche des chambres…"
          : list.length ? `${plural(list.length, "chambre libre", "chambres libres")} pour ${plural(nights, "nuit")}`
          : "Complet à ces dates. Essayez d'autres jours."}</h2>
      )}
      {query && !error && !list && <Skeleton />}
      <div className="offers" key={query}>
        {groupRooms(list ?? []).map((rooms, i) => (
          <Offer key={rooms.map((r) => r.id).join()} rooms={rooms} order={i}>
            {(shown, name) => (
              <>
                {rooms.length <= 3 && <p className="few">{rooms.length === 1 ? "Dernière chambre libre" : `Plus que ${rooms.length} chambres libres`}</p>}
                <div className="price">
                  <p><strong>{money(rooms[0]!.pricePerNight * nights, property.currency)}</strong>
                    <small>{nights > 1 ? `${plural(nights, "nuit")} à ${money(rooms[0]!.pricePerNight, property.currency)}` : "la nuit"}</small></p>
                  {property.bookable && <button type="button" className="primary" aria-label={`Réserver : ${name}`}
                    onClick={() => setChosen({ rooms: shown, name })}>Réserver</button>}
                </div>
              </>
            )}
          </Offer>
        ))}
      </div>
      {chosen && query && (
        <GuestSheet property={property} {...chosen} price={chosen.rooms[0]!.pricePerNight * nights} path="holds" body={dates}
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
  const { today } = property;
  const [day, setDay] = useState(today);
  const [chosen, setChosen] = useState<{ rooms: NapRoom[]; name: string; start: number }>();
  const { list, error, retry } = useAvailability<NapRoom>(day && `/public/properties/${property.slug}/naps?day=${day}`);
  const open = list?.filter((room) => room.starts.length > 0);
  return (
    <>
      <div className="when">
        <div className="shortcuts">
          {[["Aujourd'hui", today], ["Demain", addDays(today, 1)]].map(([label, value]) => (
            <button key={label} type="button" aria-pressed={day === value} onClick={() => setDay(value!)}>{label}</button>
          ))}
        </div>
        <Field label="Jour" type="date" required value={day} min={today} max={addDays(today, 365)}
          onChange={(e) => setDay(e.target.value)} />
      </div>
      <ErrorText>{error}</ErrorText>
      {error && <button type="button" onClick={retry}>Réessayer</button>}
      {day && !error && (
        <h2 aria-live="polite">{!open ? "Recherche des chambres…"
          : open.length ? "Choisissez votre heure d'arrivée" : "Plus de sieste possible ce jour-là. Essayez un autre jour."}</h2>
      )}
      {day && !error && !open && <Skeleton />}
      <div className="offers" key={day}>
        {groupRooms(open ?? []).map((rooms, i) => (
          <Offer key={rooms.map((r) => r.id).join()} rooms={rooms} order={i}>
            {(shown, name) => (
              <>
                <div className="price"><p><strong>{money(rooms[0]!.napPrice, property.currency)}</strong><small>les {duration(property.napMinutes)}</small></p></div>
                <div className="times">
                  {[...new Set(shown.flatMap((r) => r.starts))].sort((a, b) => a - b).map((start) => (
                    <button key={start} type="button" disabled={!property.bookable} aria-label={`${name} à ${toTime(start)}`}
                      onClick={() => setChosen({ rooms: shown.filter((r) => r.starts.includes(start)), name, start })}>{toTime(start)}</button>
                  ))}
                </div>
              </>
            )}
          </Offer>
        ))}
      </div>
      {chosen && (
        <GuestSheet property={property} rooms={chosen.rooms} name={chosen.name} price={chosen.rooms[0]!.napPrice} path="nap-holds"
          body={{ day, startMin: chosen.start }}
          when={`${longDate(day)}, de ${toTime(chosen.start)} à ${toTime(chosen.start + property.napMinutes)}`}
          onClose={() => {
            setChosen(undefined);
            retry();
          }} />
      )}
    </>
  );
}

/** Une autre personne a pu prendre la première chambre entre-temps : on essaie les suivantes, identiques. */
async function holdFirstFree(rooms: Room[], hold: (roomId: string) => Promise<{ token: string }>) {
  let last: unknown;
  for (const room of rooms.slice(0, 5)) {
    try {
      return await hold(room.id);
    } catch (cause) {
      // duplicate_id : un envoi précédent, dont la réponse s'est perdue, a déjà obtenu une chambre suivante.
      if (!(cause instanceof ApiError && ["room_unavailable", "duplicate_id"].includes(cause.code))) throw cause;
      last = cause;
    }
  }
  throw last;
}

function GuestSheet({ property, rooms, name, price, when, path, body, onClose }: {
  property: PublicProperty; rooms: Room[]; name: string; price: number; when: string; path: string; body: object; onClose: () => void;
}) {
  const navigate = useNavigate();
  const [id] = useState(() => crypto.randomUUID());
  const { pending, error, run } = useAction();
  const room = rooms[0]!;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const { token } = await holdFirstFree(rooms, (roomId) => api(`/public/properties/${property.slug}/${path}`, "POST", {
        ...body, id, roomId, guestName: form.get("name"), guestPhone: form.get("phone"),
      }));
      remember(property.slug, token);
      await navigate(`/sejour/${token}`);
    });
  };
  return (
    <Sheet title={name} onClose={onClose}>
      <ul className="recap">
        <li><CalendarDays aria-hidden="true" />{when[0]!.toUpperCase() + when.slice(1)}</li>
        <li><BedDouble aria-hidden="true" /><strong>{money(price, property.currency)}</strong></li>
        {room.depositAmount > 0 && <li><ShieldCheck aria-hidden="true" />Caution de {money(room.depositAmount, property.currency)} à remettre à l'arrivée</li>}
      </ul>
      <form onSubmit={submit}>
        <Field label="Votre nom" name="name" autoComplete="name" required maxLength={100} />
        <Field label="Votre téléphone" name="phone" type="tel" autoComplete="tel" required placeholder="6 99 00 00 00" />
        <ErrorText>{error}</ErrorText>
        <button className={pending ? "primary busy" : "primary"} disabled={pending}>{pending ? "Réservation…" : "Continuer vers le paiement"}</button>
        <p className="muted">La chambre est gardée quelques minutes, le temps de payer l'acompte.</p>
      </form>
    </Sheet>
  );
}
