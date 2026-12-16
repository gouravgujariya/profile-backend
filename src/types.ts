import type { RequestIdVariables } from "hono/request-id";

/** Hono context typing: bindings come from `wrangler types` (worker-configuration.d.ts). */
export interface AppContext {
  Bindings: Env;
  Variables: RequestIdVariables;
}

/** Public shape of a profile link returned by the API. */
export interface ProfileLink {
  label: string;
  url: string;
}

/** Public shape of the profile returned by GET /api/profile. */
export interface Profile {
  fullName: string;
  headline: string;
  bio: string;
  location: string | null;
  links: ProfileLink[];
  updatedAt: string;
}
