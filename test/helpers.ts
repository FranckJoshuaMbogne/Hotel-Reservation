import { env as rawEnv } from "cloudflare:workers";
import type { Calendar, Me } from "../src/shared/api";
import { addDays, todayIn } from "../src/shared/dates";
import type { Env } from "../src/worker/env";
import app from "../src/worker/index";

export const env = rawEnv as unknown as Env;
export const today = todayIn("Africa/Douala");
export const day = (offset: number) => addDays(today, offset);

const ORIGIN = "https://app.test";

export class Client {
  cookie = "";
  ip = crypto.randomUUID();

  async call<T = { error: { code: string; message: string } }>(method: string, path: string, body?: unknown, origin = ORIGIN) {
    const response = await app.request(
      `${ORIGIN}/api${path}`,
      {
        method,
        headers: { "content-type": "application/json", origin, cookie: this.cookie, "cf-connecting-ip": this.ip },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env,
    );
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) this.cookie = setCookie.split(";")[0]!;
    return { status: response.status, body: (await response.json()) as T, setCookie };
  }
}

export const account = (email = `${crypto.randomUUID()}@example.com`) => ({
  name: "Awa", email, phone: "+237 6 99 00 00 00", password: "motdepasse",
});

/** Un gérant connecté, avec un établissement et des chambres. */
export async function setup(names = ["101", "102"]) {
  const client = new Client();
  const signup = await client.call("POST", "/auth/signup", account());
  if (signup.status !== 201) throw new Error(JSON.stringify(signup.body));
  const property = await client.call<{ id: string }>("POST", "/properties", {
    name: "Résidence Étoile", type: "furnished", city: "Douala", phone: "699000000",
  });
  const base = `/properties/${property.body.id}`;
  await client.call("POST", `${base}/rooms`, { names, category: "", capacity: 2, pricePerNight: 15000, depositAmount: 0 });
  const calendar = () => client.call<Calendar>("GET", `${base}/calendar?days=30`).then((r) => r.body);
  const { rooms } = await calendar();
  const me = (await client.call<Me>("GET", "/auth/me")).body;
  const stay = (over: object = {}) => ({
    id: crypto.randomUUID(), roomId: rooms[0]!.id, kind: "direct", checkIn: day(1), checkOut: day(3), ...over,
  });
  return { client, base, propertyId: property.body.id, rooms, me, calendar, stay };
}
