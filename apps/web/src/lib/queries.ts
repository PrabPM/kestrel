import { and, desc, eq, inArray, or } from "drizzle-orm";
import { withProfile, type User } from "./auth";
import { getDb, schema } from "./db";
import { bandOf, ceilingFor, precompute, scoreJob, type Fit, type Precomputed } from "./jobs/match";
import { features, learn, nudge, type FeedbackRow, type Model } from "./jobs/feedback";
import { FAMILY_IDS, companyExcluder, titleExcluded } from "./jobs/roles";
import { rateFor, raterFor, ratingsOf, withRating, type RateProgress } from "./jobs/rate";

export type Job = typeof schema.jobs.$inferSelect;
export interface ScoredJob { job: Job; fit: Fit; pre: Precomputed; state: "" | "saved" | "applied" | "queued"; /** The candidate's own rating: 1, −1, or 0 for none. */ vote: number }

export const jobFeatures = (job: Job, pre: Precomputed) => features(job, pre.wanted);

/**
 * What the candidate's ratings and outcomes say about their taste (jobs/feedback.ts). Explicit ratings,
 * plus applying (+0.5) and reaching an interview or an offer (+1.5), each with the posting's features.
 */
export async function tasteOf(userId: string): Promise<{ model: Model; votes: Map<string, number> }> {
  const db = await getDb();
  const [rated, apps] = await Promise.all([
    db.select({ jobId: schema.jobFeedback.jobId, vote: schema.jobFeedback.vote, features: schema.jobFeedback.features }).from(schema.jobFeedback).where(eq(schema.jobFeedback.userId, userId)),
    db.select({ jobId: schema.applications.jobId, status: schema.applications.status }).from(schema.applications).where(eq(schema.applications.userId, userId)),
  ]);
  const votes = new Map(rated.map((r) => [r.jobId, r.vote]));
  const rows: FeedbackRow[] = rated.map((r) => ({ vote: r.vote, features: r.features }));
  const outcomes = apps.filter((a) => a.jobId && !votes.has(a.jobId) && a.status !== "saved");
  if (outcomes.length) {
    const jobs = await db.select().from(schema.jobs).where(inArray(schema.jobs.id, outcomes.map((a) => a.jobId!)));
    for (const a of outcomes) {
      const job = jobs.find((j) => j.id === a.jobId);
      if (!job) continue;
      // An interview or offer says the employer wanted them too: the strongest signal there is. A rejection says they
      // wanted it but it did not land: a little below neutral.
      rows.push({ vote: a.status === "interviewing" || a.status === "offer" ? 1.5 : a.status === "applied" ? 0.5 : a.status === "rejected" ? -0.25 : 0, features: jobFeatures(job, preFor(job)) });
    }
  }
  return { model: learn(rows.filter((r) => r.vote)), votes };
}

/** The fit, moved by what the candidate has taught Kestrel. */
export function withTaste(fit: Fit, job: Job, pre: Precomputed, model: Model): Fit {
  const n = nudge(model, jobFeatures(job, pre));
  if (!n.delta) return fit;
  const score = Math.max(0, Math.min(ceilingFor(fit.flags), fit.score + n.delta));
  return { ...fit, score, band: bandOf(score), reasons: [...fit.reasons, ...n.reasons] };
}

const preCache = new Map<string, { at: number; pre: Precomputed }>();
function preFor(job: Job): Precomputed {
  const stamp = job.lastSeenAt.getTime();
  const hit = preCache.get(job.id);
  if (hit && hit.at === stamp) return hit.pre;
  const pre = precompute(job);
  preCache.set(job.id, { at: stamp, pre });
  return pre;
}

/** No families chosen means "show me everything". */
export const familiesOf = (user: User) => (user.families.length ? user.families : FAMILY_IDS);

export interface FeedFilters {
  family?: string;
  q?: string;
  remote?: boolean;
  /** Hide postings that rule out sponsorship or require citizenship / clearance. */
  open?: boolean;
  band?: "strong" | "good";
  fresh?: boolean;
}

export async function feed(user: User, f: FeedFilters = {}): Promise<{ jobs: ScoredJob[]; total: number }> {
  const db = await getDb();
  const families = f.family ? [f.family] : familiesOf(user);
  // Every live posting in the chosen families is scored (descriptions are scored once per posting and cached).
  const rows = await db.select().from(schema.jobs).where(and(eq(schema.jobs.active, true), f.family ? inArray(schema.jobs.family, families) : or(inArray(schema.jobs.family, families), eq(schema.jobs.source, "practice")))).orderBy(desc(schema.jobs.postedAt));
  const prefs = user.profile.preferences;
  const blockedCompany = companyExcluder(prefs.excludeCompanies);

  const [{ model, votes }, ratings] = await Promise.all([tasteOf(user.id), ratingsOf(user.id)]);
  const [apps, runs] = await Promise.all([
    db.select({ jobId: schema.applications.jobId, url: schema.applications.url, status: schema.applications.status }).from(schema.applications).where(eq(schema.applications.userId, user.id)),
    db.select({ jobId: schema.autopilotRuns.jobId, state: schema.autopilotRuns.state }).from(schema.autopilotRuns).where(eq(schema.autopilotRuns.userId, user.id)),
  ]);
  const stateOf = (job: Job): ScoredJob["state"] => {
    const app = apps.find((a) => a.jobId === job.id || a.url === job.applyUrl || a.url === job.url);
    if (app) return app.status === "saved" ? "saved" : "applied";
    const run = runs.find((r) => r.jobId === job.id);
    if (run) return run.state === "submitted" ? "applied" : "queued";
    return "";
  };

  const q = f.q?.trim().toLowerCase();
  const weekAgo = Date.now() - 7 * 864e5;
  let scored = rows
    .filter((j) => (!q || `${j.title} ${j.company} ${j.location}`.toLowerCase().includes(q)) && (!f.remote || j.remote) && (!f.fresh || (j.postedAt?.getTime() ?? 0) >= weekAgo))
    // Titles the person has ruled out never appear (practice postings are exempt so the demo always works).
    .filter((j) => j.source === "practice" || (!titleExcluded(j.title, prefs.excludeTitles) && !blockedCompany(j.company)))
    // "Not for me" takes a posting out of the feed.
    .filter((j) => (votes.get(j.id) ?? 0) >= 0)
    .map((job) => { const pre = preFor(job); return { job, pre, fit: withTaste(withRating(scoreJob(job, user.profile, familiesOf(user), pre), ratings.get(job.id)), job, pre, model), state: stateOf(job), vote: votes.get(job.id) ?? 0 }; })
    .filter((s) => s.job.source === "practice" || prefs.maxYearsRequired == null || s.pre.sig.minYears == null || s.pre.sig.minYears <= prefs.maxYearsRequired);
  if (f.open) scored = scored.filter((s) => !s.pre.sig.noSponsorship && !s.pre.sig.clearance);
  if (f.band) scored = scored.filter((s) => s.fit.band === "strong" || (f.band === "good" && s.fit.band === "good"));
  scored.sort((a, b) => b.fit.score - a.fit.score || (b.job.postedAt?.getTime() ?? 0) - (a.job.postedAt?.getTime() ?? 0));
  scored = onePerPosting(scored);
  return { jobs: scored, total: scored.length };
}

/**
 * The same posting can reach the feed twice: listed on two boards, or under two ids by one. One card per
 * employer, title and place; the best-scored copy stays, and whatever the candidate did with any copy shows on it.
 */
export function onePerPosting<T extends { job: { company: string; title: string; location: string }; state: ScoredJob["state"] }>(list: T[]): T[] {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const kept = new Map<string, T>();
  const out: T[] = [];
  for (const s of list) {
    const key = `${norm(s.job.company)}|${norm(s.job.title)}|${norm(s.job.location)}`;
    const first = kept.get(key);
    if (!first) { kept.set(key, s); out.push(s); continue; }
    if (!first.state && s.state) first.state = s.state;
  }
  return out;
}

export async function jobById(user: User, id: string): Promise<ScoredJob | null> {
  const db = await getDb();
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).limit(1);
  if (!job) return null;
  const pre = preFor(job);
  const [{ model, votes }, ratings] = await Promise.all([tasteOf(user.id), ratingsOf(user.id)]);
  return { job, pre, fit: withTaste(withRating(scoreJob(job, user.profile, familiesOf(user), pre), ratings.get(job.id)), job, pre, model), state: "", vote: votes.get(job.id) ?? 0 };
}

/** Has the model rate this account's best-placed unrated postings (jobs/rate.ts). Returns when done. */
export function rateFeed(user: User, opts: { limit?: number } = {}): Promise<RateProgress> {
  return rateFor(user, async () => (await feed(user)).jobs.map((s) => ({ job: s.job, source: s.job.source })), opts);
}

/** Every account that has a model, rated in the background (the scheduler calls this). */
export async function rateEveryone(): Promise<number> {
  const db = await getDb();
  const users = (await db.select().from(schema.users)).map(withProfile).filter((u) => u.onboarded && raterFor(u));
  for (const u of users) await rateFeed(u);
  return users.length;
}

export async function primaryResume(userId: string) {
  const db = await getDb();
  const [r] = await db.select().from(schema.resumes).where(eq(schema.resumes.userId, userId)).orderBy(desc(schema.resumes.createdAt)).limit(1);
  return r ?? null;
}
