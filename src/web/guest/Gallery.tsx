import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef, useState } from "react";
import type { Room } from "../../shared/api";
import { RoomArt } from "./Art";

/** Chambres d'un même type, réunies par photo : chaque vue montre une photo et les chambres qu'elle représente. */
export function viewsOf<T extends Room>(rooms: T[]): T[][] {
  const views = new Map<string | null, T[]>();
  for (const room of rooms) views.set(room.photoPath, [...(views.get(room.photoPath) ?? []), room]);
  return [...views.values()];
}

/** Les photos se font glisser au doigt. La vue affichée est celle que le client réserve. */
export function Gallery({ views, title, onView }: { views: Room[][]; title: string; onView: (index: number) => void }) {
  const strip = useRef<HTMLUListElement>(null);
  const [index, setIndex] = useState(0);
  const many = views.length > 1;
  const show = (next: number) => {
    const el = strip.current!;
    el.scrollTo({ left: next * el.clientWidth, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const onScroll = () => {
    const el = strip.current!;
    const next = Math.min(views.length - 1, Math.max(0, Math.round(el.scrollLeft / el.clientWidth)));
    if (next === index) return;
    setIndex(next);
    onView(next);
  };
  return (
    <div className="gallery">
      <ul ref={strip} onScroll={onScroll}>
        {views.map(([room], i) => (
          <li key={room!.id} aria-hidden={i !== index}>
            {room!.photoPath
              ? <img className="photo" src={room!.photoPath} alt={many ? `Photo : chambre ${room!.name}` : `Photo : ${title}`}
                  width={496} height={372} loading={i ? "lazy" : undefined} />
              : <RoomArt room={room!} />}
          </li>
        ))}
      </ul>
      {many && (
        <>
          <button type="button" className="prev" aria-label="Photo précédente" disabled={index === 0} onClick={() => show(index - 1)}><ChevronLeft aria-hidden="true" /></button>
          <button type="button" className="next" aria-label="Photo suivante" disabled={index === views.length - 1} onClick={() => show(index + 1)}><ChevronRight aria-hidden="true" /></button>
          <p aria-live="polite">{views[index]!.length === 1 ? `Chambre ${views[index]![0]!.name}` : title}<span>{index + 1} / {views.length}</span></p>
        </>
      )}
    </div>
  );
}
