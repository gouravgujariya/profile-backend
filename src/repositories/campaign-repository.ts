import type { Campaign, CampaignDraft, CampaignStatus, Research } from "../types";

interface CampaignRow {
  id: string;
  company_name: string;
  website: string;
  status: CampaignStatus;
  research: string;
  draft: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  "id, company_name, website, status, research, draft, created_at, updated_at" as const;

/** The JSON columns are only ever written by this file, so their shape is known. */
function toCampaign(row: CampaignRow): Campaign {
  return {
    id: row.id,
    companyName: row.company_name,
    website: row.website,
    status: row.status,
    research: JSON.parse(row.research) as Research,
    draft: row.draft === null ? null : (JSON.parse(row.draft) as CampaignDraft),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createCampaign(
  db: D1Database,
  input: { companyName: string; website: string; research: Research },
): Promise<Campaign> {
  const row = await db
    .prepare(
      `INSERT INTO campaign (id, company_name, website, research)
       VALUES (?1, ?2, ?3, ?4) RETURNING ${COLUMNS}`,
    )
    .bind(crypto.randomUUID(), input.companyName, input.website, JSON.stringify(input.research))
    .first<CampaignRow>();
  if (!row) throw new Error("Campaign insert returned no row");
  return toCampaign(row);
}

export async function getCampaign(db: D1Database, id: string): Promise<Campaign | null> {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM campaign WHERE id = ?1`)
    .bind(id)
    .first<CampaignRow>();
  return row ? toCampaign(row) : null;
}

/**
 * Marks a campaign as being written. Returns false when another request is
 * already writing it, so a double click never pays for the AI twice. A write
 * that died (no update for 3 minutes) can be claimed again.
 */
export async function claimForWriting(db: D1Database, id: string): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE campaign
       SET status = 'writing', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?1 AND (
         status IN ('researched', 'failed')
         OR (status = 'writing' AND updated_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-3 minutes'))
       )`,
    )
    .bind(id)
    .run();
  return result.meta.changes > 0;
}

export async function finishWriting(
  db: D1Database,
  id: string,
  outcome: { status: "ready"; draft: CampaignDraft } | { status: "researched" | "failed" },
): Promise<void> {
  const draft = "draft" in outcome ? JSON.stringify(outcome.draft) : null;
  await db
    .prepare(
      `UPDATE campaign
       SET status = ?2, draft = ?3, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?1`,
    )
    .bind(id, outcome.status, draft)
    .run();
}

/**
 * Counts one use against today's limit (UTC) in a single atomic statement.
 * Returns false, without counting, when the limit is already reached.
 */
export async function takeDailyCall(
  db: D1Database,
  action: "research" | "write",
  limit: number,
): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO campaign_usage (day, action, calls)
       SELECT date('now'), ?1, 1 WHERE ?2 > 0
       ON CONFLICT (day, action) DO UPDATE SET calls = calls + 1 WHERE calls < ?2
       RETURNING calls`,
    )
    .bind(action, limit)
    .first<{ calls: number }>();
  return row !== null;
}
