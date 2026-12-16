import { Hono } from "hono";
import { errorBody } from "../lib/errors";
import { getProfile } from "../repositories/profile-repository";
import type { AppContext } from "../types";

export const profileRoutes = new Hono<AppContext>();

/** GET /api/profile — the public profile shown on the website. */
profileRoutes.get("/", async (c) => {
  const profile = await getProfile(c.env.DB);
  if (!profile) {
    return c.json(errorBody("not_found", "Profile not found", c.get("requestId")), 404);
  }
  // Public, non-personal content: allow short edge/browser caching.
  c.header("Cache-Control", "public, max-age=60");
  return c.json(profile);
});
