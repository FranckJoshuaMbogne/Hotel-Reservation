import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { ApiErrorBody } from "../shared/api";
import { auth } from "./auth";
import type { AppEnv } from "./env";
import { HttpError } from "./http";
import { properties } from "./properties";
import { publicBooking } from "./public";

const app = new Hono<AppEnv>().basePath("/api");

app.use(secureHeaders());
app.use(async (c, next) => {
  c.header("Cache-Control", "no-store");
  // Protection CSRF : une écriture doit venir de notre propre origine.
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    if (c.req.header("origin") !== new URL(c.req.url).origin) {
      throw new HttpError(403, "bad_origin", "Origine de la requête refusée.");
    }
  }
  await next();
});

app.get("/health", async (c) => {
  await c.env.DB.prepare("SELECT 1").first();
  return c.json({ ok: true });
});
app.route("/auth", auth);
app.route("/properties", properties);
app.route("/public", publicBooking);

app.notFound((c) => c.json<ApiErrorBody>({ error: { code: "not_found", message: "Page introuvable." } }, 404));
app.onError((error, c) => {
  if (error instanceof HttpError) {
    return c.json<ApiErrorBody>({ error: { code: error.code, message: error.message } }, error.status);
  }
  console.error(error);
  return c.json<ApiErrorBody>(
    { error: { code: "internal", message: "Un problème est survenu. Réessayez dans un instant." } }, 500,
  );
});

export default app;
