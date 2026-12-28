import type { ContentfulStatusCode } from "hono/utils/http-status";

/** Consistent error envelope for every non-2xx response. */
export interface ErrorBody {
  error: { code: string; message: string; requestId: string };
}

export function errorBody(code: string, message: string, requestId: string): ErrorBody {
  return { error: { code, message, requestId } };
}

/**
 * An expected failure whose message was written for the visitor. `app.onError`
 * returns it as-is; every other error stays a generic 500.
 */
export class AppError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}
