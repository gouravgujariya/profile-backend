import type { MiddlewareHandler } from "hono";
import { log } from "../lib/logger";
import type { AppContext } from "../types";

/** One structured log line per request: method, path, status, duration. */
export function accessLog(): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    const started = Date.now();
    await next();
    log("info", "request", {
      requestId: c.get("requestId"),
      env: c.env.APP_ENV,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - started,
    });
  };
}
