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

/** One page read from a company's website. */
export interface ResearchPage {
  url: string;
  title: string;
  description: string;
  headings: string[];
  text: string;
}

/** Everything read from a company's website. */
export interface Research {
  siteName: string;
  description: string;
  /** False when the company name appears nowhere on the site (wrong website?). */
  nameFound: boolean;
  pages: ResearchPage[];
}

export interface CampaignEmail {
  /** Days after the previous email; 0 for the first one. */
  waitDays: number;
  /** Empty for a follow-up that stays in the same thread. */
  subject: string;
  body: string;
}

/** The campaign the AI writes from the research. A draft: nothing is ever sent. */
export interface CampaignDraft {
  company: { summary: string; sells: string; customers: string };
  audience: { titles: string[]; industries: string[]; companySize: string; locations: string[] };
  angle: { name: string; pain: string; reason: string };
  offer: { headline: string; description: string; callToAction: string };
  emails: CampaignEmail[];
  /** Facts the website did not state, to confirm before using the campaign. */
  toConfirm: string[];
}

export type CampaignStatus = "researched" | "writing" | "ready" | "failed";

/** Public shape of a campaign returned by /api/campaigns. */
export interface Campaign {
  id: string;
  companyName: string;
  website: string;
  status: CampaignStatus;
  research: Research;
  draft: CampaignDraft | null;
  createdAt: string;
  updatedAt: string;
}
