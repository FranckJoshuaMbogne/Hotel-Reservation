import { useCallback, useEffect, useRef, useState } from "react";
import type { Calendar } from "../shared/api";
import { api, ApiError } from "./api";

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Un problème est survenu. Réessayez dans un instant.";

/** Exécute une action en gérant l'attente, l'erreur et le double appui. */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const run = async (action: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      running.current = false;
      setPending(false);
    }
  };
  return { pending, error, run };
}

/** Calendrier d'un établissement, rafraîchi au retour sur l'application et chaque minute. */
export function useCalendar(propertyId: string, from: string | undefined, days: number) {
  const [data, setData] = useState<Calendar>();
  const [error, setError] = useState("");
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const request = ++latest.current;
    const query = new URLSearchParams({ days: String(days), ...(from && { from }) });
    try {
      const calendar = await api<Calendar>(`/properties/${propertyId}/calendar?${query}`);
      if (request !== latest.current) return;
      setData(calendar);
      setError("");
    } catch (cause) {
      if (request !== latest.current) return;
      setError(messageOf(cause));
      if (cause instanceof ApiError && cause.code === "unauthenticated") location.assign("/connexion");
    }
  }, [propertyId, from, days]);

  useEffect(() => {
    void reload();
    const refresh = () => document.visibilityState === "visible" && void reload();
    const timer = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      latest.current++;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [reload]);

  return { data, error, reload };
}
