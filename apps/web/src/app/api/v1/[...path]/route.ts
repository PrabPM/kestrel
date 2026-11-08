import { eq } from "drizzle-orm";
import { APPLICATION_STATUSES, ProfileSchema, type ApplicationStatus } from "@kestrel/shared";
import { getDb, schema } from "@/lib/db";
import { enqueue } from "@/lib/autopilot";
import { ext, HttpError } from "@/lib/ext";
import { discover } from "@/lib/jobs/discovery";
import { ingestProgress, startIngest } from "@/lib/jobs/ingest";
import { applicationsOf, requestStart, retryRuns, runsOf, setStatus, setVote } from "@/lib/ops";
import { outcomeStats } from "@/lib/outcomes";
import { feed, jobById, type ScoredJob } from "@/lib/queries";
import { CodeError, codeInbox, pushCode } from "@/lib/codes";
import { reliability } from "@/lib/reliability";

/**
 * Kestrel's public API, for the command line, the MCP server (packages/cli) and scripts. Bearer token from
 * the app's Connect page. Everything here is also in the app; see docs/api.md for the list.
 */
type Ctx = { params: Promise<{ path: string[] }> };

const role = (s: ScoredJob) => ({
  id: s.job.id, title: s.job.title, company: s.job.company, location: s.job.location, remote: s.job.remote,
  url: s.job.url, applyUrl: s.job.applyUrl, postedAt: s.job.postedAt, fit: s.fit.score, band: s.fit.band,
  ai: s.fit.ai ?? null, reasons: s.fit.reasons.slice(0, 4), flags: s.fit.flags, state: s.state || null, vote: s.vote,
});
const body = async (req: Request) => (await req.json().catch(() => ({}))) as Record<string, unknown>;

async function route(method: string, user: Parameters<Parameters<typeof ext>[0]>[0], req: Request, ctx: Ctx): Promise<unknown> {
  const [head, id, sub] = (await ctx.params).path;
  const url = new URL(req.url);
  const q = (k: string) => url.searchParams.get(k) ?? undefined;

  // Part of the profile, section by section ({ standing: { discharged: "no" } }): merged, checked as the Profile page's save is.
  if (head === "profile" && !id && method === "PATCH") {
    const patch = await body(req);
    const next: Record<string, unknown> = { ...user.profile };
    for (const [section, value] of Object.entries(patch)) {
      const cur = (user.profile as Record<string, unknown>)[section];
      if (cur === undefined) throw new HttpError(400, `No profile section "${section}"`);
      next[section] = value && typeof value === "object" && !Array.isArray(value) && cur && typeof cur === "object" && !Array.isArray(cur) ? { ...cur, ...value } : value;
    }
    const parsed = ProfileSchema.safeParse(next);
    if (!parsed.success) throw new HttpError(400, `Not a valid profile: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    const db = await getDb();
    await db.update(schema.users).set({ profile: parsed.data }).where(eq(schema.users.id, user.id));
    return { ok: true, sections: Object.keys(patch) };
  }
  if (method === "GET" && head === "me") return { email: user.email, name: user.name, plan: user.plan, autopilot: { mode: user.autopilot.mode, guard: user.autopilot.guard, schedule: user.autopilot.schedule } };

  // Verification codes (lib/codes.ts): an SMS or mail service, a script or an orchestrator hands Kestrel the code (or link) an
  // applicant site sent, and the extension enters it on that site's code step. GET lists what came in lately.
  if (head === "codes" && !id && method === "POST") {
    const b = await body(req);
    const str = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : undefined);
    try {
      return { ok: true, ...(await pushCode(user.id, { code: str("code"), link: str("link"), company: str("company"), host: str("host"), source: str("source"), receivedAt: typeof b.receivedAt === "number" ? b.receivedAt : undefined })) };
    } catch (e) {
      if (e instanceof CodeError) throw new HttpError(400, e.message);
      throw e;
    }
  }
  if (head === "codes" && !id && method === "GET") {
    const since = Number(q("since")) || Date.now() - 60 * 60_000;
    return { messages: (await codeInbox(user.id, since)).map(({ id: mid, receivedAt, from, subject }) => ({ id: mid, receivedAt, from, subject })) };
  }

  if (head === "roles" && !id && method === "GET") {
    // Up to 2000 per call: scoring the feed is the cost of every call, so a script reading a whole family pays it once.
    const limit = Math.min(2000, Math.max(1, Number(q("limit")) || 20));
    const offset = Math.max(0, Math.floor(Number(q("offset")) || 0));
    const { jobs, total } = await feed(user, { q: q("q"), family: q("family"), remote: q("remote") === "1", band: q("band") === "strong" || q("band") === "good" ? (q("band") as "strong" | "good") : undefined, fresh: q("fresh") === "1", open: q("open") === "1" });
    return { total, offset, roles: jobs.filter((s) => s.job.source !== "practice").slice(offset, offset + limit).map(role) };
  }
  if (head === "roles" && id && !sub && method === "GET") {
    const s = await jobById(user, id);
    if (!s) throw new HttpError(404, "No such role");
    return { ...role(s), description: s.job.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 6000), matched: s.fit.matched, missing: s.fit.missing };
  }
  if (head === "roles" && id && sub === "rate" && method === "POST") {
    const vote = String((await body(req)).vote);
    if (!["up", "down", "clear"].includes(vote)) throw new HttpError(400, "vote is up, down or clear");
    if (!(await setVote(user, id, vote as "up" | "down" | "clear"))) throw new HttpError(404, "No such role");
    return { ok: true };
  }

  if (head === "queue" && method === "POST") {
    const ids = ((await body(req)).ids as unknown[] | undefined)?.filter((x): x is string => typeof x === "string").slice(0, 50) ?? [];
    if (!ids.length) throw new HttpError(400, "ids: the roles to queue");
    // The reputation rules are applied when Autopilot opens each one (api/ext/autopilot/next), and it says why it skips any.
    return { queued: await enqueue(user.id, ids, user.profile.preferences.excludeCompanies) };
  }
  if (head === "autopilot" && !id && method === "GET") return { settings: user.autopilot, runs: await runsOf(user.id, { limit: Number(q("limit")) || undefined, detail: q("detail") === "1" }) };
  // Try again for several runs at once: what each run's own "Try again" does (actions.ts runAction), for the caller's runs only.
  if (head === "autopilot" && id === "retry" && method === "POST") {
    const ids = ((await body(req)).ids as unknown[] | undefined)?.map(String).filter(Boolean).slice(0, 500) ?? [];
    if (!ids.length) throw new HttpError(400, "Give ids: the runs to try again");
    return { queued: await retryRuns(user.id, ids) };
  }
  if (head === "autopilot" && id === "start" && method === "POST") {
    await requestStart(user);
    return { ok: true, note: "Autopilot starts in your browser within five minutes, if Chrome is open with the Kestrel extension connected." };
  }

  if (head === "applications" && !id && method === "GET") return { applications: await applicationsOf(user.id, q("status")) };
  if (head === "applications" && id && method === "PATCH") {
    const status = String((await body(req)).status) as ApplicationStatus;
    if (!APPLICATION_STATUSES.includes(status)) throw new HttpError(400, `status is one of ${APPLICATION_STATUSES.join(", ")}`);
    if (!(await setStatus(user.id, id, status))) throw new HttpError(404, "No such application");
    return { ok: true };
  }

  if (head === "insights" && method === "GET") {
    const [o, r] = await Promise.all([outcomeStats(user.id), reliability([user.id])]);
    return { outcomes: o, reliability: { total: r.total, sites: r.sites } };
  }
  if (head === "refresh" && method === "POST") {
    if ((await body(req)).discover) void discover().then(() => startIngest()).catch(() => {});
    else startIngest();
    return { started: true, progress: ingestProgress() };
  }
  throw new HttpError(404, `No such endpoint: ${method} /api/v1/${(await ctx.params).path.join("/")}`);
}

export const GET = ext<Ctx>((user, req, ctx) => route("GET", user, req, ctx));
export const POST = ext<Ctx>((user, req, ctx) => route("POST", user, req, ctx));
export const PATCH = ext<Ctx>((user, req, ctx) => route("PATCH", user, req, ctx));
