import { and, asc, eq, gte, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { ext } from "@/lib/ext";
import { companyExcluder } from "@/lib/jobs/roles";
import { effectiveMode } from "@/lib/autopilot";
import { jobById } from "@/lib/queries";
import { agentFor } from "@/lib/agent/harness";
import { guardCheck, pastFor } from "@/lib/guardrails";
import { hosted } from "@/lib/security";

/** Hands the extension the next queued application, or says why there is none. */
export const POST = ext(async (user, req) => {
  // On a public server an account proves its email before Autopilot acts for it.
  if (hosted() && !user.emailVerifiedAt) return { run: null, reason: "Confirm your email first: the link is in your inbox (or send it again from the app).", settings: user.autopilot };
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
  // The reputation rules (lib/guardrails.ts), checked again now: the history may have changed since it was queued.
  const past = await pastFor(user.id);
  let next: typeof R.$inferSelect | undefined;
  let fit: number | null = null;
  for (;;) {
    [next] = await db.select().from(R).where(and(eq(R.userId, user.id), eq(R.state, "queued"))).orderBy(asc(R.createdAt)).limit(1);
    if (!next) break;
    const practice = next.jobId.startsWith("practice:");
    const why = !practice && blocked(next.company) ? "This employer is on your excluded list" : null;
    // Scored when hybrid mode needs it to decide, or the minimum-fit rule does (practice postings too, for hybrid).
    fit = user.autopilot.mode === "hybrid" || (!practice && user.autopilot.guard.minFit) ? (await jobById(user, next.jobId))?.fit.score ?? null : null;
    const guard = why ?? guardCheck({ id: next.jobId, company: next.company, title: next.title, source: practice ? "practice" : "" }, fit, past, user.autopilot.guard);
    if (!guard) break;
    await db.update(R).set({ state: "skipped", reason: guard, updatedAt: new Date() }).where(eq(R.id, next.id));
  }
  if (!next) return { run: null, reason: "Queue is empty", settings: user.autopilot };
  await db.update(R).set({ state: "running", reason: "", updatedAt: new Date() }).where(eq(R.id, next.id));
  // Practice postings live in this app and are stored as paths.
  const url = next.url.startsWith("/") ? `${origin}${next.url}` : next.url;
  // Hybrid: this application is submitted or left for review by its own fit score (with what the candidate has taught Kestrel).
  const { mode, holdReason } = effectiveMode(user.autopilot, fit);
  return { run: { id: next.id, url, title: next.title, company: next.company, jobId: next.jobId }, settings: { ...user.autopilot, mode, holdReason, score: fit, agent: user.autopilot.agent && !("error" in agentFor(user)) } };
});
