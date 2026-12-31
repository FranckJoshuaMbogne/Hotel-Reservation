import type { Property, Role } from "../shared/api";

export interface Env {
  DB: D1Database;
  AUTH_LIMITER: RateLimit;
  PASSWORD_PEPPER: string;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { user: SessionUser; property: Property; role: Role };
};
