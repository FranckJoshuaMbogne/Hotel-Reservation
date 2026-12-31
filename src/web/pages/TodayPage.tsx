import { useState } from "react";
import { Link } from "react-router";
import type { Room, Stay } from "../../shared/api";
import { type StayTarget, StaySheet } from "../components/StaySheet";
import { ErrorText } from "../components/ui";
import { describeStay, longDate, money, plural, shortDate } from "../format";
import { useCalendar } from "../hooks";
import { useSession } from "../session";

export function TodayPage() {
  const { property } = useSession();
  const { data, error, reload } = useCalendar(property.id, undefined, 1);
  const [target, setTarget] = useState<StayTarget>();
  if (!data) return <main><ErrorText>{error}</ErrorText>{!error && <p className="muted">Chargement…</p>}</main>;

  const byRoom = new Map(data.stays.map((stay) => [stay.roomId, stay]));
  const free: Room[] = [];
  const taken: { room: Room; stay: Stay }[] = [];
  for (const room of data.rooms) {
    const stay = byRoom.get(room.id);
    if (stay) taken.push({ room, stay });
    else free.push(room);
  }

  return (
    <main>
      <p className="date">{longDate(data.today)}</p>
      <h1>{data.rooms.length === 0 ? "Ajoutez vos chambres"
        : free.length === 0 ? "Complet ce soir" : `${plural(free.length, "chambre libre", "chambres libres")} ce soir`}</h1>
      <ErrorText>{error}</ErrorText>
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
                    <span>{label}, départ le {shortDate(stay.checkOut)}</span>
                  </div>
                  <button type="button" aria-label={`Voir le séjour, chambre ${room.name}`}
                    onClick={() => setTarget({ room, stay })}>Voir</button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {target && <StaySheet target={target} today={data.today} onClose={() => setTarget(undefined)} onSaved={reload} />}
    </main>
  );
}
