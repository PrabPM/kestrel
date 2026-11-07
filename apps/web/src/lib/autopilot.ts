import { and, eq, inArray, like, notInArray } from "drizzle-orm";
import type { User } from "./auth";
import { getDb, schema } from "./db";
import type { AutopilotSchedule, AutopilotSettings } from "./db/schema";
import { companyExcluder } from "./jobs/roles";
import { guardCheck, pastFor } from "./guardrails";
import { feed } from "./queries";

/**
 * What Autopilot does with one application. Owner's decision (31 Oct 2026): every application is submitted by
 * the agent once the form is complete; there is no review-and-press-Submit mode. Autopilot still stops, and
 * says why, when an answer is missing, a gate or CAPTCHA appears, or the form drops an answer.
 */
export function effectiveMode(_settings: AutopilotSettings, _score: number | null): { mode: "review" | "auto"; holdReason?: string } {
  return { mode: "auto" };
}

/** Is today's scheduled run due, at this local date and time? Once a day, at or after the set time. */
export function scheduleDue(s: AutopilotSchedule, today: string, now: string): boolean {
  if (!s.enabled || !/^\d{4}-\d{2}-\d{2}$/.test(today) || !/^\d{2}:\d{2}$/.test(now)) return false;
  return s.lastRunOn !== today && now >= s.time;
}

/** Puts postings in the candidate's Autopilot queue (never an excluded employer). Returns how many were new. */
export async function enqueue(userId: string, jobIds: string[], excludeCompanies: string[] = []): Promise<number> {
  if (!jobIds.length) return 0;
  const db = await getDb();
  const blocked = companyExcluder(excludeCompanies);
  const rows = (await db.select().from(schema.jobs).where(inArray(schema.jobs.id, jobIds))).filter((j) => j.source === "practice" || !blocked(j.company));
  if (!rows.length) return 0;
  const inserted = await db.insert(schema.autopilotRuns)
    .values(rows.map((j) => ({ userId, jobId: j.id, url: j.applyUrl, title: j.title, company: j.company })))
    .onConflictDoNothing({ target: [schema.autopilotRuns.userId, schema.autopilotRuns.jobId] })
    .returning({ id: schema.autopilotRuns.id });
  return inserted.length;
}

/**
 * The best-fitting postings the candidate has not acted on: a good fit or better, nothing flagged.
 * In hybrid mode those that clear the hybrid line come first.
 */
export async function bestMatches(user: User, n: number, opts: { practice?: boolean } = {}): Promise<string[]> {
  const { jobs } = await feed(user, opts.practice ? {} : { band: "good" });
  const candidates = jobs.filter((s) => !s.state && (opts.practice ? s.job.source === "practice" : s.job.source !== "practice" && !s.fit.flags.length));
  if (opts.practice) return candidates.slice(0, n).map((s) => s.job.id);
  // The reputation rules, counting each pick as it is made: two postings of one role, or a fourth at one employer, are not both queued.
  const past = await pastFor(user.id);
  const picks: string[] = [];
  for (const s of candidates) {
    if (picks.length >= n) break;
    if (guardCheck(s.job, s.fit.score, past, user.autopilot.guard)) continue;
    picks.push(s.job.id);
    past.push({ jobId: s.job.id, company: s.job.company, title: s.job.title, at: new Date(), what: "started" });
  }
  return picks;
}

export async function queueBest(user: User, n: number, opts: { practice?: boolean } = {}): Promise<number> {
  if (opts.practice) {
    // The practice postings are for trying Autopilot out, so asking again runs them again: finished runs go back in the queue.
    const db = await getDb();
    const again = await db.update(schema.autopilotRuns).set({ state: "queued", reason: "", updatedAt: new Date() })
      .where(and(eq(schema.autopilotRuns.userId, user.id), like(schema.autopilotRuns.jobId, "practice:%"), notInArray(schema.autopilotRuns.state, ["queued", "running"])))
      .returning({ id: schema.autopilotRuns.id });
    return again.length + await enqueue(user.id, await bestMatches(user, n, opts), user.profile.preferences.excludeCompanies);
  }
  return enqueue(user.id, await bestMatches(user, n, opts), user.profile.preferences.excludeCompanies);
}
