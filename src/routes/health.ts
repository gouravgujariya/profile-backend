import { Hono } from "hono";
import type { AppContext } from "../types";

export const healthRoutes = new Hono<AppContext>();

/** Liveness + database readiness (schema present). Used by deploy smoke tests. */
healthRoutes.get("/", async (c) => {
  let database: "ok" | "unavailable" = "ok";
  try {
    // Touch a real table so a missing migration shows up as "unavailable".
    await c.env.DB.prepare("SELECT 1 FROM profile LIMIT 1").first();
  } catch {
    database = "unavailable";
  }
  const status = database === "ok" ? 200 : 503;
  return c.json(
    { status: database === "ok" ? "ok" : "degraded", env: c.env.APP_ENV, database },
    status,
  );
});
