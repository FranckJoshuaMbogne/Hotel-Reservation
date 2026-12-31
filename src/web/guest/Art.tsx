import type { CSSProperties } from "react";
import type { Room } from "../../shared/api";

const COLUMNS = [92, 126, 160, 194, 228];
const FLOORS = [62, 90, 118];

/**
 * Façade aux couleurs de l'établissement, dont les fenêtres s'allument à l'ouverture de la page.
 * mine : une seule fenêtre reste allumée, celle du client dont la réservation est confirmée.
 */
export function Facade({ mine = false }: { mine?: boolean }) {
  return (
    <svg className={mine ? "facade mine" : "facade"} viewBox="40 0 260 150" aria-hidden="true">
      <circle className="moon" cx="272" cy="26" r="11" />
      <g className="stars"><circle cx="62" cy="30" r="1.4" /><circle cx="92" cy="12" r="1" /><circle cx="236" cy="12" r="1.2" /><circle cx="284" cy="62" r="1" /><circle cx="54" cy="66" r="1" /></g>
      <path className="walls" d="M80 50h180v100H80z" />
      <path className="roof" d="M170 8 272 46v8L170 18 68 54v-8z" />
      {FLOORS.flatMap((y, floor) => COLUMNS.map((x, column) => {
        const isDoor = floor === 2 && column === 2;
        if (isDoor) return <path key="door" className="door" d={`M${x - 1} ${y - 2}h22v34h-22z`} />;
        const order = (floor * 7 + column * 4) % 15;
        const isMine = floor === 1 && column === 3;
        return (
          <rect key={`${x}-${y}`} className={isMine ? "window my-window" : order % 4 === 1 ? "window dark" : "window"} x={x} y={y}
            width="20" height="17" rx="1.5" style={{ "--order": order } as CSSProperties} />
        );
      }))}
    </svg>
  );
}

/** Dessin de la chambre, tant que l'établissement n'a pas de photo. Ventilateur ou climatiseur selon la catégorie. */
export function RoomArt({ room }: { room: Pick<Room, "category"> }) {
  const { fan, air } = comfort(room.category);
  return (
    <svg className="room-art" viewBox="0 0 320 132" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <path className="wall" d="M0 0h320v132H0z" />
      <path className="floor" d="M0 110h320v22H0z" />
      <path className="pane" d="M34 24h58v50H34z" />
      <path className="frame" d="M34 24h58v50H34zM63 24v50M34 49h58" />
      <path className="wood" d="M124 54h10v62h-10z" />
      <path className="sheet-white" d="M134 82h136v22H134z" />
      <path className="cover" d="M178 78h84a10 10 0 0 1 10 10v18h-94z" />
      <rect className="pillow" x="138" y="70" width="34" height="15" rx="6" />
      <path className="wood" d="M134 104h140v6H134zM138 110h6v8h-6zM264 110h6v8h-6z" />
      <path className="glow" d="M285 58h22l9 40h-40z" />
      <path className="lamp" d="M288 44h16l6 16h-28z" /><path className="wood" d="M294 60h4v50h-4z" />
      {fan && (
        <g className="fan" transform="translate(204 22)"><path className="wood" d="M-1.5-22h3v20h-3z" />
          <g className="blades"><ellipse cx="-19" rx="18" ry="4" /><ellipse cx="19" rx="18" ry="4" /></g><circle r="5" className="wood" /></g>
      )}
      {air && (
        <g className="air" transform="translate(172 14)"><rect width="64" height="20" rx="5" /><path d="M8 14h48" />
          <path className="breeze" d="M14 28q5 5 0 10M32 28q5 5 0 10M50 28q5 5 0 10" /></g>
      )}
    </svg>
  );
}

/** Équipements reconnus dans la catégorie saisie par l'établissement ; rien n'est supposé au-delà. */
export const comfort = (category: string) => ({
  fan: /ventil/i.test(category),
  air: /clim/i.test(category),
});
