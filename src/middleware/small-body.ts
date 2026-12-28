import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { AppError } from "../lib/errors";
import type { AppContext } from "../types";

/** Our forms send a few short fields, so anything over 4 KB is refused unread. */
export function smallBody(): MiddlewareHandler<AppContext> {
  return bodyLimit({
    maxSize: 4 * 1024,
    onError: () => {
      throw new AppError(413, "too_large", "The request is too large.");
    },
  });
}
