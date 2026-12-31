import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { Me, Property, Role } from "../shared/api";
import { credentialsSchema, signupSchema } from "../shared/schemas";
import { hashPassword, randomToken, sha256, verifyPassword } from "./crypto";
import type { AppEnv, SessionUser } from "./env";
import { HttpError, isUniqueViolation, readBody } from "./http";

const COOKIE = "session";
const SESSION_MS = 30 * 86_400_000;
const TRIAL_MONTHS = 6;

/** Colonnes exposées d'un établissement (alias p). */
export const PROPERTY_COLUMNS = "p.id, p.slug, p.name, p.type, p.city, p.district, p.phone, p.currency, p.timezone, " +
  "p.brand_color AS brandColor, p.accent_color AS accentColor, p.logo_path AS logoPath";

function trialEnd(now: number): number {
  const end = new Date(now);
  const day = end.getUTCDate();
  end.setUTCMonth(end.getUTCMonth() + TRIAL_MONTHS);
  // 31 août + 6 mois déborderait sur mars : on revient au dernier jour du mois visé.
  if (end.getUTCDate() !== day) end.setUTCDate(0);
  return end.getTime();
}

async function startSession(c: Context<AppEnv>, userId: string) {
  const token = randomToken();
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?").bind(userId, now),
    c.env.DB
      .prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .bind(await sha256(token), userId, now, now + SESSION_MS),
  ]);
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_MS / 1000,
  });
}

export async function limit(c: Context<AppEnv>, action: string, subject: string) {
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  const { success } = await c.env.AUTH_LIMITER.limit({ key: `${action}:${ip}:${subject}` });
  if (!success) throw new HttpError(429, "rate_limited", "Trop de tentatives. Réessayez dans une minute.");
}

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const token = getCookie(c, COOKIE);
  const user = token
    ? await c.env.DB
        .prepare(
          `SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = ? AND s.expires_at > ?`,
        )
        .bind(await sha256(token), Date.now())
        .first<SessionUser>()
    : null;
  if (!user) throw new HttpError(401, "unauthenticated", "Connectez-vous pour continuer.");
  c.set("user", user);
  await next();
});

export const auth = new Hono<AppEnv>()
  .post("/signup", async (c) => {
    const input = await readBody(c, signupSchema);
    await limit(c, "signup", "");
    const db = c.env.DB;
    const now = Date.now();
    const userId = crypto.randomUUID();
    const orgId = crypto.randomUUID();
    const passwordHash = await hashPassword(input.password, c.env.PASSWORD_PEPPER);
    try {
      await db.batch([
        db
          .prepare("INSERT INTO users (id, email, name, phone, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(userId, input.email, input.name, input.phone, passwordHash, now),
        db
          .prepare("INSERT INTO organizations (id, name, trial_ends_at, created_at) VALUES (?, ?, ?, ?)")
          .bind(orgId, input.name, trialEnd(now), now),
        db.prepare("INSERT INTO memberships (organization_id, user_id, role) VALUES (?, ?, 'owner')").bind(orgId, userId),
      ]);
    } catch (error) {
      if (isUniqueViolation(error, "users.email")) {
        throw new HttpError(409, "email_taken", "Un compte existe déjà avec cette adresse. Connectez-vous.");
      }
      throw error;
    }
    await startSession(c, userId);
    return c.json({ ok: true }, 201);
  })
  .post("/login", async (c) => {
    const input = await readBody(c, credentialsSchema);
    await limit(c, "login", input.email);
    const user = await c.env.DB
      .prepare("SELECT id, password_hash AS hash FROM users WHERE email = ?")
      .bind(input.email)
      .first<{ id: string; hash: string }>();
    // Même travail quand le compte n'existe pas, pour ne pas le révéler par le temps de réponse.
    const valid = user
      ? await verifyPassword(input.password, c.env.PASSWORD_PEPPER, user.hash)
      : (await hashPassword(input.password, c.env.PASSWORD_PEPPER), false);
    if (!user || !valid) {
      throw new HttpError(401, "bad_credentials", "E-mail ou mot de passe incorrect.");
    }
    await startSession(c, user.id);
    return c.json({ ok: true });
  })
  .post("/logout", async (c) => {
    const token = getCookie(c, COOKIE);
    if (token) {
      await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    }
    deleteCookie(c, COOKIE, { path: "/" });
    return c.json({ ok: true });
  })
  .get("/me", requireUser, async (c) => {
    const user = c.get("user");
    const org = await c.env.DB
      .prepare(
        `SELECT o.id, o.trial_ends_at AS trialEndsAt, m.role FROM memberships m
         JOIN organizations o ON o.id = m.organization_id WHERE m.user_id = ? ORDER BY o.created_at LIMIT 1`,
      )
      .bind(user.id)
      .first<{ id: string; trialEndsAt: number; role: Role }>();
    if (!org) throw new HttpError(403, "no_organization", "Ce compte n'est rattaché à aucune organisation.");
    const { results } = await c.env.DB
      .prepare(`SELECT ${PROPERTY_COLUMNS} FROM properties p WHERE p.organization_id = ? ORDER BY p.created_at`)
      .bind(org.id)
      .all<Property>();
    return c.json<Me>({ user, role: org.role, trialEndsAt: org.trialEndsAt, properties: results });
  });
