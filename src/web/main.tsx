import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

// Les clients ne téléchargent pas l'espace de gestion, et inversement : utile sur une connexion lente.
const isGuest = /^\/(r|sejour)\//.test(location.pathname);
const Root = isGuest ? lazy(() => import("./guest/GuestApp")) : lazy(() => import("./App"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Suspense fallback={<main className="narrow"><p className="muted">Chargement…</p></main>}><Root /></Suspense>
  </StrictMode>,
);
