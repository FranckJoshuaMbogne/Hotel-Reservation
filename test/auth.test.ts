import { expect, test } from "vitest";
import type { Me } from "../src/shared/api";
import { account, Client, env, setup } from "./helpers";

test("inscription, session, déconnexion puis reconnexion", async () => {
  const client = new Client();
  const input = account();
  const signup = await client.call("POST", "/auth/signup", input);
  expect(signup.status).toBe(201);
  expect(signup.setCookie).toMatch(/HttpOnly.*Secure.*SameSite=Lax/);

  const me = await client.call<Me>("GET", "/auth/me");
  expect(me.body).toMatchObject({ role: "owner", properties: [] });
  const months = (me.body.trialEndsAt - Date.now()) / 86_400_000;
  expect(months).toBeGreaterThan(180);
  expect(months).toBeLessThan(185);

  const oldCookie = client.cookie;
  await client.call("POST", "/auth/logout");
  client.cookie = oldCookie;
  expect((await client.call("GET", "/auth/me")).status).toBe(401);

  expect((await client.call("POST", "/auth/login", { ...input, password: "mauvais" })).status).toBe(401);
  expect((await client.call("POST", "/auth/login", { ...input, email: input.email.toUpperCase() })).status).toBe(200);
  expect((await client.call("GET", "/auth/me")).status).toBe(200);
});

test("le mot de passe n'est jamais stocké en clair et l'e-mail est unique", async () => {
  const input = account();
  await new Client().call("POST", "/auth/signup", input);
  const hash = await env.DB.prepare("SELECT password_hash h FROM users WHERE email = ?").bind(input.email).first("h");
  expect(hash).toMatch(/^pbkdf2-sha256\$100000\$/);
  expect((await new Client().call("POST", "/auth/signup", input)).status).toBe(409);
});

test("les tentatives de connexion répétées sont freinées", async () => {
  const client = new Client();
  const statuses = [];
  for (let i = 0; i < 12; i++) {
    statuses.push((await client.call("POST", "/auth/login", { email: "x@example.com", password: "x" })).status);
  }
  expect(statuses[0]).toBe(401);
  expect(statuses.at(-1)).toBe(429);
});

test("une écriture venant d'un autre site est refusée", async () => {
  const { client, base, stay } = await setup();
  expect((await client.call("POST", `${base}/stays`, stay(), "https://evil.test")).status).toBe(403);
});

test("un compte ne voit ni ne modifie l'établissement d'un autre", async () => {
  const a = await setup();
  const b = await setup();
  expect((await b.client.call("GET", `${a.base}/calendar`)).status).toBe(404);
  expect((await b.client.call("POST", `${a.base}/stays`, a.stay())).status).toBe(404);
  // Chambre d'autrui glissée dans sa propre URL
  expect((await b.client.call("POST", `${b.base}/stays`, a.stay())).status).toBe(404);
  expect((await b.client.call("DELETE", `${b.base}/rooms/${a.rooms[0]!.id}`)).status).toBe(404);
});

test("la réception gère les séjours mais pas les tarifs", async () => {
  const { client, base, rooms, stay, me } = await setup();
  await env.DB.prepare("UPDATE memberships SET role = 'receptionist' WHERE user_id = ?").bind(me.user.id).run();
  expect((await client.call("POST", `${base}/stays`, stay())).status).toBe(201);
  const patch = { name: "101", category: "", capacity: 2, pricePerNight: 1, depositAmount: 0 };
  expect((await client.call("PATCH", `${base}/rooms/${rooms[0]!.id}`, patch)).status).toBe(403);
  expect((await client.call("PATCH", `${base}/details`, {})).status).toBe(403);
});
