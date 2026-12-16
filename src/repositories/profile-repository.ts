import type { Profile, ProfileLink } from "../types";

/** Database row shapes (snake_case, exactly as stored in D1). */
interface ProfileRow {
  full_name: string;
  headline: string;
  bio: string;
  location: string | null;
  updated_at: string;
}

interface ProfileLinkRow {
  label: string;
  url: string;
}

/**
 * All SQL lives in repositories. Always use prepared statements with bound
 * parameters (`.bind(...)`) — never build SQL with string concatenation.
 */
export async function getProfile(db: D1Database): Promise<Profile | null> {
  const [profileResult, linksResult] = await db.batch([
    db
      .prepare("SELECT full_name, headline, bio, location, updated_at FROM profile WHERE id = ?1")
      .bind(1),
    db.prepare("SELECT label, url FROM profile_link ORDER BY sort_order, id"),
  ]);

  const row = (profileResult?.results as ProfileRow[] | undefined)?.[0];
  if (!row) return null;

  const links = ((linksResult?.results ?? []) as ProfileLinkRow[])
    .filter((link) => isSafeHttpsUrl(link.url))
    .map((link): ProfileLink => ({ label: link.label, url: link.url }));

  return {
    fullName: row.full_name,
    headline: row.headline,
    bio: row.bio,
    location: row.location,
    links,
    updatedAt: row.updated_at,
  };
}

/** Defence in depth: the DB enforces https, but never return a non-https link. */
export function isSafeHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}
