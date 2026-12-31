import { type FormEvent, useEffect, useState } from "react";
import { OPERATOR_NAMES, type Operator, OPERATORS, type PaymentSettings } from "../../shared/api";
import { api } from "../api";
import { useAction } from "../hooks";
import { useSession } from "../session";
import { buildUssd, splitUssd } from "../ussd";
import { ErrorText, Field } from "./ui";

type Draft = ReturnType<typeof splitUssd> & { merchantName: string };
type Drafts = Record<Operator, Draft>;

const codeOf = (draft: Draft) =>
  draft.custom.trim() || (draft.merchantCode.trim() && buildUssd(draft.prefix, draft.merchantCode));

export function PaymentSettingsForm() {
  const { property } = useSession();
  const path = `/properties/${property.id}/payment-settings`;
  const [advance, setAdvance] = useState("");
  const [drafts, setDrafts] = useState<Drafts>();
  const [saved, setSaved] = useState(false);
  const { pending, error, run } = useAction();

  useEffect(() => void run(async () => {
    const settings = await api<PaymentSettings>(path);
    setAdvance(String(settings.advancePercent));
    setDrafts(Object.fromEntries(OPERATORS.map((operator) => {
      const channel = settings.channels.find((c) => c.operator === operator);
      return [operator, { ...splitUssd(operator, channel?.ussdCode), merchantName: channel?.merchantName ?? "" }];
    })) as Drafts);
  }), [path]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!drafts) return;
    setSaved(false);
    void run(async () => {
      await api(path, "PUT", {
        advancePercent: Number(advance),
        // Sans code marchand, l'opérateur n'est pas proposé aux clients.
        channels: OPERATORS.filter((operator) => codeOf(drafts[operator])).map((operator) => ({
          operator, ussdCode: codeOf(drafts[operator]), merchantName: drafts[operator].merchantName,
        })),
      });
      setSaved(true);
    });
  };

  return (
    <section>
      <h2>Paiement Mobile Money</h2>
      <p className="muted">Complétez votre code marchand. Le montant s'ajoute tout seul à chaque réservation.</p>
      {drafts ? (
        <form onSubmit={submit}>
          {OPERATORS.map((operator) => {
            const draft = drafts[operator];
            const code = codeOf(draft);
            const change = (field: keyof Draft) => (event: { target: { value: string } }) => {
              setSaved(false);
              setDrafts({ ...drafts, [operator]: { ...draft, [field]: event.target.value } });
            };
            return (
              <fieldset key={operator} className="group">
                <legend>{OPERATOR_NAMES[operator]}</legend>
                <div className="row">
                  <Field label="Début du code" value={draft.prefix} onChange={change("prefix")} maxLength={20}
                    autoComplete="off" disabled={!!draft.custom} />
                  <Field label="Code marchand" value={draft.merchantCode} onChange={change("merchantCode")} maxLength={20}
                    inputMode="numeric" pattern="[0-9]+" title="Chiffres uniquement" autoComplete="off"
                    placeholder="À compléter" disabled={!!draft.custom} />
                </div>
                {code ? (
                  <>
                    <p>Vos clients composeront <strong className="link">{code}</strong></p>
                    <Field label="Nom du compte marchand" value={draft.merchantName} onChange={change("merchantName")}
                      required maxLength={60} autoComplete="off" hint="Le nom que le client voit avant de valider." />
                    <p className="muted">Testez ce code sur un téléphone avec un petit montant avant de le proposer.</p>
                  </>
                ) : <p className="muted">Pas encore proposé à vos clients.</p>}
                <details open={!!draft.custom || undefined}>
                  <summary>Mon code a une autre forme</summary>
                  <Field label="Code complet" value={draft.custom} onChange={change("custom")} maxLength={80}
                    autoComplete="off" autoCapitalize="none" placeholder="*…#"
                    hint="Écrivez {montant} à l'endroit du montant, s'il en fait partie." />
                </details>
              </fieldset>
            );
          })}
          <Field label="Acompte à la réservation (%)" type="number" inputMode="numeric" min={10} max={100} required
            value={advance} onChange={(e) => setAdvance(e.target.value)} hint="Le reste se paie à l'arrivée." />
          <ErrorText>{error}</ErrorText>
          <button className="primary" disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer le paiement"}</button>
          <p role="status" className="muted">{saved && "Paiement enregistré."}</p>
        </form>
      ) : error ? <ErrorText>{error}</ErrorText> : <p className="muted">Chargement…</p>}
    </section>
  );
}
