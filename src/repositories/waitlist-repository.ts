/**
 * Adds someone to the waitlist, or changes the plan they chose before. Returns
 * false, without saving, when today's (UTC) limit for new people is reached.
 */
export async function joinWaitlist(
  db: D1Database,
  person: { email: string; plan: string },
  dailyLimit: number,
): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT INTO waitlist (email, plan)
       SELECT ?1, ?2
       WHERE EXISTS (SELECT 1 FROM waitlist WHERE email = ?1)
          OR (SELECT count(*) FROM waitlist WHERE created_at >= date('now')) < ?3
       ON CONFLICT (email) DO UPDATE
       SET plan = excluded.plan, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    )
    .bind(person.email, person.plan, dailyLimit)
    .run();
  return result.meta.changes > 0;
}
