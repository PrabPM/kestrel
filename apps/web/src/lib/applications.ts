import { and, eq, or } from "drizzle-orm";
import type { FillStats } from "@kestrel/shared";
import { getDb, schema } from "./db";
import { learnFromUrls } from "./jobs/discovery";

interface LogInput {
  userId: string;
  url: string;
  title: string;
  company?: string;
  location?: string;
  ats?: string;
  status: "saved" | "applied";
  via: "extension" | "autopilot" | "manual";
  stats?: FillStats | null;
  jobId?: string | null;
}

/** One tracker row per job per person: re-logging the same URL updates it instead of duplicating. */
export async function logApplication(input: LogInput): Promise<string> {
  const db = await getDb();
  const url = input.url.split("#")[0];
  // An employer board Kestrel did not know yet is now known: its other postings join the feed on the next refresh.
  void learnFromUrls([url]).catch(() => {});
  let jobId = input.jobId ?? null;
  if (!jobId) {
    const [job] = await db.select({ id: schema.jobs.id }).from(schema.jobs).where(or(eq(schema.jobs.applyUrl, url), eq(schema.jobs.url, url))).limit(1);
    jobId = job?.id ?? null;
  }
  const [existing] = await db
    .select()
    .from(schema.applications)
    .where(and(eq(schema.applications.userId, input.userId), jobId ? or(eq(schema.applications.url, url), eq(schema.applications.jobId, jobId)) : eq(schema.applications.url, url)))
    .limit(1);
  const now = new Date();
  if (existing) {
    // Never move an application backwards (an "interviewing" row stays that way if the page is revisited).
    const advance = existing.status === "saved" && input.status === "applied";
    await db.update(schema.applications).set({
      status: advance ? "applied" : existing.status, appliedAt: advance ? now : existing.appliedAt,
      stats: input.stats ?? existing.stats, via: advance ? input.via : existing.via, updatedAt: now,
    }).where(eq(schema.applications.id, existing.id));
    return existing.id;
  }
  const [row] = await db.insert(schema.applications).values({
    userId: input.userId, jobId, url, title: input.title.slice(0, 200) || "Untitled role", company: (input.company ?? "").slice(0, 120), location: (input.location ?? "").slice(0, 120),
    ats: input.ats ?? "", status: input.status, via: input.via, stats: input.stats ?? null, appliedAt: input.status === "applied" ? now : null,
  }).returning({ id: schema.applications.id });
  return row.id;
}
