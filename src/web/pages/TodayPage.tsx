import { useState } from "react";
import { Link } from "react-router";
import type { Alert, ManagedRoom, Stay } from "../../shared/api";
import { toTime } from "../../shared/dates";
import { api } from "../api";
import { VisitSheet } from "../components/VisitSheet";
import { canReceive, type StayTarget, StaySheet } from "../components/StaySheet";
import { ErrorText } from "../components/ui";
import { describeStay, longDate, money, plural, shortDate } from "../format";
import { useAction, useCalendar } from "../hooks";
import { useSession } from "../session";

function alertText({ kind, visit }: Alert) {
  const guest = visit.guestName || "un client";
  if (kind === "late_departure") return `Chambre ${visit.roomName} : l'heure de départ est passée, ${guest} n'est pas noté parti.`;
  return `Chambre ${visit.roomName} à nettoyer : ${guest} arrive${visit.arrivalMin === null ? " aujourd'hui" : ` vers ${toTime(visit.arrivalMin)}`}.`;
}

export function TodayPage() {
  const { property, desk } = useSession();
  const { data, error, reload } = useCalendar(property.id, undefined, 1);
  const [target, setTarget] = useState<StayTarget>();
  /** Séjour à accueillir ou à faire partir, en un appui depuis la liste. */
  const [visiting, setVisiting] = useState<string>();
  const cleaning = useAction();
  if (!data) return <main><ErrorText>{error}</ErrorText>{!error && <p className="muted">Chargement…</p>}</main>;

  const byRoom = new Map(data.stays.filter((s) => s.unit === "night").map((stay) => [stay.roomId, stay]));
  const naps = data.stays
    .filter((stay) => stay.unit === "nap")
    .sort((a, b) => (a.startMin ?? 0) - (b.startMin ?? 0));
  const free: ManagedRoom[] = [];
  const taken: { room: ManagedRoom; stay: Stay }[] = [];
  for (const room of data.rooms) {
    const stay = byRoom.get(room.id);
    if (stay) taken.push({ room, stay });
    else free.push(room);
  }

  const dirty = data.rooms.filter((room) => room.status === "dirty");
  // Clients présents dont la dernière nuit est passée : ils ne sont plus dans la liste de ce soir.
  const leaving = desk.data?.visits.filter((v) =>
    v.status === "checked_in" && (v.unit === "night" ? v.checkOut <= data.today : v.checkIn < data.today)) ?? [];
  const refresh = async () => {
    await Promise.all([reload(), desk.reload()]);
  };
  const action = (stay: Stay, room: ManagedRoom) => canReceive(stay, data.today) ? (
    <button type="button" aria-label={`${stay.status === "checked_in" ? "Départ" : "Arrivée"}, chambre ${room.name}`}
      onClick={() => setVisiting(stay.id)}>{stay.status === "checked_in" ? "Départ" : "Arrivée"}</button>
  ) : (
    <button type="button" aria-label={`Voir le séjour, chambre ${room.name}`} onClick={() => setTarget({ room, stay })}>Voir</button>
  );

  return (
    <main>
      <p className="date">{longDate(data.today)}</p>
      <h1>{data.rooms.length === 0 ? "Ajoutez vos chambres"
        : free.length === 0 ? "Complet ce soir" : `${plural(free.length, "chambre libre", "chambres libres")} ce soir`}</h1>
      <ErrorText>{error}</ErrorText>
      {desk.data?.alerts.map((alert) => (
        <button key={`${alert.kind}-${alert.visit.id}`} type="button" className="alert" onClick={() => setVisiting(alert.visit.id)}>
          {alertText(alert)}</button>
      ))}
      {leaving.length > 0 && (
        <>
          <h2>{plural(leaving.length, "départ")} à enregistrer</h2>
          <ul className="rooms">
            {leaving.map((visit) => (
              <li key={visit.id} className="guest">
                <div><strong>{visit.roomName}</strong><span>{visit.guestName || "Client direct"}</span></div>
                <button type="button" aria-label={`Départ, chambre ${visit.roomName}`} onClick={() => setVisiting(visit.id)}>Départ</button>
              </li>
            ))}
          </ul>
        </>
      )}
      {dirty.length > 0 && (
        <>
          <h2>{plural(dirty.length, "chambre")} à nettoyer</h2>
          <ErrorText>{cleaning.error}</ErrorText>
          <ul className="rooms">
            {dirty.map((room) => (
              <li key={room.id} className="pending">
                <div><strong>{room.name}</strong></div>
                <button type="button" disabled={cleaning.pending} aria-label={`Chambre ${room.name} prête`}
                  onClick={() => void cleaning.run(async () => {
                    await api(`/properties/${property.id}/rooms/${room.id}/status`, "PUT", { status: "ready" });
                    await refresh();
                  })}>Prête</button>
              </li>
            ))}
          </ul>
        </>
      )}
      {(leaving.length > 0 || dirty.length > 0) && free.length > 0 && <h2>Libres ce soir</h2>}
      {data.rooms.length === 0 && (
        <>
          <p className="lead">Il suffit de quelques secondes : vous pouvez en créer plusieurs d'un coup.</p>
          <Link className="button primary" to="/chambres">Ajouter des chambres</Link>
        </>
      )}
      {free.length > 0 && (
        <ul className="rooms">
          {free.map((room) => (
            <li key={room.id}>
              <div>
                <strong>{room.name}</strong>
                <span>{[room.category, money(room.pricePerNight, property.currency)].filter(Boolean).join(", ")}</span>
              </div>
              <button type="button" aria-label={`Occuper la chambre ${room.name}`}
                onClick={() => setTarget({ room, date: data.today })}>Occuper</button>
            </li>
          ))}
        </ul>
      )}
      {taken.length > 0 && (
        <>
          <h2>{plural(taken.length, "chambre prise", "chambres prises")}</h2>
          <ul className="rooms">
            {taken.map(({ room, stay }) => {
              const { tone, label } = describeStay(stay);
              return (
                <li key={room.id} className={tone}>
                  <div>
                    <strong>{room.name}</strong>
                    <span>{stay.status === "checked_in" ? "Sur place : " : ""}{label}, départ le {shortDate(stay.checkOut)}</span>
                  </div>
                  {action(stay, room)}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {naps.length > 0 && (
        <>
          <h2>{plural(naps.length, "sieste")} aujourd'hui</h2>
          <ul className="rooms">
            {naps.map((stay) => {
              const room = data.rooms.find((r) => r.id === stay.roomId);
              const { tone, label } = describeStay(stay);
              return room && (
                <li key={stay.id} className={tone}>
                  <div>
                    <strong>{toTime(stay.startMin ?? 0)} à {toTime(stay.endMin ?? 0)}</strong>
                    <span>Chambre {room.name}, {label}{stay.status === "checked_in" && ", sur place"}{stay.status === "checked_out" && ", parti"}</span>
                  </div>
                  {action(stay, room)}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {target && <StaySheet target={target} today={data.today} schedule={data.schedule} onClose={() => setTarget(undefined)} onSaved={refresh} />}
      {visiting && <VisitSheet stayId={visiting} onClose={() => setVisiting(undefined)} onChanged={reload} />}
    </main>
  );
}
