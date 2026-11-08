import { and, desc, eq, inArray, notInArray } from "drizzle-orm";
import { APPLICATION_STATUSES, type ApplicationStatus } from "@kestrel/shared";
import type { User } from "./auth";
import { getDb, schema } from "./db";
import { jobById, jobFeatures } from "./queries";

/**
 * What the app's pages, the public API (/api/v1), the command line and the MCP server do to an account, in one
 * place, so each does it the same way.
 */

export async function setVote(user: User, jobId: string, how: "up" | "down" | "clear"): Promise<boolean> {
  const db = await getDb();
  if (how === "clear") {
    await db.delete(schema.jobFeedback).where(and(eq(schema.jobFeedback.userId, user.id), eq(schema.jobFeedback.jobId, jobId)));
    return true;
  }
  const hit = await jobById(user, jobId);
  if (!hit) return false;
  const vote = how === "down" ? -1 : 1;
  await db.insert(schema.jobFeedback).values({ userId: user.id, jobId, vote, features: jobFeatures(hit.job, hit.pre) })
    .onConflictDoUpdate({ target: [schema.jobFeedback.userId, schema.jobFeedback.jobId], set: { vote, createdAt: new Date() } });
  return true;
}

export async function setStatus(userId: string, id: string, status: ApplicationStatus): Promise<boolean> {
  if (!APPLICATION_STATUSES.includes(status)) return false;
  const db = await getDb();
  const [app] = await db.select().from(schema.applications).where(and(eq(schema.applications.id, id), eq(schema.applications.userId, userId))).limit(1);
  if (!app) return false;
  await db.update(schema.applications).set({ status, updatedAt: new Date(), ...(status === "applied" && !app.appliedAt ? { appliedAt: new Date() } : {}) }).where(eq(schema.applications.id, id));
  return true;
}

export async function applicationsOf(userId: string, status?: string) {
  const db = await getDb();
  const rows = await db.select().from(schema.applications).where(and(eq(schema.applications.userId, userId), status ? eq(schema.applications.status, status as ApplicationStatus) : undefined)).orderBy(desc(schema.applications.updatedAt)).limit(500);
  return rows.map((a) => ({ id: a.id, jobId: a.jobId, title: a.title, company: a.company, status: a.status, via: a.via, url: a.url, appliedAt: a.appliedAt, updatedAt: a.updatedAt }));
}

/**
 * The person's Autopilot runs, newest first: 100 by default, up to 1000. `detail` adds what each run left behind (the
 * receipt's tallies and, for one that did not go through, the form as Kestrel saw it), for looking over a large run.
 */
/** Puts finished runs back in the queue, as each run's "Try again" does. Only the user's own; never one that was submitted. */
export async function retryRuns(userId: string, ids: string[]): Promise<number> {
  const db = await getDb();
  const done = await db.update(schema.autopilotRuns).set({ state: "queued", reason: "", updatedAt: new Date() })
    .where(and(eq(schema.autopilotRuns.userId, userId), inArray(schema.autopilotRuns.id, ids), notInArray(schema.autopilotRuns.state, ["submitted", "queued", "running"])))
    .returning({ id: schema.autopilotRuns.id });
  return done.length;
}

export async function runsOf(userId: string, opts: { limit?: number; detail?: boolean } = {}) {
  const db = await getDb();
  const limit = Math.min(1000, Math.max(1, Math.floor(opts.limit ?? 100)));
  const rows = await db.select().from(schema.autopilotRuns).where(eq(schema.autopilotRuns.userId, userId)).orderBy(desc(schema.autopilotRuns.updatedAt)).limit(limit);
  return rows.map((r) => ({
    id: r.id, jobId: r.jobId, title: r.title, company: r.company, state: r.state, stop: r.stop, reason: r.reason, updatedAt: r.updatedAt,
    ...(opts.detail ? { url: r.url, stats: (r.receipt as { stats?: unknown } | null)?.stats ?? null, capture: r.capture ?? null } : {}),
  }));
}

/** Asks the candidate's browser to start Autopilot: the extension checks every five minutes (api/ext/autopilot/scheduled). */
export async function requestStart(user: User): Promise<void> {
  const db = await getDb();
  await db.update(schema.users).set({ autopilot: { ...user.autopilot, schedule: { ...user.autopilot.schedule, startRequested: true } } }).where(eq(schema.users.id, user.id));
}
