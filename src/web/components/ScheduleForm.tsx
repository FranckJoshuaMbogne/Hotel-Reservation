import { type FormEvent, useEffect, useState } from "react";
import type { Calendar, Schedule } from "../../shared/api";
import { fromTime, toTime } from "../../shared/dates";
import { api } from "../api";
import { useAction } from "../hooks";
import { useSession } from "../session";
import { ErrorText, Field } from "./ui";

export function ScheduleForm() {
  const { property } = useSession();
  const [schedule, setSchedule] = useState<Schedule>();
  const [saved, setSaved] = useState(false);
  const { pending, error, run } = useAction();
  useEffect(() => void run(async () =>
    setSchedule((await api<Calendar>(`/properties/${property.id}/calendar?days=1`)).schedule)), [property.id]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const time = (name: string) => fromTime(String(form.get(name)));
    setSaved(false);
    void run(async () => {
      await api(`/properties/${property.id}/schedule`, "PUT", {
        checkInMin: time("in"), checkOutMin: time("out"), napOpenMin: time("open"), napCloseMin: time("close"),
        napMinutes: Math.round(Number(form.get("hours")) * 60),
      });
      setSaved(true);
    });
  };

  return (
    <section>
      <h2>Horaires et sieste</h2>
      <p className="muted">Ces heures évitent de vendre une sieste pendant la nuit d'un client. Le prix de la sieste se règle dans chaque chambre.</p>
      {schedule ? (
        <form onSubmit={submit}>
          <div className="row">
            <Field label="Départ avant" name="out" type="time" required defaultValue={toTime(schedule.checkOutMin)} />
            <Field label="Arrivée dès" name="in" type="time" required defaultValue={toTime(schedule.checkInMin)} />
          </div>
          <div className="row">
            <Field label="Siestes dès" name="open" type="time" required defaultValue={toTime(schedule.napOpenMin)} />
            <Field label="Siestes jusqu'à" name="close" type="time" required defaultValue={toTime(schedule.napCloseMin)} />
          </div>
          <Field label="Durée d'une sieste (heures)" name="hours" type="number" inputMode="decimal" min={0.5} max={12} step={0.5}
            required defaultValue={schedule.napMinutes / 60} />
          <ErrorText>{error}</ErrorText>
          <button className="primary" disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer les horaires"}</button>
          <p role="status" className="muted">{saved && "Horaires enregistrés."}</p>
        </form>
      ) : error ? <ErrorText>{error}</ErrorText> : <p className="muted">Chargement…</p>}
    </section>
  );
}
