import { useState } from "react";
import { Link } from "react-router";
import { ROOM_STATUS_NAMES, type RoomStatus } from "../../shared/api";
import { plural } from "../format";

const NEXT: Record<RoomStatus, RoomStatus> = { ready: "occupied", occupied: "dirty", dirty: "ready" };
const EXAMPLE: [string, RoomStatus][] = [
  ["101", "occupied"], ["102", "ready"], ["103", "dirty"], ["201", "ready"], ["202", "ready"], ["203", "occupied"],
];

export function HomePage() {
  return (
    <div className="home">
      <header>
        <strong><img src="/icon.svg" alt="" width={32} height={32} />Hotel Reservation</strong>
        <Link to="/connexion">Se connecter</Link>
      </header>
      <section className="hero">
        <div>
          <h1>Chaque chambre vendue une seule fois</h1>
          <p>Pour les hôtels, motels et meublés : le calendrier, les réservations en ligne et la réception, depuis votre
            téléphone.</p>
          <Link className="button cta" to="/inscription">Créer mon compte</Link>
          <p className="terms">Gratuit pendant 6 mois, sans commission sur vos réservations.</p>
        </div>
        <Rack />
      </section>
      <main>
        <section>
          <h2>Du lien au pass, sans appel</h2>
          <ol className="steps">
            <li><h3>Vous partagez votre lien</h3><p>Sur WhatsApp ou Facebook. La page porte votre nom, et votre logo si vous en avez un.</p></li>
            <li><h3>Le client choisit sa nuit ou sa sieste</h3><p>La chambre est gardée pour lui pendant 15 minutes.</p></li>
            <li><h3>Il paie par Mobile Money ou Orange Money</h3><p>Le code marchand de votre établissement s'affiche avec le montant. L'argent arrive
              directement chez vous.</p></li>
            <li><h3>Vous confirmez, il reçoit son pass QR</h3><p>À l'arrivée, un scan affiche son nom, le reste à payer et la caution.</p></li>
          </ol>
        </section>
        <section>
          <h2>À la réception</h2>
          <dl>
            <dt>Client de passage</dt><dd>Notez-le en deux appuis : la chambre disparaît aussitôt de la vente en ligne.</dd>
            <dt>Paiement déclaré</dt><dd>La référence s'affiche avec le nom et le montant attendu. Vous validez ou refusez.</dd>
            <dt>Départ</dt><dd>La chambre passe « à nettoyer », puis « prête » quand le ménage est fait.</dd>
          </dl>
        </section>
        <section className="last">
          <h2>Essayez avec vos propres chambres</h2>
          <p>Il suffit de votre nom, d'un téléphone, d'une adresse e-mail et de vos numéros de chambre.</p>
          <Link className="button primary" to="/inscription">Créer mon compte</Link>
        </section>
        <p className="muted">Vous cherchez une chambre ? Ouvrez le lien envoyé par l'établissement.</p>
      </main>
    </div>
  );
}

/** Tableau des clés d'exemple : le visiteur touche une chambre et voit le compte changer. */
function Rack() {
  const [rooms, setRooms] = useState(EXAMPLE);
  const free = rooms.filter(([, status]) => status === "ready").length;
  return (
    <div className="rack">
      <p role="status">{free === 0 ? "Complet ce soir" : `${plural(free, "chambre prête", "chambres prêtes")} ce soir`}</p>
      <div>
        {rooms.map(([name, status]) => (
          <button key={name} type="button" className={status} aria-label={`Chambre ${name}, ${ROOM_STATUS_NAMES[status]}`}
            onClick={() => setRooms(rooms.map((room) => (room[0] === name ? [name, NEXT[status]] : room)))}>
            <b>{name}</b><span>{ROOM_STATUS_NAMES[status]}</span>
          </button>
        ))}
      </div>
      <small>Exemple. Touchez une chambre pour changer son état.</small>
    </div>
  );
}
