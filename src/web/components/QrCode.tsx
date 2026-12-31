import { encodeQR } from "qr";

/** Dessiné en SVG : net sur tous les écrans, et marge blanche nécessaire à la lecture. */
export function QrCode({ value, label }: { value: string; label: string }) {
  const rows = encodeQR(value, "raw", { ecc: "medium", border: 4 });
  const path = rows.map((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")).join("")).join("");
  return (
    <svg className="qr" role="img" aria-label={label} viewBox={`0 0 ${rows.length} ${rows.length}`} shapeRendering="crispEdges">
      <path d={path} />
    </svg>
  );
}
