import { Hono } from "hono";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";
import { log } from "./lib/logger";
import { AppError, errorBody } from "./lib/errors";
import { allowMethods } from "./middleware/allow-methods";
import { accessLog } from "./middleware/access-log";
import { campaignRoutes } from "./routes/campaigns";
import { healthRoutes } from "./routes/health";
import { profileRoutes } from "./routes/profile";
import { waitlistRoutes } from "./routes/waitlist";
import type { AppContext } from "./types";

/**
 * Builds the Hono application. Kept separate from the Worker entry point so
 * tests and future entry points (cron, queues) can reuse it.
 */
export function createApp(): Hono<AppContext> {
  const app = new Hono<AppContext>();

  // --- Global middleware (order matters) -----------------------------------
  // Accept the caller's X-Request-Id (set by the frontend) or generate one.
  app.use("*", requestId({ headerName: "X-Request-Id", limitLength: 64 }));
  app.use("*", accessLog());
  // This is a JSON-only API: lock the content security policy right down.
  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      strictTransportSecurity: "max-age=63072000; includeSubDomains; preload",
      xFrameOptions: "DENY",
      referrerPolicy: "no-referrer",
    }),
  );
  app.use("*", async (c, next) => {
    await next();
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
  });
  // Same-origin API (no CORS). Read-only, except for campaigns and the waitlist
  // (which is write-only: the addresses on it can't be read back).
  app.use(
    "*",
    allowMethods((path) => {
      if (path === "/api/waitlist") return ["POST"];
      return /^\/api\/campaigns(?:\/|$)/.test(path) ? ["GET", "HEAD", "POST"] : ["GET", "HEAD"];
    }),
  );

  // --- Routes ---------------------------------------------------------------
  app.route("/api/health", healthRoutes);
  app.route("/api/profile", profileRoutes);
  app.route("/api/campaigns", campaignRoutes);
  app.route("/api/waitlist", waitlistRoutes);

  // --- Fallbacks ------------------------------------------------------------
  app.notFound((c) => c.json(errorBody("not_found", "Route not found", c.get("requestId")), 404));

  app.onError((err, c) => {
    if (err instanceof AppError) {
      return c.json(errorBody(err.code, err.message, c.get("requestId")), err.status);
    }
    log("error", "unhandled_error", {
      requestId: c.get("requestId"),
      path: c.req.path,
      error: err.message,
    });
    // Never leak internal error details to callers.
    return c.json(errorBody("internal_error", "Something went wrong", c.get("requestId")), 500);
  });

  return app;
}
