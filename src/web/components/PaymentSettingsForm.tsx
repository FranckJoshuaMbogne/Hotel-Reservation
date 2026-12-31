import { type FormEvent, useEffect, useState } from "react";
import { OPERATOR_NAMES, OPERATORS, type PaymentSettings } from "../../shared/api";
import { api } from "../api";
import { useAction } from "../hooks";
import { useSession } from "../session";
import { ErrorText, Field } from "./ui";

export function PaymentSettingsForm() {
  const { property } = useSession();
  const path = `/properties/${property.id}/payment-settings`;
  const [settings, setSettings] = useState<PaymentSettings>();
  const [saved, setSaved] = useState(false);
  const { pending, error, run } = useAction();
  useEffect(() => void run(async () => setSettings(await api<PaymentSettings>(path))), [path]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaved(false);
    void run(async () => {
      await api(path, "PUT", {
        advancePercent: Number(form.get("advance")),
        // Un opérateur dont le code est vide n'est simplement pas proposé aux clients.
        channels: OPERATORS.filter((o) => String(form.get(`${o}-code`)).trim()).map((operator) => ({
          operator, ussdCode: form.get(`${operator}-code`), merchantName: form.get(`${operator}-name`),
        })),
      });
      setSaved(true);
    });
  };

  return (
    <section>
      <h2>Paiement Mobile Money</h2>
      <p className="muted">
        Saisissez le code que vos clients composent pour vous payer. Écrivez {"{montant}"} à l'endroit du montant : il
        sera rempli tout seul. Testez le code sur un téléphone avant de l'enregistrer.
      </p>
      {settings ? (
        <form onSubmit={submit}>
          {OPERATORS.map((operator) => {
            const channel = settings.channels.find((c) => c.operator === operator);
            return (
              <fieldset key={operator} className="group">
                <legend>{OPERATOR_NAMES[operator]}</legend>
                <Field label="Code USSD marchand" name={`${operator}-code`} maxLength={80} autoComplete="off"
                  autoCapitalize="none" placeholder="*…*{montant}#" defaultValue={channel?.ussdCode} />
                <Field label="Nom du compte marchand" name={`${operator}-name`} maxLength={60} autoComplete="off"
                  hint="Le nom que le client voit avant de valider." defaultValue={channel?.merchantName} />
              </fieldset>
            );
          })}
          <Field label="Acompte à la réservation (%)" name="advance" type="number" inputMode="numeric" min={10} max={100}
            required defaultValue={settings.advancePercent} hint="Le reste se paie à l'arrivée." />
          <ErrorText>{error}</ErrorText>
          <button className="primary" disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer le paiement"}</button>
          <p role="status" className="muted">{saved && "Paiement enregistré."}</p>
        </form>
      ) : error ? <ErrorText>{error}</ErrorText> : <p className="muted">Chargement…</p>}
    </section>
  );
}
