import { type FormEvent, useState } from "react";
import type { Property, PropertyType } from "../../shared/api";
import { useAction } from "../hooks";
import { Choice, ErrorText, Field } from "./ui";

const TYPES = [["hotel", "Hôtel"], ["motel", "Motel"], ["furnished", "Meublé"]] as const;

export type PropertyValues = Pick<Property, "name" | "type" | "city" | "district" | "phone">;

export function PropertyForm({ initial, submitLabel, onSubmit }: {
  initial?: PropertyValues;
  submitLabel: string;
  onSubmit: (values: PropertyValues) => Promise<void>;
}) {
  const [type, setType] = useState<PropertyType>(initial?.type ?? "hotel");
  const { pending, error, run } = useAction();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    void run(() =>
      onSubmit({ type, name: text("name"), city: text("city"), district: text("district"), phone: text("phone") }));
  };
  return (
    <form onSubmit={submit}>
      <Choice legend="Type d'établissement" name="type" options={TYPES} value={type} onChange={setType} />
      <Field label="Nom de l'établissement" name="name" required maxLength={100} defaultValue={initial?.name} />
      <div className="row">
        <Field label="Ville" name="city" required maxLength={80} defaultValue={initial?.city} />
        <Field label="Quartier (facultatif)" name="district" maxLength={80} defaultValue={initial?.district} />
      </div>
      <Field label="Téléphone de la réception" name="phone" type="tel" required defaultValue={initial?.phone} />
      <ErrorText>{error}</ErrorText>
      <button className="primary" disabled={pending}>{pending ? "Enregistrement…" : submitLabel}</button>
    </form>
  );
}
