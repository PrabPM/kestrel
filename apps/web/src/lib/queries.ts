import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { User } from "./auth";
import { getDb, schema } from "./db";
import { precompute, scoreJob, type Fit, type Precomputed } from "./jobs/match";
import { FAMILY_IDS, companyExcluder, titleExcluded } from "./jobs/roles";

export type Job = typeof schema.jobs.$inferSelect;
export interface ScoredJob { job: Job; fit: Fit; pre: Precomputed; state: "" | "saved" | "applied" | "queued" }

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
const SCORE_LIMIT = 4000;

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
  // Scoring reads every description, so bound it: the newest few thousand postings in the chosen families.
  const rows = await db.select().from(schema.jobs).where(and(eq(schema.jobs.active, true), f.family ? inArray(schema.jobs.family, families) : or(inArray(schema.jobs.family, families), eq(schema.jobs.source, "practice")))).orderBy(desc(schema.jobs.postedAt)).limit(SCORE_LIMIT);
  const prefs = user.profile.preferences;
  const blockedCompany = companyExcluder(prefs.excludeCompanies);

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
    .map((job) => { const pre = preFor(job); return { job, pre, fit: scoreJob(job, user.profile, familiesOf(user), pre), state: stateOf(job) }; })
    .filter((s) => s.job.source === "practice" || prefs.maxYearsRequired == null || s.pre.sig.minYears == null || s.pre.sig.minYears <= prefs.maxYearsRequired);
  if (f.open) scored = scored.filter((s) => !s.pre.sig.noSponsorship && !s.pre.sig.clearance);
  if (f.band) scored = scored.filter((s) => s.fit.band === "strong" || (f.band === "good" && s.fit.band === "good"));
  scored.sort((a, b) => b.fit.score - a.fit.score || (b.job.postedAt?.getTime() ?? 0) - (a.job.postedAt?.getTime() ?? 0));
  return { jobs: scored, total: scored.length };
}

export async function jobById(user: User, id: string): Promise<ScoredJob | null> {
  const db = await getDb();
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).limit(1);
  if (!job) return null;
  const pre = preFor(job);
  return { job, pre, fit: scoreJob(job, user.profile, familiesOf(user), pre), state: "" };
}

export async function primaryResume(userId: string) {
  const db = await getDb();
  const [r] = await db.select().from(schema.resumes).where(eq(schema.resumes.userId, userId)).orderBy(desc(schema.resumes.createdAt)).limit(1);
  return r ?? null;
}
