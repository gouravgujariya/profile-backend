import { Hono } from "hono";
import type { AppContext } from "../types";

export const healthRoutes = new Hono<AppContext>();

/** Liveness + database readiness. Used by deploy smoke tests. */
healthRoutes.get("/", async (c) => {
  let database: "ok" | "unavailable" = "ok";
  try {
    await c.env.DB.prepare("SELECT 1").first();
  } catch {
    database = "unavailable";
  }
  const status = database === "ok" ? 200 : 503;
  return c.json(
    { status: database === "ok" ? "ok" : "degraded", env: c.env.APP_ENV, database },
    status,
  );
});
