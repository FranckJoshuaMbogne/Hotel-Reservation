import type { ApiErrorBody } from "../shared/api";

export class ApiError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ApiError("network", "Connexion impossible. Vérifiez votre réseau, puis réessayez.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    const error = (data as ApiErrorBody | null)?.error;
    throw new ApiError(error?.code ?? "unknown", error?.message ?? "Le service ne répond pas. Réessayez dans un instant.");
  }
  return data as T;
}
