import { and, eq } from "drizzle-orm";
import type { AgentStepRequest, AgentStepResponse } from "@kestrel/shared";
import { getDb, schema } from "@/lib/db";
import { agentFor, agentStep } from "@/lib/agent/harness";
import { broken, trip } from "@/lib/agent/breaker";
import { ProviderError } from "@/lib/agent/providers";
import { ext, HttpError } from "@/lib/ext";
import { counted, remaining, spend } from "@/lib/plans";
import { hosted } from "@/lib/security";
import { closeTicket, failTicket, openTicket, takeTicket } from "@/lib/tickets";

/**
 * One step of the application agent (lib/agent/harness.ts). A step may take the model several turns, longer
 * than an extension's worker may hold a request: it is started here and, when not done within a moment, a
 * ticket is handed back (GET ?id=… until it is). Tickets and sessions live in the database, so any server
 * can answer the poll.
 */
export const POST = ext(async (user, req): Promise<AgentStepResponse> => {
  const body = (await req.json()) as AgentStepRequest;
  if (!body?.observation || !Array.isArray(body.observation.fields)) throw new HttpError(400, "No page to work on");
  const who = agentFor(user);
  if ("error" in who) throw new HttpError(403, who.error);
  if (hosted() && !user.emailVerifiedAt) throw new HttpError(403, "Confirm your email first: the link is in your inbox.");
  const down = broken(user.id);
  if (down) throw new HttpError(503, down);
  // The plan's allowance counts applications: every page and step of one application is one.
  const application = (body.application || body.job?.url || "").slice(0, 300);
  if (!body.session && !(await counted(user, "agent", application))) {
    const left = await remaining(user, "agent");
    if (left !== null && left <= 0) throw new HttpError(402, "This week's agent applications on the free plan are used up. The built-in filler and drafter still run; Pro has no weekly limit.");
    await spend(user, "agent", 1, application);
  }

  const aliases = (Array.isArray(body.job?.aliases) ? body.job.aliases : []).filter((a): a is string => typeof a === "string" && !!a.trim()).map((a) => a.trim().slice(0, 120)).slice(0, 6);
  body.job = { ...body.job, aliases };
  if (application.startsWith("run:")) {
    const db = await getDb();
    const [row] = await db.select({ title: schema.jobs.title, company: schema.jobs.company, description: schema.jobs.description, location: schema.jobs.location })
      .from(schema.autopilotRuns).innerJoin(schema.jobs, eq(schema.jobs.id, schema.autopilotRuns.jobId))
      .where(and(eq(schema.autopilotRuns.id, application.slice(4)), eq(schema.autopilotRuns.userId, user.id))).limit(1).catch(() => []);
    // The queue's name for the employer is one of its names, whatever the page calls it: answers the candidate saved
    // for this run are kept under it (Evercommerce, whose page says "EverCommerce Solutions Inc.", 8 Nov 2026).
    if (row?.company && row.company !== body.job.company && !aliases.includes(row.company)) aliases.push(row.company);
    // An application's own pages (Workday's /apply/…) rarely show the posting: an Autopilot run's job has it.
    if (!body.session && (body.job.description ?? "").trim().length < 200 && row?.description) body.job = { ...body.job, title: body.job.title || row.title, company: body.job.company || row.company, description: row.description };
    if (!body.job.location?.trim() && row?.location) body.job = { ...body.job, location: row.location };
  }
  // The fields still open first: on a long page (a Workday review step) the cut at 120 must not fall on them.
  const fields = [...body.observation.fields].sort((a, b) => Number(["filled", "kept"].includes(a.status)) - Number(["filled", "kept"].includes(b.status)))
    .slice(0, 120).map((f) => (f.options && f.options.length > 400 ? { ...f, options: f.options.slice(0, 400), optionCount: Math.max(f.optionCount ?? 0, f.options.length) } : f));
  const earlier = Array.isArray(body.observation.earlier) ? body.observation.earlier.slice(0, 40).map((e) => ({ label: String(e?.label ?? "").slice(0, 120), value: String(e?.value ?? "").slice(0, 80) })) : undefined;
  const work = agentStep(user, { ...body, observation: { ...body.observation, fields, earlier, blocked: body.observation.blocked?.slice(0, 300) } }, who);
  const quick = await Promise.race([work.then((r) => ({ r }), (e: unknown) => ({ e })), new Promise<null>((r) => setTimeout(() => r(null), 2000))]);
  const why = (e: unknown) => (e instanceof ProviderError || e instanceof HttpError ? e.message : "The agent failed");
  if (quick && "r" in quick) return quick.r;
  if (quick && "e" in quick) { trip(user.id, quick.e); if (!(quick.e instanceof ProviderError)) console.error("[agent]", quick.e); throw new HttpError(502, why(quick.e)); }
  const id = await openTicket(user.id, "agent");
  work.then((out) => closeTicket(id, out), (e) => { trip(user.id, e); if (!(e instanceof ProviderError)) console.error("[agent]", e); return failTicket(id, why(e)); }).catch(() => {});
  return { session: body.session ?? "", actions: [], done: false, pending: id };
});

export const GET = ext(async (user, req): Promise<AgentStepResponse> => {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const t = await takeTicket<AgentStepResponse>(id, user.id);
  if (t.state === "missing") throw new HttpError(404, "No such agent step. Start again.");
  if (t.state === "failed") throw new HttpError(t.status, t.error);
  if (t.state === "pending") return { session: "", actions: [], done: false, pending: id };
  return t.result;
});
