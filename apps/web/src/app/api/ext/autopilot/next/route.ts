import { and, asc, eq, gte, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { ext } from "@/lib/ext";
import { companyExcluder } from "@/lib/jobs/roles";

/** Hands the extension the next queued application, or says why there is none. */
export const POST = ext(async (user, req) => {
  const db = await getDb();
  const R = schema.autopilotRuns;
  const origin = new URL(req.url).origin;

  // A run that was handed out and never reported back (tab closed, browser quit) must not block the queue.
  await db.update(R).set({ state: "failed", reason: "Autopilot lost track of this tab", updatedAt: new Date() })
    .where(and(eq(R.userId, user.id), eq(R.state, "running"), lt(R.updatedAt, new Date(Date.now() - 10 * 60_000))));

  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const [{ n: doneToday }] = await db.select({ n: sql<number>`count(*)::int` }).from(R)
    .where(and(eq(R.userId, user.id), sql`${R.state} in ('submitted','ready')`, gte(R.updatedAt, dayStart)));
  if (doneToday >= user.autopilot.dailyCap) return { run: null, reason: `Daily cap of ${user.autopilot.dailyCap} reached`, settings: user.autopilot };

  // Last line of defence: a queued run for an employer the person has since excluded is skipped, not opened.
  const blocked = companyExcluder(user.profile.preferences.excludeCompanies);
  let next: typeof R.$inferSelect | undefined;
  for (;;) {
    [next] = await db.select().from(R).where(and(eq(R.userId, user.id), eq(R.state, "queued"))).orderBy(asc(R.createdAt)).limit(1);
    if (!next || next.jobId.startsWith("practice:") || !blocked(next.company)) break;
    await db.update(R).set({ state: "skipped", reason: "This employer is on your excluded list", updatedAt: new Date() }).where(eq(R.id, next.id));
  }
  if (!next) return { run: null, reason: "Queue is empty", settings: user.autopilot };
  await db.update(R).set({ state: "running", reason: "", updatedAt: new Date() }).where(eq(R.id, next.id));
  // Practice postings live in this app and are stored as paths.
  const url = next.url.startsWith("/") ? `${origin}${next.url}` : next.url;
  return { run: { id: next.id, url, title: next.title, company: next.company, jobId: next.jobId }, settings: user.autopilot };
});
