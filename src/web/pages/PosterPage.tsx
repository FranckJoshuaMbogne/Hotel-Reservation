import { Link } from "react-router";
import { Logo } from "../components/Brand";
import { QrCode } from "../components/QrCode";
import { useSession } from "../session";

/** Affiche à imprimer : le client la scanne à l'entrée, au bar ou sur un flyer. */
export default function PosterPage() {
  const { property } = useSession();
  const url = `${location.origin}/r/${property.slug}`;
  return (
    <main className="narrow">
      <article className="poster">
        <Logo branding={property} />
        <h1>{property.name}</h1>
        <p>Scannez pour voir les chambres libres et réserver</p>
        <QrCode value={url} label="QR de la page de réservation" />
        <small>{url.replace(/^https?:\/\//, "")}</small>
      </article>
      <button type="button" className="primary" onClick={() => window.print()}>Imprimer ou enregistrer en PDF</button>
      <Link className="button" to="/reglages">Retour aux réglages</Link>
    </main>
  );
}
