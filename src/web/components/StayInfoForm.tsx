import { type FormEvent, useEffect, useId, useState } from "react";
import type { StayInfo } from "../../shared/api";
import { api } from "../api";
import { useAction } from "../hooks";
import { useSession } from "../session";
import { ErrorText, Field } from "./ui";

export function StayInfoForm() {
  const { property } = useSession();
  const path = `/properties/${property.id}/stay-info`;
  const rules = useId();
  const [info, setInfo] = useState<StayInfo>();
  const [saved, setSaved] = useState(false);
  const { pending, error, run } = useAction();
  useEffect(() => void run(async () => setInfo(await api<StayInfo>(path))), [path]);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setSaved(false);
    void run(async () => {
      await api(path, "PUT", values);
      setSaved(true);
    });
  };
  return (
    <section>
      <h2>Wi-Fi et règles de la maison</h2>
      <p className="muted">Le client les voit sur son téléphone une fois son arrivée enregistrée, jamais avant.</p>
      {info ? (
        <form onSubmit={submit}>
          <Field label="Nom du Wi-Fi" name="wifiName" maxLength={60} autoComplete="off" defaultValue={info.wifiName} />
          <Field label="Code du Wi-Fi" name="wifiPassword" maxLength={80} autoComplete="off" spellCheck={false}
            autoCapitalize="none" defaultValue={info.wifiPassword} />
          <div className="field">
            <label htmlFor={rules}>Règles et informations utiles</label>
            <textarea id={rules} name="houseRules" rows={4} maxLength={2000} defaultValue={info.houseRules} />
          </div>
          <ErrorText>{error}</ErrorText>
          <button className="primary" disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer ces informations"}</button>
          <p role="status" className="muted">{saved && "Informations enregistrées."}</p>
        </form>
      ) : error ? <ErrorText>{error}</ErrorText> : <p className="muted">Chargement…</p>}
    </section>
  );
}
