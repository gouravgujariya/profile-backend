import { AppError } from "./errors";

const MAX_LENGTH = 254;
const EMAIL =
  /^[^\s@<>()[\]\\,;:"]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/**
 * Returns the address in lower case, so one person is one row. This only
 * catches typing mistakes: nothing proves that the address belongs to them.
 */
export function normalizeEmail(input: string): string {
  const email = input.trim().toLowerCase();
  if (email.length > MAX_LENGTH || !EMAIL.test(email)) {
    throw new AppError(400, "invalid_email", "Enter an email address like name@company.com.");
  }
  return email;
}
