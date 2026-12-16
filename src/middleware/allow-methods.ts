import type { MiddlewareHandler } from "hono";
import { errorBody } from "../lib/errors";
import type { AppContext } from "../types";

/** Rejects HTTP methods outside the allow-list with 405 + an Allow header. */
export function allowMethods(methods: readonly string[]): MiddlewareHandler<AppContext> {
  const allowed = new Set(methods);
  const allowHeader = methods.join(", ");
  return async (c, next) => {
    if (!allowed.has(c.req.method)) {
      c.header("Allow", allowHeader);
      return c.json(errorBody("method_not_allowed", "Method not allowed", c.get("requestId")), 405);
    }
    await next();
    return undefined;
  };
}
