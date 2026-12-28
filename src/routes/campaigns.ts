import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { AppError } from "../lib/errors";
import { writeCampaign } from "../lib/campaign-writer";
import { readWebsite } from "../lib/website-reader";
import { normalizeWebsite } from "../lib/website-url";
import {
  claimForWriting,
  createCampaign,
  finishWriting,
  getCampaign,
  takeDailyCall,
} from "../repositories/campaign-repository";
import type { AppContext, Campaign } from "../types";

export const campaignRoutes = new Hono<AppContext>();

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const dailyLimit = (what: string): AppError =>
  new AppError(429, "daily_limit", `Today's limit for ${what} is reached. Try again tomorrow.`);

function parseInput(body: unknown): { companyName: string; website: URL } {
  const input = typeof body === "object" && body !== null ? body : {};
  const companyName =
    "companyName" in input && typeof input.companyName === "string"
      ? input.companyName.replace(/\s+/g, " ").trim()
      : "";
  if (companyName.length === 0 || companyName.length > 120) {
    throw new AppError(400, "invalid_company_name", "Enter the company name (up to 120 letters).");
  }
  const website = "website" in input && typeof input.website === "string" ? input.website : "";
  return { companyName, website: normalizeWebsite(website) };
}

async function findCampaign(db: D1Database, id: string): Promise<Campaign> {
  const campaign = UUID.test(id) ? await getCampaign(db, id) : null;
  if (!campaign) throw new AppError(404, "not_found", "Campaign not found");
  return campaign;
}

/** POST /api/campaigns — read the company's website and store what was found. */
campaignRoutes.post(
  "/",
  bodyLimit({
    maxSize: 4 * 1024,
    onError: () => {
      throw new AppError(413, "too_large", "The request is too large.");
    },
  }),
  async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const { companyName, website } = parseInput(body);
    if (!(await takeDailyCall(c.env.DB, "research", c.env.CAMPAIGN_DAILY_RESEARCH))) {
      throw dailyLimit("reading websites");
    }
    const research = await readWebsite(website, companyName);
    const campaign = await createCampaign(c.env.DB, {
      companyName,
      website: website.href,
      research,
    });
    return c.json(campaign, 201);
  },
);

/** GET /api/campaigns/:id — there is no list endpoint: only someone with the random id can open it. */
campaignRoutes.get("/:id", async (c) => {
  return c.json(await findCampaign(c.env.DB, c.req.param("id")));
});

/** POST /api/campaigns/:id/write — write the campaign from the stored research. */
campaignRoutes.post("/:id/write", async (c) => {
  const db = c.env.DB;
  const campaign = await findCampaign(db, c.req.param("id"));
  if (campaign.status === "ready") return c.json(campaign);

  const apiKey = c.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new AppError(
      503,
      "ai_not_configured",
      "Writing campaigns is not switched on here yet: the AI key is missing.",
    );
  }
  if (!(await claimForWriting(db, campaign.id))) {
    throw new AppError(409, "already_writing", "This campaign is already being written.");
  }
  if (!(await takeDailyCall(db, "write", c.env.CAMPAIGN_DAILY_WRITES))) {
    await finishWriting(db, campaign.id, { status: "researched" });
    throw dailyLimit("writing campaigns");
  }

  try {
    const draft = await writeCampaign(campaign.companyName, campaign.website, campaign.research, {
      apiKey,
      model: c.env.CAMPAIGN_MODEL,
      requestId: c.get("requestId"),
    });
    await finishWriting(db, campaign.id, { status: "ready", draft });
  } catch (error) {
    await finishWriting(db, campaign.id, { status: "failed" });
    throw error;
  }
  return c.json(await findCampaign(db, campaign.id));
});
