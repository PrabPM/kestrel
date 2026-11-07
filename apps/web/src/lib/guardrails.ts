import { and, eq, gte, ne } from "drizzle-orm";
import { sameCompany } from "@kestrel/shared";
import { getDb, schema } from "./db";
import type { AutopilotGuard } from "./db/schema";

/**
 * What keeps Autopilot from making the candidate look like a bot to an employer: never the same role twice,
 * only so many applications to one employer in a stretch of time, and nothing below a fit score. Checked when
 * a posting is queued and again when Autopilot is about to open it (the history may have changed in between).
 */

export interface Past { jobId: string | null; company: string; title: string; at: Date; what: "applied" | "started" }
export interface Candidate { id: string; company: string; title: string; source: string }

/** "Senior Product Manager (Payments) - Atlanta, GA · R-12345" and "Senior Product Manager, Payments" are one role. */
export function roleKey(title: string): string {
  return title.toLowerCase()
    .replace(/\(([^)]*)\)/g, " $1 ")
    .replace(/\b(req(uisition)?|job)?\s*(id|#|no\.?)?\s*[:#]?\s*[a-z]{0,3}-?\d{4,}\b/g, " ")
    .replace(/\s[-–—|·]\s.*$/, " ")
    .replace(/[^a-z0-9+]+/g, " ")
    .replace(/\b(remote|hybrid|onsite|on site|usa|us|united states)\b/g, " ")
    .replace(/\s+/g, " ").trim();
}

/** Why this posting must not be applied to now, or null when it may. */
export function guardCheck(job: Candidate, score: number | null, past: Past[], g: AutopilotGuard, now = new Date()): string | null {
  if (job.source === "practice") return null;
  const day = 864e5;
  const sameRole = past.find((p) => p.jobId !== job.id && sameCompany(p.company, job.company) && roleKey(p.title) === roleKey(job.title) && now.getTime() - p.at.getTime() < g.reapplyDays * day);
  if (past.some((p) => p.jobId === job.id && p.what === "applied")) return "You have already applied to this posting.";
  if (sameRole) return `You applied to this role at ${job.company} ${Math.round((now.getTime() - sameRole.at.getTime()) / day)} days ago (the same title, posted again). Kestrel waits ${g.reapplyDays} days before applying again.`;
  const recent = past.filter((p) => p.jobId !== job.id && sameCompany(p.company, job.company) && now.getTime() - p.at.getTime() < g.companyDays * day);
  if (g.perCompany > 0 && recent.length >= g.perCompany) return `${recent.length} applications to ${job.company} in the last ${g.companyDays} days already: your limit is ${g.perCompany}. More looks automated to their recruiters.`;
  if (g.minFit > 0 && score != null && score < g.minFit) return `Fit score ${score} is under your minimum of ${g.minFit}.`;
  return null;
}

/** Everything the candidate has applied to, or Autopilot has started on (filled, waiting for them), for the checks above. */
export async function pastFor(userId: string): Promise<Past[]> {
  const db = await getDb();
  const since = new Date(Date.now() - 400 * 864e5);
  const [apps, runs] = await Promise.all([
    db.select({ jobId: schema.applications.jobId, company: schema.applications.company, title: schema.applications.title, at: schema.applications.appliedAt, created: schema.applications.createdAt }).from(schema.applications)
      .where(and(eq(schema.applications.userId, userId), ne(schema.applications.status, "saved"), gte(schema.applications.createdAt, since))),
    db.select({ jobId: schema.autopilotRuns.jobId, company: schema.autopilotRuns.company, title: schema.autopilotRuns.title, state: schema.autopilotRuns.state, at: schema.autopilotRuns.updatedAt }).from(schema.autopilotRuns)
      .where(and(eq(schema.autopilotRuns.userId, userId), gte(schema.autopilotRuns.createdAt, since))),
  ]);
  return [
    ...apps.map((a): Past => ({ jobId: a.jobId, company: a.company, title: a.title, at: a.at ?? a.created, what: "applied" })),
    ...runs.filter((r) => r.state === "submitted").map((r): Past => ({ jobId: r.jobId, company: r.company, title: r.title, at: r.at, what: "applied" })),
    ...runs.filter((r) => ["running", "ready", "needs_you"].includes(r.state)).map((r): Past => ({ jobId: r.jobId, company: r.company, title: r.title, at: r.at, what: "started" })),
  ];
}
