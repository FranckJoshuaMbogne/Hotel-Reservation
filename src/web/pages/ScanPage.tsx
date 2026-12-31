import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { Visit } from "../../shared/api";
import { api } from "../api";
import { VisitCard } from "../components/VisitSheet";
import { ErrorText } from "../components/ui";
import { useAction } from "../hooks";
import { useSession } from "../session";

/** Côté de l'image analysée : assez pour lire un QR tenu à la main, léger pour un téléphone modeste. */
const FRAME = 640;
const passIn = (text: string) => /\/passe\/([\w.-]+)$/.exec(text)?.[1];

export function ScanPage() {
  const navigate = useNavigate();
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState("");
  const [wrong, setWrong] = useState(false);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer = 0;
    const start = async () => {
      if (!navigator.mediaDevices) throw new Error("no camera");
      const [{ decodeQR }, camera] = await Promise.all([
        import("qr/decode.js"),
        navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } }),
      ]);
      stream = camera;
      const element = video.current;
      if (stopped || !element) return camera.getTracks().forEach((track) => track.stop());
      element.srcObject = camera;
      await element.play();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = FRAME;
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      const read = () => {
        if (stopped) return;
        const side = Math.min(element.videoWidth, element.videoHeight);
        if (side > 0) {
          context.drawImage(element, (element.videoWidth - side) / 2, (element.videoHeight - side) / 2, side, side, 0, 0, FRAME, FRAME);
          try {
            const pass = passIn(decodeQR(context.getImageData(0, 0, FRAME, FRAME)));
            if (pass) return void navigate(`/passe/${pass}`, { replace: true });
            setWrong(true);
          } catch {
            // Pas de QR lisible dans cette image : on essaie la suivante.
          }
        }
        timer = window.setTimeout(read, 150);
      };
      read();
    };
    start().catch((cause: unknown) => {
      if (stopped) return;
      setProblem(cause instanceof DOMException && cause.name === "NotAllowedError"
        ? "L'appareil photo est bloqué. Autorisez-le dans les réglages du navigateur, puis revenez ici."
        : "L'appareil photo ne répond pas sur cet appareil.");
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [navigate]);

  return (
    <main className="narrow">
      <h1>Scanner un pass</h1>
      {problem ? <ErrorText>{problem}</ErrorText> : (
        <>
          <video ref={video} className="camera" muted playsInline aria-label="Image de l'appareil photo" />
          <p className="lead">Placez le QR du client dans le cadre.</p>
        </>
      )}
      {wrong && <p className="error" role="alert">Ce QR n'est pas un pass de séjour.</p>}
      <p className="muted">Le client n'a plus de batterie ou de réseau ? Retrouvez son nom dans « Ce soir ».</p>
      <button type="button" onClick={() => void navigate("/")}>Voir les clients de ce soir</button>
    </main>
  );
}

/** Adresse contenue dans le QR : elle s'ouvre aussi depuis l'appareil photo du téléphone. */
export function PassPage() {
  const { property } = useSession();
  const { pass = "" } = useParams();
  const navigate = useNavigate();
  const [visit, setVisit] = useState<Visit>();
  const { error, run } = useAction();
  useEffect(() => void run(async () =>
    setVisit(await api<Visit>(`/properties/${property.id}/passes/${pass}`))), [property.id, pass]);
  return (
    <main className="narrow">
      <h1>{visit ? `Chambre ${visit.roomName}` : error ? "Pass refusé" : "Lecture du pass…"}</h1>
      {visit && <VisitCard initial={visit} onClose={() => void navigate("/")} />}
      <ErrorText>{error}</ErrorText>
      {error && <button type="button" className="primary" onClick={() => void navigate("/scanner")}>Scanner à nouveau</button>}
    </main>
  );
}
