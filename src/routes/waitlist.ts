import { Hono } from "hono";
import { normalizeEmail } from "../lib/email";
import { AppError } from "../lib/errors";
import { smallBody } from "../middleware/small-body";
import { joinWaitlist } from "../repositories/waitlist-repository";
import type { AppContext } from "../types";

export const waitlistRoutes = new Hono<AppContext>();

/** The plans on the frontend's pricing page. */
const PLANS: readonly string[] = ["free", "starter", "pro"];
/** The site has no login, so this caps what a script could fill the table with. */
const DAILY_SIGN_UPS = 1000;

/**
 * POST /api/waitlist — sign up to be told when a plan opens. The answer is the
 * same for a new and a known address, and nothing can read the list back, so
 * nobody can find out who is on it.
 */
waitlistRoutes.post("/", smallBody(), async (c) => {
  const body: unknown = await c.req.json().catch(() => null);
  const input = typeof body === "object" && body !== null ? body : {};
  const email = normalizeEmail(
    "email" in input && typeof input.email === "string" ? input.email : "",
  );
  const plan = "plan" in input && typeof input.plan === "string" ? input.plan : "";
  if (!PLANS.includes(plan)) {
    throw new AppError(400, "invalid_plan", "Choose one of the plans on the pricing page.");
  }
  if (!(await joinWaitlist(c.env.DB, { email, plan }, DAILY_SIGN_UPS))) {
    throw new AppError(429, "daily_limit", "Sign-ups are full for today. Try again tomorrow.");
  }
  return c.json({ plan }, 201);
});
