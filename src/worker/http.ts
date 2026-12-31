import type { Context } from "hono";
import type { z } from "zod";

export class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 415 | 429,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function readBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  const json = await c.req.json().catch(() => {
    throw new HttpError(400, "invalid_json", "Requête illisible.");
  });
  const result = schema.safeParse(json);
  if (!result.success) {
    throw new HttpError(400, "invalid_input", result.error.issues[0]?.message ?? "Données invalides.");
  }
  return result.data;
}

export const isUniqueViolation = (error: unknown, target: string) =>
  error instanceof Error && error.message.includes("UNIQUE constraint failed") && error.message.includes(target);
