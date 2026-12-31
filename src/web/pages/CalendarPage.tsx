import { useState } from "react";
import { Link } from "react-router";
import { addDays, listNights, nightsBetween, toTime } from "../../shared/dates";
import { type StayTarget, StaySheet } from "../components/StaySheet";
import { ErrorText } from "../components/ui";
import { dayNumber, describeStay, longDate, period, shortDate, weekday } from "../format";
import { useCalendar } from "../hooks";
import { useSession } from "../session";

const DAYS = 14;

export function CalendarPage() {
  const { property } = useSession();
  const [from, setFrom] = useState<string>();
  const { data, error, reload } = useCalendar(property.id, from, DAYS);
  const [target, setTarget] = useState<StayTarget>();
  if (!data) return <main><ErrorText>{error}</ErrorText>{!error && <p className="muted">Chargement…</p>}</main>;

  const end = addDays(data.from, data.days);
  const dates = listNights(data.from, end);
  const oldest = addDays(data.today, -1);

  return (
    <main className="wide">
      <div className="calendar-head">
        <h1>{shortDate(data.from)} au {shortDate(addDays(end, -1))}</h1>
        <nav aria-label="Période">
          <button type="button" aria-label="Deux semaines avant" onClick={() => setFrom(addDays(data.from, -DAYS))}>←</button>
          <button type="button" onClick={() => setFrom(undefined)}>Aujourd'hui</button>
          <button type="button" aria-label="Deux semaines après" onClick={() => setFrom(end)}>→</button>
        </nav>
      </div>
      <ErrorText>{error}</ErrorText>
      {data.rooms.length === 0 ? (
        <p className="lead">Le calendrier apparaîtra dès votre première chambre. <Link to="/chambres">Ajouter des chambres</Link></p>
      ) : (
        <div className="calendar" style={{ "--days": data.days } as React.CSSProperties} key={data.from}>
          <div className="line head">
            <span className="name">Chambre</span>
            {dates.map((date) => (
              <span key={date} className={date === data.today ? "day today" : "day"}>
                <small>{weekday(date)}</small>{dayNumber(date)}
              </span>
            ))}
          </div>
          {data.rooms.map((room) => {
            const own = data.stays.filter((stay) => stay.roomId === room.id);
            const stays = own.filter((stay) => stay.unit === "night");
            const naps = own.filter((stay) => stay.unit === "nap").sort((a, b) => (a.startMin ?? 0) - (b.startMin ?? 0));
            const rows = 1 + Math.max(0, ...naps.map((nap) => naps.filter((n) => n.checkIn === nap.checkIn).length));
            const isTaken = (date: string) => stays.some((s) => s.checkIn <= date && date < s.checkOut);
            return (
              <div className="line" key={room.id}>
                <span className="name" style={{ gridRow: `1 / ${rows + 1}` }}>{room.name}</span>
                {dates.map((date, i) => !isTaken(date) && (
                  <button key={date} type="button" className="cell" style={{ gridColumn: i + 2 }} disabled={date < oldest}
                    aria-label={`Chambre ${room.name}, libre ${longDate(date)}`} onClick={() => setTarget({ room, date })} />
                ))}
                {stays.map((stay) => {
                  const first = Math.max(0, nightsBetween(data.from, stay.checkIn));
                  const last = Math.min(data.days, nightsBetween(data.from, stay.checkOut));
                  const { tone, label } = describeStay(stay);
                  return (
                    <button key={stay.id} type="button" className={`stay ${tone}`}
                      style={{ gridColumn: `${first + 2} / ${last + 2}` }}
                      aria-label={`Chambre ${room.name}, ${label}, du ${shortDate(stay.checkIn)} au ${shortDate(stay.checkOut)}`}
                      onClick={() => setTarget({ room, stay })}><span>{label}</span></button>
                  );
                })}
                {naps.map((nap) => (
                  <button key={nap.id} type="button" className={`stay nap ${describeStay(nap).tone}`}
                    style={{
                      gridColumn: nightsBetween(data.from, nap.checkIn) + 2,
                      gridRow: 2 + naps.filter((n) => n.checkIn === nap.checkIn).indexOf(nap),
                    }}
                    aria-label={`Chambre ${room.name}, sieste ${period(nap)}`}
                    onClick={() => setTarget({ room, stay: nap })}>{toTime(nap.startMin ?? 0)}</button>
                ))}
              </div>
            );
          })}
        </div>
      )}
      {data.rooms.length > 0 && (
        <p className="legend"><i className="guest" />Client <i className="pending" />En attente <i className="blocked" />Indisponible</p>
      )}
      {target && <StaySheet target={target} today={data.today} schedule={data.schedule} onClose={() => setTarget(undefined)} onSaved={reload} />}
    </main>
  );
}
