import { and, eq } from "drizzle-orm";
import type { FillStats } from "@kestrel/shared";
import { logApplication } from "@/lib/applications";
import { getDb, schema } from "@/lib/db";
import { ext, HttpError } from "@/lib/ext";
import { atsOf, sanitizeCapture } from "@/lib/reliability";

const STATES = ["submitted", "ready", "needs_you", "failed", "skipped", "queued"] as const;

/** The extension reports how a run ended, with the fill report as its receipt. */
export const POST = ext(async (user, req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = (await req.json()) as { state: (typeof STATES)[number]; reason?: string; receipt?: { stats?: FillStats; ats?: string }; url?: string; stop?: string; steps?: number; capture?: unknown };
  if (!STATES.includes(body.state)) throw new HttpError(400, "Unknown state");
  const db = await getDb();
  const R = schema.autopilotRuns;
  const [run] = await db.select().from(R).where(and(eq(R.id, id), eq(R.userId, user.id))).limit(1);
  if (!run) throw new HttpError(404, "No such run");
  const ats = (typeof body.receipt?.ats === "string" && body.receipt.ats !== "generic" ? body.receipt.ats : "") || atsOf(body.url || run.url);
  await db.update(R).set({
    state: body.state, reason: (body.reason ?? "").slice(0, 500), receipt: body.receipt ?? run.receipt, updatedAt: new Date(),
    ats, stop: typeof body.stop === "string" ? body.stop.slice(0, 40) : body.state, steps: Math.max(0, Math.min(50, Number(body.steps) || 0)),
    capture: body.state === "submitted" ? null : sanitizeCapture(body.capture),
  }).where(eq(R.id, id));
  if (body.state === "submitted") {
    await logApplication({ userId: user.id, jobId: run.jobId, url: body.url || run.url, title: run.title, company: run.company, ats: body.receipt?.ats, status: "applied", via: "autopilot", stats: body.receipt?.stats });
  }
  return { ok: true };
});
