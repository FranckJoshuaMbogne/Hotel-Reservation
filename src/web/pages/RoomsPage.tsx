import { type FormEvent, useState } from "react";
import { MAX_ROOMS_PER_REQUEST, type Room } from "../../shared/api";
import { api } from "../api";
import { ErrorText, Field, Sheet } from "../components/ui";
import { money, plural } from "../format";
import { useAction, useCalendar } from "../hooks";
import { useSession } from "../session";

/** « 101 » x 3 donne 101, 102, 103 ; « Studio » x 3 donne Studio 1, Studio 2, Studio 3. */
export function roomNames(first: string, count: number): string[] {
  const name = first.trim();
  if (count <= 1) return [name];
  const match = /^(.*?)(\d+)$/.exec(name);
  if (!match) return Array.from({ length: count }, (_, i) => `${name} ${i + 1}`);
  const [, prefix = "", digits = "1"] = match;
  return Array.from({ length: count }, (_, i) => prefix + String(Number(digits) + i).padStart(digits.length, "0"));
}

export function RoomsPage() {
  const { property, canManage } = useSession();
  const { data, error, reload } = useCalendar(property.id, undefined, 1);
  const [editing, setEditing] = useState<Room | "new">();
  if (!data) return <main><ErrorText>{error}</ErrorText>{!error && <p className="muted">Chargement…</p>}</main>;
  return (
    <main>
      <h1>{data.rooms.length ? plural(data.rooms.length, "chambre") : "Vos chambres"}</h1>
      <ErrorText>{error}</ErrorText>
      {canManage && <button type="button" className="primary" onClick={() => setEditing("new")}>Ajouter des chambres</button>}
      <ul className="rooms">
        {data.rooms.map((room) => (
          <li key={room.id}>
            <div>
              <strong>{room.name}</strong>
              <span>{[room.category, plural(room.capacity, "personne"), money(room.pricePerNight, property.currency),
                room.napPrice > 0 && `sieste ${money(room.napPrice, property.currency)}`]
                .filter(Boolean).join(", ")}</span>
            </div>
            {canManage && <button type="button" aria-label={`Modifier la chambre ${room.name}`}
              onClick={() => setEditing(room)}>Modifier</button>}
          </li>
        ))}
      </ul>
      {editing && <RoomSheet room={editing === "new" ? undefined : editing} onClose={() => setEditing(undefined)} onSaved={reload} />}
    </main>
  );
}

function RoomSheet({ room, onClose, onSaved }: { room?: Room; onClose: () => void; onSaved: () => Promise<void> }) {
  const { property } = useSession();
  const [name, setName] = useState(room?.name ?? "");
  const [count, setCount] = useState(1);
  const [confirming, setConfirming] = useState(false);
  const { pending, error, run } = useAction();
  const base = `/properties/${property.id}/rooms`;
  const names = roomNames(name, count);

  const save = (action: () => Promise<unknown>) => void run(async () => {
    await action();
    await onSaved();
    onClose();
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fields = {
      category: String(form.get("category")),
      capacity: Number(form.get("capacity")),
      pricePerNight: Number(form.get("price")),
      depositAmount: Number(form.get("deposit")),
      napPrice: Number(form.get("nap")),
    };
    save(() => room ? api(`${base}/${room.id}`, "PATCH", { name, ...fields }) : api(base, "POST", { names, ...fields }));
  };

  return (
    <Sheet title={room ? `Chambre ${room.name}` : "Ajouter des chambres"} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="row">
          <Field label={room || count === 1 ? "Nom ou numéro" : "Premier nom ou numéro"} required maxLength={40}
            placeholder="101" value={name} onChange={(e) => setName(e.target.value)} />
          {!room && <Field label="Combien ?" type="number" inputMode="numeric" min={1} max={MAX_ROOMS_PER_REQUEST} required
            value={count || ""} onChange={(e) => setCount(Math.min(MAX_ROOMS_PER_REQUEST, Number(e.target.value)))} />}
        </div>
        {!room && count > 1 && name.trim() && (
          <p className="muted">Seront créées : {names.length > 4 ? `${names.slice(0, 3).join(", ")}… ${names.at(-1)}` : names.join(", ")}</p>
        )}
        <Field label="Catégorie (facultatif)" name="category" maxLength={60} placeholder="Climatisée, studio, suite…"
          defaultValue={room?.category} />
        <div className="row">
          <Field label="Prix par nuit (FCFA)" name="price" type="number" inputMode="numeric" min={0} step={1} required
            defaultValue={room?.pricePerNight} />
          <Field label="Personnes" name="capacity" type="number" inputMode="numeric" min={1} max={30} required
            defaultValue={room?.capacity ?? 2} />
        </div>
        <div className="row">
          <Field label="Sieste (FCFA)" name="nap" type="number" inputMode="numeric" min={0} step={1} required
            defaultValue={room?.napPrice ?? 0} />
          <Field label="Caution (FCFA)" name="deposit" type="number" inputMode="numeric" min={0} step={1} required
            defaultValue={room?.depositAmount ?? 0} />
        </div>
        <p className="muted">Laissez 0 si vous ne proposez pas de sieste ou ne demandez pas de caution.</p>
        <ErrorText>{error}</ErrorText>
        <button className="primary" disabled={pending}>
          {pending ? "Enregistrement…" : room ? "Enregistrer" : count > 1 ? `Ajouter ${count} chambres` : "Ajouter la chambre"}
        </button>
        {room && (confirming ? (
          <div className="confirm">
            <p>La chambre disparaîtra du calendrier. Son historique est conservé.</p>
            <div className="row">
              <button type="button" onClick={() => setConfirming(false)}>Garder</button>
              <button type="button" className="danger" disabled={pending}
                onClick={() => save(() => api(`${base}/${room.id}`, "DELETE"))}>Retirer la chambre</button>
            </div>
          </div>
        ) : (
          <button type="button" className="quiet danger-text" onClick={() => setConfirming(true)}>Retirer cette chambre</button>
        ))}
      </form>
    </Sheet>
  );
}
