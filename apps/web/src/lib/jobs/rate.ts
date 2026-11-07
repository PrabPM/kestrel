import { createHash } from "node:crypto";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Profile } from "@kestrel/shared";
import type { User } from "../auth";
import { getDb, schema } from "../db";
import { LlmError, backendFor, structured, type Backend } from "../llm";
import { remaining, spend } from "../plans";
import { bandOf, ceilingFor, type Fit } from "./match";

/**
 * A model reads each posting against the candidate and rates the fit 0–100, with one line of why.
 * The rules in match.ts are fast and see every posting; the model reads what rules miss (the domain,
 * the real seniority, what the team actually does). It rates the postings the rules put highest that it
 * has not rated for this version of the profile, a batch at a time, within a daily allowance, and the
 * feed blends its score with the rules' (BLEND). Nothing is rated when the account has no model
 * (backendFor gives "mock"), so the feed is the rules' alone and costs nothing.
 *
 *   KESTREL_RATE_MODEL   which Claude model rates (default claude-haiku-5-5)
 *   KESTREL_RATE_EFFORT  low | medium | high (default medium)
 *   KESTREL_RATE_DAILY   postings rated per account per day (default 1500; 0 turns rating off)
 */
export const RATE_MODEL = () => process.env.KESTREL_RATE_MODEL || "claude-haiku-5-5";
const EFFORT = () => (["low", "medium", "high"].includes(process.env.KESTREL_RATE_EFFORT ?? "") ? process.env.KESTREL_RATE_EFFORT : "medium") as "low" | "medium" | "high";
export const DAILY = () => { const n = Number(process.env.KESTREL_RATE_DAILY); return Number.isFinite(n) && process.env.KESTREL_RATE_DAILY !== "" && process.env.KESTREL_RATE_DAILY != null ? n : 1500; };
export const BATCH = 12;
/** How much of the final score is the model's. */
export const BLEND = 0.65;

export interface Rating { score: number; reason: string }
interface RatePosting { id: string; title: string; company: string; location: string; remote: boolean; description: string }

const RatingsSchema = z.object({
  ratings: z.array(z.object({
    id: z.string(),
    score: z.number().int().min(0).max(100).describe("0–100: how good a use of the candidate's application this posting is."),
    reason: z.string().describe("One plain sentence, under 25 words: the main reason for the score."),
  })),
});

const RATE_SYSTEM = `You rate job postings for one candidate: how worthwhile is it for them to apply?

Score 0–100 on these, most important first:
1. Role: is this the kind of work the candidate does and wants (their target titles and history), not just a shared word in the title?
2. Seniority: does the level match their years and the scope they have held? Penalise roles well above or well below.
3. Substance: overlap between what the posting needs (domain, skills, tools, customers) and what the candidate has actually done.
4. Constraints: location or work mode they cannot meet, a requirement the profile plainly lacks (a licence, a degree the posting insists on), or a security clearance the candidate does not hold (they can obtain one: a mild penalty, not a bar).

Bands: 85+ apply first; 70–84 strong; 55–69 worth a look; 40–54 stretch; under 40 skip.
Use only what the profile and posting say. Do not reward prestige of the employer. Keep each reason to one plain sentence naming the deciding fact.
Return one rating for every posting id you are given.`;

/** What the model is told about the candidate. Contact details and demographics never go. */
export function candidateBrief(p: Profile, families: string[]): string {
  return JSON.stringify({
    headline: p.basics.headline, summary: p.basics.summary,
    location: [p.basics.city, p.basics.region, p.basics.country].filter(Boolean).join(", "),
    targetTitles: p.preferences.titles, roleFamilies: families, workMode: p.preferences.workMode,
    locationsWanted: p.preferences.locations, yearsExperience: p.extras.yearsExperience,
    experience: p.experience.map((e) => ({ title: e.title, company: e.company, from: e.startDate, to: e.current ? "now" : e.endDate, bullets: e.bullets.slice(0, 5) })),
    education: p.education.map((e) => ({ degree: e.degree, field: e.field, school: e.school })),
    skills: p.skills,
    eligibility: { needsSponsorship: p.eligibility.needsSponsorship, usCitizen: p.eligibility.usCitizen, holdsClearance: p.eligibility.holdsClearance, willingToObtainClearance: p.eligibility.clearanceWilling },
  });
}

/** The version of the profile a rating was made for. */
export const profileKey = (p: Profile, families: string[]) => createHash("sha256").update(candidateBrief(p, families)).digest("hex").slice(0, 16);

const clean = (html: string, max = 1500) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().slice(0, max);

export function ratePrompt(brief: string, jobs: RatePosting[]): string {
  return `Candidate:\n${brief}\n\nPostings:\n${jobs.map((j) => JSON.stringify({ id: j.id, title: j.title, company: j.company, location: j.location, remote: j.remote, description: clean(j.description) })).join("\n")}`;
}

/** One batch, one call. Scores the model did not return are left out. */
export async function rateBatch(brief: string, jobs: RatePosting[], backend: Backend): Promise<Map<string, Rating>> {
  const out = await structured({ system: RATE_SYSTEM, user: ratePrompt(brief, jobs), schema: RatingsSchema, effort: EFFORT(), model: RATE_MODEL() }, backend);
  const ids = new Set(jobs.map((j) => j.id));
  return new Map(out.ratings.filter((r) => ids.has(r.id)).map((r) => [r.id, { score: Math.max(0, Math.min(100, Math.round(r.score))), reason: r.reason.trim().slice(0, 240) }]));
}

/** The fit with the model's rating blended in. */
export function withRating(fit: Fit, r: Rating | undefined): Fit {
  if (!r) return fit;
  const score = Math.min(Math.round((1 - BLEND) * fit.score + BLEND * r.score), ceilingFor(fit.flags));
  return { ...fit, score, band: bandOf(score), ai: r, reasons: [`AI rating ${r.score}: ${r.reason}`, ...fit.reasons] };
}

export async function ratingsOf(userId: string): Promise<Map<string, Rating>> {
  const db = await getDb();
  const rows = await db.select({ jobId: schema.jobRatings.jobId, score: schema.jobRatings.score, reason: schema.jobRatings.reason }).from(schema.jobRatings).where(eq(schema.jobRatings.userId, userId));
  return new Map(rows.map((r) => [r.jobId, { score: r.score, reason: r.reason }]));
}

// ---- running it ---------------------------------------------------------------------------------------

export interface RateProgress { running: boolean; done: number; total: number; error?: string; finishedAt?: number; model?: string }
const g = globalThis as unknown as { __kestrelRate?: Map<string, RateProgress> };
const progress = () => (g.__kestrelRate ??= new Map());
export const rateProgress = (userId: string): RateProgress => progress().get(userId) ?? { running: false, done: 0, total: 0 };

/** Can this account be rated at all, and by what? */
export function raterFor(user: Pick<User, "email">): Backend | null {
  if (DAILY() <= 0) return null;
  const b = backendFor(user.email);
  return b.provider === "mock" ? null : b;
}

/**
 * Rate the best-placed postings this account has no current rating for, up to what is left of today's
 * allowance. `pick` is the feed, best first (queries.ts passes it, so this file does not import the feed).
 */
export async function rateFor(user: User, pick: () => Promise<Array<{ job: RatePosting; source: string }>>, opts: { limit?: number; backend?: Backend } = {}): Promise<RateProgress> {
  const backend = opts.backend ?? raterFor(user);
  if (!backend) return { running: false, done: 0, total: 0, error: "No AI model is set up for this account." };
  if (progress().get(user.id)?.running) return progress().get(user.id)!;
  const st: RateProgress = { running: true, done: 0, total: 0, model: RATE_MODEL() };
  progress().set(user.id, st);
  try {
    const db = await getDb();
    const families = user.families.length ? user.families : [];
    const key = profileKey(user.profile, families);
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    const today = await db.select({ jobId: schema.jobRatings.jobId }).from(schema.jobRatings).where(and(eq(schema.jobRatings.userId, user.id), gte(schema.jobRatings.ratedAt, midnight)));
    const planLeft = await remaining(user, "rate");
    const room = Math.max(0, Math.min(opts.limit ?? Infinity, DAILY() - today.length, planLeft ?? Infinity));
    const current = new Set((await db.select({ jobId: schema.jobRatings.jobId, key: schema.jobRatings.profileKey }).from(schema.jobRatings).where(eq(schema.jobRatings.userId, user.id))).filter((r) => r.key === key).map((r) => r.jobId));
    const todo = (await pick()).filter((x) => x.source !== "practice" && !current.has(x.job.id)).slice(0, room).map((x) => x.job);
    st.total = todo.length;
    const brief = candidateBrief(user.profile, families);
    for (let i = 0; i < todo.length; i += BATCH) {
      const batch = todo.slice(i, i + BATCH);
      const got = await rateBatch(brief, batch, backend);
      if (got.size) {
        const rows = [...got].map(([jobId, r]) => ({ userId: user.id, jobId, score: r.score, reason: r.reason, profileKey: key, model: RATE_MODEL(), ratedAt: new Date() }));
        await spend(user, "rate", rows.length);
        await db.insert(schema.jobRatings).values(rows).onConflictDoUpdate({
          target: [schema.jobRatings.userId, schema.jobRatings.jobId],
          set: { score: sqlExcluded("score"), reason: sqlExcluded("reason"), profileKey: sqlExcluded("profile_key"), model: sqlExcluded("model"), ratedAt: sqlExcluded("rated_at") },
        });
      }
      st.done += batch.length;
    }
  } catch (e) {
    st.error = e instanceof LlmError ? e.message : e instanceof Error ? e.message : "Rating failed";
    console.error("[kestrel] AI rating", st.error);
  } finally {
    st.running = false;
    st.finishedAt = Date.now();
  }
  return st;
}

const sqlExcluded = (col: string) => sql.raw(`excluded.${col}`);

/** Forget this account's ratings (they are made again from scratch). */
export async function clearRatings(userId: string, jobIds?: string[]): Promise<void> {
  const db = await getDb();
  await db.delete(schema.jobRatings).where(jobIds?.length ? and(eq(schema.jobRatings.userId, userId), inArray(schema.jobRatings.jobId, jobIds)) : eq(schema.jobRatings.userId, userId));
}
