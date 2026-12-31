import { useCallback, useEffect, useRef, useState } from "react";
import type { Calendar } from "../shared/api";
import { api, ApiError } from "./api";

export const messageOf = (error: unknown) =>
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

/** Lit une adresse de l'API, puis la relit à intervalle régulier et au retour sur l'application. */
export function useLive<T>(path: string, intervalMs = 60_000) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const request = ++latest.current;
    try {
      const value = await api<T>(path);
      if (request !== latest.current) return;
      setData(value);
      setError("");
    } catch (cause) {
      if (request !== latest.current) return;
      setError(messageOf(cause));
      if (cause instanceof ApiError && cause.code === "unauthenticated") location.assign("/connexion");
    }
  }, [path]);

  useEffect(() => {
    void reload();
    const refresh = () => document.visibilityState === "visible" && void reload();
    const timer = setInterval(refresh, intervalMs);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      latest.current++;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [reload, intervalMs]);

  return { data, error, reload };
}

export function useCalendar(propertyId: string, from: string | undefined, days: number) {
  const query = new URLSearchParams({ days: String(days), ...(from && { from }) });
  return useLive<Calendar>(`/properties/${propertyId}/calendar?${query}`);
}

/** Deux notes brèves. Le navigateur peut les refuser tant que l'utilisateur n'a rien touché. */
function chime() {
  try {
    const audio = new AudioContext();
    [660, 880].forEach((frequency, i) => {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      tone.frequency.value = frequency;
      volume.gain.value = 0.15;
      tone.connect(volume).connect(audio.destination);
      tone.start(audio.currentTime + i * 0.18);
      tone.stop(audio.currentTime + i * 0.18 + 0.15);
    });
    setTimeout(() => void audio.close(), 1000);
  } catch {
    // Sans son, le compteur dans le titre et les onglets reste visible.
  }
}

/** Compteur dans le titre, puis son et vibration quand il augmente. undefined : pas encore chargé. */
export function useAttention(name: string, count: number | undefined) {
  const previous = useRef<number>(undefined);
  useEffect(() => {
    if (count === undefined) return;
    document.title = count > 0 ? `(${count}) ${name}` : name;
    if (previous.current !== undefined && count > previous.current) {
      chime();
      navigator.vibrate?.([120, 80, 120]);
    }
    previous.current = count;
  }, [name, count]);
}
