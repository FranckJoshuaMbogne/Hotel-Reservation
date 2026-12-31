import { useState } from "react";
import { api } from "../api";
import { PropertyForm } from "../components/PropertyForm";
import { PaymentSettingsForm } from "../components/PaymentSettingsForm";
import { ScheduleForm } from "../components/ScheduleForm";
import { StayInfoForm } from "../components/StayInfoForm";
import { CopyButton, ErrorText, Sheet } from "../components/ui";
import { useAction } from "../hooks";
import { useSession } from "../session";

export function SettingsPage({ onSignedOut }: { onSignedOut: () => void }) {
  const { me, property, canManage, reload, selectProperty } = useSession();
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState(false);
  const { pending, error, run } = useAction();
  const trialEnd = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(me.trialEndsAt);
  const pageUrl = `${location.origin}/r/${property.slug}`;
  return (
    <main>
      <h1>Réglages</h1>
      <p className="lead">Période gratuite jusqu'au {trialEnd}.</p>
      <section>
        <h2>Votre page de réservation</h2>
        <p className="muted">Partagez ce lien sur WhatsApp ou Facebook : vos clients réservent sans commission.</p>
        <p className="link">{pageUrl}</p>
        <div className="row">
          <CopyButton value={pageUrl} label="Copier le lien" />
          <a className="button" href={pageUrl} target="_blank" rel="noreferrer">Voir la page</a>
        </div>
      </section>
      {canManage && <PaymentSettingsForm key={`pay-${property.id}`} />}
      {canManage && <ScheduleForm key={`time-${property.id}`} />}
      {canManage && <StayInfoForm key={`info-${property.id}`} />}
      {canManage && (
        <section>
          <h2>{property.name}</h2>
          <PropertyForm key={property.id} initial={property} submitLabel="Enregistrer" onSubmit={async (values) => {
            setSaved(false);
            await api(`/properties/${property.id}/details`, "PATCH", values);
            await reload();
            setSaved(true);
          }} />
          <p role="status" className="muted">{saved && "Modifications enregistrées."}</p>
        </section>
      )}
      {me.role === "owner" && (
        <button type="button" onClick={() => setAdding(true)}>Ajouter un autre établissement</button>
      )}
      <section>
        <h2>Compte</h2>
        <p>{me.user.name}<br /><span className="muted">{me.user.email}</span></p>
        <ErrorText>{error}</ErrorText>
        <button type="button" disabled={pending} onClick={() => void run(async () => {
          await api("/auth/logout", "POST");
          onSignedOut();
        })}>Se déconnecter</button>
      </section>
      {adding && (
        <Sheet title="Nouvel établissement" onClose={() => setAdding(false)}>
          <PropertyForm submitLabel="Créer l'établissement" onSubmit={async (values) => {
            const { id } = await api<{ id: string }>("/properties", "POST", values);
            await reload();
            selectProperty(id);
            setAdding(false);
          }} />
        </Sheet>
      )}
    </main>
  );
}
