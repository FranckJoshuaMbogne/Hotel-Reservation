import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Link, NavLink, Route, Routes } from "react-router";
import type { Desk, Me, PaymentsToHandle } from "../shared/api";
import { api, ApiError } from "./api";
import { Logo, useBranding } from "./components/Brand";
import { PropertyForm } from "./components/PropertyForm";
import { ErrorText } from "./components/ui";
import { useAttention, useLive } from "./hooks";
import { AuthPage } from "./pages/AuthPage";
import { CalendarPage } from "./pages/CalendarPage";
import { HomePage } from "./pages/HomePage";
import { PaymentsPage } from "./pages/PaymentsPage";
import { RoomsPage } from "./pages/RoomsPage";
import { PassPage, ScanPage } from "./pages/ScanPage";
import { SettingsPage } from "./pages/SettingsPage";
import { TodayPage } from "./pages/TodayPage";
import { type Session, SessionContext } from "./session";

const PosterPage = lazy(() => import("./pages/PosterPage"));

const SELECTED = "selected-property";

export default function App() {
  /** undefined : en cours ; null : déconnecté. */
  const [me, setMe] = useState<Me | null>();
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(() => localStorage.getItem(SELECTED));

  const reload = useCallback(async () => {
    try {
      setMe(await api<Me>("/auth/me"));
      setError("");
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "unauthenticated") setMe(null);
      else setError(cause instanceof ApiError ? cause.message : "Un problème est survenu.");
    }
  }, []);
  useEffect(() => void reload(), [reload]);

  const selectProperty = (id: string) => {
    localStorage.setItem(SELECTED, id);
    setSelected(id);
  };

  if (me === undefined) {
    return (
      <main className="narrow">
        <ErrorText>{error}</ErrorText>
        {error ? <button type="button" onClick={() => void reload()}>Réessayer</button> : <p className="muted">Chargement…</p>}
      </main>
    );
  }

  if (me === null) {
    return (
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/connexion" element={<AuthPage key="login" mode="login" onSignedIn={reload} />} />
          <Route path="/inscription" element={<AuthPage key="signup" mode="signup" onSignedIn={reload} />} />
          <Route path="/passe/:pass" element={<AuthPage key="pass" mode="login" forPass onSignedIn={reload} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    );
  }

  const property = me.properties.find((p) => p.id === selected) ?? me.properties[0];
  if (!property) {
    return (
      <main className="narrow">
        <h1>Votre établissement</h1>
        <p className="lead">Encore une étape avant d'ajouter vos chambres.</p>
        <PropertyForm submitLabel="Continuer" onSubmit={async (values) => {
          await api("/properties", "POST", values);
          await reload();
        }} />
      </main>
    );
  }

  return (
    <SignedIn key={property.id} me={me} property={property} selectProperty={selectProperty} reload={reload}
      onSignedOut={() => setMe(null)} />
  );
}

function SignedIn({ onSignedOut, ...session }: Pick<Session, "me" | "property" | "selectProperty" | "reload"> & {
  onSignedOut: () => void;
}) {
  const { me, property, selectProperty } = session;
  const payments = useLive<PaymentsToHandle>(`/properties/${property.id}/payments`, 20_000);
  const desk = useLive<Desk>(`/properties/${property.id}/desk`, 20_000);
  useBranding(property);
  const waiting = (payments.data?.toReview.length ?? 0) + (payments.data?.toRefund.length ?? 0);
  const alerts = desk.data?.alerts.length ?? 0;
  useAttention(property.name, payments.data && desk.data && waiting + alerts);
  return (
    <SessionContext value={{ ...session, payments, desk, canManage: me.role !== "receptionist" }}>
      <BrowserRouter>
        <header className="top">
          <Logo branding={property} />
          {me.properties.length > 1 ? (
            <select aria-label="Établissement" value={property.id} onChange={(e) => selectProperty(e.target.value)}>
              {me.properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          ) : <strong>{property.name}</strong>}
          <Link className="button scan" to="/scanner">Scanner</Link>
        </header>
        <nav className="tabs" aria-label="Navigation principale">
          <NavLink to="/" end>
            <span>Ce soir{alerts > 0 && <b aria-label={`${alerts} à régler`}>{alerts}</b>}</span>
          </NavLink>
          <NavLink to="/calendrier">Calendrier</NavLink>
          <NavLink to="/paiements">
            <span>Paiements{waiting > 0 && <b aria-label={`${waiting} à traiter`}>{waiting}</b>}</span>
          </NavLink>
          <NavLink to="/chambres">Chambres</NavLink>
          <NavLink to="/reglages">Réglages</NavLink>
        </nav>
        <Routes>
          <Route path="/" element={<TodayPage />} />
          <Route path="/scanner" element={<ScanPage />} />
          <Route path="/passe/:pass" element={<PassPage />} />
          <Route path="/calendrier" element={<CalendarPage />} />
          <Route path="/paiements" element={<PaymentsPage />} />
          <Route path="/chambres" element={<RoomsPage />} />
          <Route path="/affiche" element={<Suspense><PosterPage /></Suspense>} />
          <Route path="/reglages" element={<SettingsPage onSignedOut={onSignedOut} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </SessionContext>
  );
}
