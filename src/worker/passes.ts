import { HttpError } from "./http";

/** Le QR change toutes les 5 minutes et reste lisible 5 à 10 minutes : une capture d'écran ne sert pas longtemps. */
const STEP_MS = 5 * 60_000;

const encoder = new TextEncoder();
const PASS = /^([0-9a-f]{32})\.([0-9a-z]{1,10})\.([\w-]{43})$/;

/** Clé propre aux pass, dérivée du secret du Worker : aucun réglage de plus au déploiement. */
async function passKey(secret: string) {
  if (!secret) throw new Error("PASSWORD_PEPPER is not configured");
  const hmac = { name: "HMAC", hash: "SHA-256" };
  const root = await crypto.subtle.importKey("raw", encoder.encode(secret), hmac, false, ["sign"]);
  const derived = await crypto.subtle.sign("HMAC", root, encoder.encode("arrival-pass-v1"));
  return crypto.subtle.importKey("raw", derived, hmac, false, ["sign", "verify"]);
}

const toBase64Url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const fromBase64Url = (value: string) =>
  Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

export async function signPass(secret: string, stayId: string, now = Date.now()): Promise<string> {
  const expires = (Math.floor(now / STEP_MS) + 2) * STEP_MS;
  const payload = `${stayId.replaceAll("-", "")}.${(expires / 1000).toString(36)}`;
  return `${payload}.${toBase64Url(await crypto.subtle.sign("HMAC", await passKey(secret), encoder.encode(payload)))}`;
}

/** Rend l'identifiant du séjour, ou refuse le pass. */
export async function readPass(secret: string, pass: string, now = Date.now()): Promise<string> {
  const [, id, expires, signature] = PASS.exec(pass) ?? [];
  const valid = id && expires && signature && await crypto.subtle.verify(
    "HMAC", await passKey(secret), fromBase64Url(signature), encoder.encode(`${id}.${expires}`));
  if (!valid) throw new HttpError(404, "pass_invalid", "Ce QR n'est pas un pass valide. N'acceptez pas ce client sans vérifier.");
  if (Number.parseInt(expires, 36) * 1000 < now) {
    throw new HttpError(409, "pass_expired", "Ce QR a expiré. Demandez au client de rouvrir la page de son séjour, sans capture d'écran.");
  }
  return id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
