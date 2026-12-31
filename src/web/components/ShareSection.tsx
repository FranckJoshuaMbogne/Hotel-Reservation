import { useId } from "react";
import { Link } from "react-router";
import { useSession } from "../session";
import { CopyButton } from "./ui";

export function ShareSection() {
  const { property } = useSession();
  const id = useId();
  const pageUrl = `${location.origin}/r/${property.slug}`;
  const message = `Réservez votre chambre à ${property.name} en ligne : ${pageUrl}`;
  const snippet = `<a href="${pageUrl}" data-reservation="${property.slug}">Réserver une chambre</a>\n`
    + `<script async src="${location.origin}/widget.js"></script>`;
  return (
    <section>
      <h2>Votre page de réservation</h2>
      <p className="muted">Partagez ce lien : vos clients réservent sans commission.</p>
      <p className="link">{pageUrl}</p>
      <div className="row">
        <CopyButton value={pageUrl} label="Copier le lien" />
        <a className="button" href={pageUrl} target="_blank" rel="noreferrer">Voir la page</a>
        <a className="button" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">Partager sur WhatsApp</a>
        <Link className="button" to="/affiche">Affiche avec QR</Link>
      </div>
      <details>
        <summary>Ajouter la réservation à votre site web</summary>
        <div className="widget-help">
          <p id={id}>Copiez ce code, ou envoyez-le à la personne qui gère votre site. Il affiche un choix de dates à vos couleurs.</p>
          <pre aria-labelledby={id} tabIndex={0}>{snippet}</pre>
          <CopyButton value={snippet} label="Copier le code" />
        </div>
      </details>
    </section>
  );
}
