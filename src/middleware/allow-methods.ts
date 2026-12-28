import type { MiddlewareHandler } from "hono";
import { errorBody } from "../lib/errors";
import type { AppContext } from "../types";

/** Rejects methods the path does not support with 405 + an Allow header. */
export function allowMethods(
  methodsFor: (path: string) => readonly string[],
): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    const methods = methodsFor(c.req.path);
    if (!methods.includes(c.req.method)) {
      c.header("Allow", methods.join(", "));
      return c.json(errorBody("method_not_allowed", "Method not allowed", c.get("requestId")), 405);
    }
    await next();
    return undefined;
  };
}
