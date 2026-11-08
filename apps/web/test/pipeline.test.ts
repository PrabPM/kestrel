import { beforeAll, describe, expect, it, vi } from "vitest";
import { ProfileSchema, emptyProfile } from "@kestrel/shared";

/**
 * Discovery → refresh → feed → Autopilot, on a real (in-memory) Postgres with the app's own migrations.
 * The employer boards are stood in for: "ok-…" boards list postings, "empty-…" list none, "broken-…" fail.
 */
process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";

const posting = (source: string, board: string, n: number, title: string, company = board) => ({
  id: `${source}:${board}:${n}`, source, board, company, title, family: /product/i.test(title) ? "product" : /market/i.test(title) ? "marketing" : "engineering", level: 2,
  location: "Remote, US", remote: true, department: "", url: `https://example.test/${board}/${n}`, applyUrl: `https://example.test/${board}/${n}/apply`,
  description: "We want product sense, SQL, A/B testing and LLM experience.", compensation: "", postedAt: new Date(),
});
const calls: string[] = [];
const fake = (source: string) => async (board: string) => {
  calls.push(`${source}:${board}`);
  if (board.startsWith("broken")) throw new Error("503 from example.test");
  if (board.startsWith("empty")) return [];
  return [posting(source, board, 1, "AI Product Manager"), posting(source, board, 2, "Product Marketing Manager")];
};
vi.mock("@/lib/jobs/sources", async (orig) => {
  const real = await orig<typeof import("@/lib/jobs/sources")>();
  const FETCHERS = Object.fromEntries(Object.keys(real.FETCHERS).map((s) => [s, fake(s)]));
  const BOARDS = Object.fromEntries(Object.keys(real.BOARDS).map((s) => [s, [] as string[]]));
  Object.assign(BOARDS, { greenhouse: ["ok-alpha", "empty-beta"], workday: ["ok-gamma.wd5/External"], icims: ["broken-delta"] });
  return { ...real, FETCHERS, BOARDS, PRACTICE_JOBS: [] };
});

// The extension's routes, with the user picked by a header instead of a bearer token.
let currentUserId = "";
vi.mock("@/lib/ext", async () => {
  const { getDb, schema } = await import("@/lib/db");
  const { autopilotSettings } = await import("@/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
  return {
    HttpError,
    ext: (handler: (user: unknown, req: Request) => Promise<unknown>) => async (req: Request) => {
      const db = await getDb();
      const [u] = await db.select().from(schema.users).where(eq(schema.users.id, currentUserId));
      return Response.json(await handler({ ...u, profile: ProfileSchema.parse(u.profile), autopilot: autopilotSettings(u.autopilot) }, req));
    },
  };
});

const { getDb, schema } = await import("@/lib/db");
const { eq, and } = await import("drizzle-orm");
const { boardsToRead, discoverFromCrawl, discoverFromLists, learnFromUrls, registerBoards, seedBoards } = await import("@/lib/jobs/discovery");
const { ingest } = await import("@/lib/jobs/ingest");
const { feed, jobFeatures, tasteOf } = await import("@/lib/queries");
const { autopilotSettings } = await import("@/lib/db/schema");

async function makeUser(over: Record<string, unknown> = {}) {
  const db = await getDb();
  const profile = { ...emptyProfile(), basics: { ...emptyProfile().basics, firstName: "Maya", email: "maya@example.com" }, preferences: { ...emptyProfile().preferences, titles: ["AI Product Manager"] }, extras: { ...emptyProfile().extras, yearsExperience: 4 }, skills: ["SQL", "A/B testing", "LLM", "Product sense", "Python"],
    experience: [{ company: "Northwind", title: "Product Manager", location: "", startDate: "2021-01", endDate: "", current: true, bullets: ["Shipped an LLM assistant; ran A/B tests in SQL"] }] };
  const [u] = await db.insert(schema.users).values({ email: `u${Math.random()}@example.com`, passwordHash: "x", profile, families: [], autopilot: autopilotSettings(over.autopilot as never) }).returning();
  return { ...u, profile: ProfileSchema.parse(u.profile), autopilot: autopilotSettings(u.autopilot) };
}
const board = async (source: string, b: string) => (await (await getDb()).select().from(schema.boards).where(and(eq(schema.boards.source, source as never), eq(schema.boards.board, b))))[0];

beforeAll(async () => { await getDb(); });

describe("the board registry", () => {
  it("starts from the seed list, and the same employer spelled another way is one board", async () => {
    expect(await seedBoards()).toBe(4);
    expect(await seedBoards()).toBe(0);
    expect(await registerBoards([{ source: "greenhouse", board: "OK-ALPHA" }, { source: "lever", board: "newco" }], "seen")).toBe(1);
    expect((await board("lever", "newco"))?.origin).toBe("seen");
  });

  it("learns a board from an address the candidate used", async () => {
    expect(await learnFromUrls(["https://jobs.ashbyhq.com/ok-learned/abc", "https://www.example.com/careers"])).toBe(1);
    expect((await board("ashby", "ok-learned"))?.status).toBe("new");
  });
});

describe("refreshing every board", () => {
  it("reads every known board, records what each gave, and keeps postings", async () => {
    calls.length = 0;
    const r = await ingest();
    expect(new Set(calls)).toEqual(new Set(["greenhouse:ok-alpha", "greenhouse:empty-beta", "workday:ok-gamma.wd5/External", "icims:broken-delta", "lever:newco", "ashby:ok-learned"]));
    expect(r.boards).toBe(6);
    expect(r.failed.map((f) => f.board)).toEqual(["icims:broken-delta"]);
    expect([(await board("greenhouse", "ok-alpha"))?.status, (await board("greenhouse", "ok-alpha"))?.postings, (await board("greenhouse", "empty-beta"))?.status, (await board("icims", "broken-delta"))?.status])
      .toEqual(["ok", 2, "empty", "failing"]);
    const n = (await (await getDb()).select().from(schema.jobs)).length;
    expect(n).toBe(8); // four boards with two postings each
  });

  it("sets a board aside after three failures in a row, and tries it again a week later", async () => {
    await ingest();
    await ingest();
    expect((await board("icims", "broken-delta"))?.status).toBe("dead");
    expect((await boardsToRead()).some((b) => b.board === "broken-delta")).toBe(false);
    expect((await boardsToRead(Date.now() + 8 * 864e5)).some((b) => b.board === "broken-delta")).toBe(true);
  });
});

describe("finding employers by platform", () => {
  it("reads every board named in a public list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([
      { url: "https://ok-list1.wd1.myworkdayjobs.com/en-US/Careers/job/X/Y_1" },
      { url: "https://careers-ok-list2.icims.com/jobs/1/x/job" },
      { url: "https://job-boards.greenhouse.io/ok-alpha/jobs/1" },
      { url: "https://www.linkedin.com/jobs/view/1" },
    ]))));
    const r = await discoverFromLists(["https://lists.test/a.json"]);
    vi.unstubAllGlobals();
    expect(r).toEqual({ found: 3, added: 2, failed: [] });
    expect((await board("workday", "ok-list1.wd1/Careers"))?.origin).toBe("list");
  });

  it("walks the Common Crawl index a page at a time, resumes where it stopped, and finishes", async () => {
    const pages: Record<string, number> = {};
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const u = new URL(input);
      if (u.pathname === "/collinfo.json") return new Response(JSON.stringify([{ id: "CC-MAIN-2026-40" }, { id: "CC-MAIN-2026-33" }]));
      const pattern = u.searchParams.get("url")!;
      if (u.searchParams.get("showNumPages")) return new Response(JSON.stringify({ pages: pattern === "*.myworkdayjobs.com" ? 2 : 0, pageSize: 5 }));
      const page = Number(u.searchParams.get("page"));
      pages[`${pattern}#${page}`] = (pages[`${pattern}#${page}`] ?? 0) + 1;
      return new Response(`{"url": "https://ok-crawl${page}.wd3.myworkdayjobs.com/External/job/A/B_1"}\n{"url": "https://ok-crawl${page}.wd3.myworkdayjobs.com/External"}\n`);
    }));
    const first = await discoverFromCrawl({ maxRequests: 2, pause: 0 });
    expect(first).toMatchObject({ collection: "CC-MAIN-2026-40", found: 1, added: 1 });
    expect(first.remaining).toBeGreaterThan(0);
    const rest = await discoverFromCrawl({ pause: 0 });
    expect(rest.remaining).toBe(0);
    const again = await discoverFromCrawl({ pause: 0 });
    vi.unstubAllGlobals();
    expect(again.requests).toBe(0); // every pattern of this month's index is done
    expect(pages).toEqual({ "*.myworkdayjobs.com#0": 1, "*.myworkdayjobs.com#1": 1 }); // each page read once, across runs
    expect((await board("workday", "ok-crawl0.wd3/External"))?.origin).toBe("crawl");
    expect((await board("workday", "ok-crawl1.wd3/External"))?.origin).toBe("crawl");
  });

  it("what discovery found is read on the next refresh", async () => {
    calls.length = 0;
    await ingest();
    expect(calls).toEqual(expect.arrayContaining(["workday:ok-list1.wd1/Careers", "icims:careers-ok-list2", "workday:ok-crawl0.wd3/External", "workday:ok-crawl1.wd3/External"]));
  });
});

describe("learning from ratings, in the feed", () => {
  it("rated-up kinds rise, a passed-on posting leaves the feed, and the reasons say so", async () => {
    const user = await makeUser();
    const db = await getDb();
    const before = await feed(user);
    const pm = before.jobs.filter((s) => s.job.title === "AI Product Manager");
    const pmm = before.jobs.filter((s) => s.job.title === "Product Marketing Manager");
    expect(pm.length).toBeGreaterThan(3);
    const rate = async (s: (typeof before.jobs)[number], vote: number) => db.insert(schema.jobFeedback).values({ userId: user.id, jobId: s.job.id, vote, features: jobFeatures(s.job, s.pre) });
    await rate(pm[0], 1); await rate(pm[1], 1); await rate(pmm[0], -1); await rate(pmm[1], -1);
    const taste = await tasteOf(user.id);
    expect(taste.model.signals).toBe(4);
    const after = await feed(user);
    const scoreOf = (list: typeof before.jobs, id: string) => list.find((s) => s.job.id === id)?.fit.score;
    // Unrated postings of each kind move: up for the product role, down for the marketing one.
    expect(scoreOf(after.jobs, pm[2].job.id)!).toBeGreaterThan(scoreOf(before.jobs, pm[2].job.id)!);
    expect(scoreOf(after.jobs, pmm[2].job.id)!).toBeLessThan(scoreOf(before.jobs, pmm[2].job.id)!);
    expect(after.jobs.find((s) => s.job.id === pm[2].job.id)!.fit.reasons.join(" ")).toMatch(/rated up/);
    // "Not for me" removes that posting; "More like this" keeps its rating visible.
    expect(after.jobs.some((s) => s.job.id === pmm[0].job.id)).toBe(false);
    expect(after.jobs.find((s) => s.job.id === pm[0].job.id)?.vote).toBe(1);
  });
});

describe("Autopilot: hybrid and the schedule", () => {
  it("submits every posting, whatever the mode or score", async () => {
    const user = await makeUser({ autopilot: { mode: "hybrid", hybridMin: 50 } });
    currentUserId = user.id;
    const db = await getDb();
    const { POST: next } = await import("@/app/api/ext/autopilot/next/route");
    const { feed: f } = await import("@/lib/queries");
    const list = (await f(user)).jobs;
    const high = list.find((s) => s.job.title === "AI Product Manager")!;
    const low = [...list].reverse().find((s) => s.fit.score < high.fit.score)!;
    expect(high.fit.score).toBeGreaterThan(low.fit.score);
    await db.update(schema.users).set({ autopilot: autopilotSettings({ mode: "hybrid", hybridMin: high.fit.score } as never) }).where(eq(schema.users.id, user.id));
    for (const s of [high, low]) await db.insert(schema.autopilotRuns).values({ userId: user.id, jobId: s.job.id, url: s.job.applyUrl, title: s.job.title, company: s.job.company });
    const ask = async () => (await (await next(new Request("http://app.test/api/ext/autopilot/next", { method: "POST" }), undefined as never)).json()) as { run: { jobId: string }; settings: { mode: string; holdReason?: string; score: number } };
    const a = await ask();
    const b = await ask();
    const byJob = Object.fromEntries([a, b].map((x) => [x.run.jobId, x.settings]));
    expect(byJob[high.job.id]).toMatchObject({ mode: "auto", score: high.fit.score });
    expect(byJob[low.job.id]).toMatchObject({ mode: "auto", score: low.fit.score });
    expect(byJob[low.job.id].holdReason).toBeUndefined();
  });

  it("several at once: a run still being worked on is not lost, and a busy kind of site is passed over", async () => {
    // The extension's lanes (owner, 8 Nov 2026: "can we deploy multiple agents to speed up the process").
    const user = await makeUser();
    currentUserId = user.id;
    const db = await getDb();
    const R = schema.autopilotRuns;
    const { POST: next } = await import("@/app/api/ext/autopilot/next/route");
    const jobs = (await feed(user)).jobs.slice(0, 3);
    expect(jobs.length).toBe(3);
    const old = new Date(Date.now() - 20 * 60_000);
    const [slow] = await db.insert(R).values({ userId: user.id, jobId: jobs[0].job.id, url: "https://acme.wd5.myworkdayjobs.com/en-US/External/job/1", title: "Slow", company: "Acme", state: "running", createdAt: old, updatedAt: old }).returning();
    await db.insert(R).values({ userId: user.id, jobId: jobs[1].job.id, url: "https://beta.wd1.myworkdayjobs.com/en-US/Careers/job/2", title: "Workday one", company: "Beta", createdAt: new Date(Date.now() - 60_000) });
    await db.insert(R).values({ userId: user.id, jobId: jobs[2].job.id, url: "https://job-boards.greenhouse.io/gamma/jobs/3", title: "Greenhouse one", company: "Gamma" });
    const ask = async (body: unknown) => (await (await next(new Request("http://app.test/api/ext/autopilot/next", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), undefined as never)).json()) as { run: { id: string; title: string } | null; waiting?: boolean };
    const a = await ask({ busy: [slow.id], avoid: ["myworkdayjobs.com"] });
    expect(a.run?.title).toBe("Greenhouse one"); // the older Workday posting was passed over…
    const [still] = await db.select().from(R).where(eq(R.id, slow.id));
    expect(still.state).toBe("running"); // …and the slow one, still being worked on, was not written off
    const b = await ask({ busy: [slow.id, a.run!.id], avoid: ["myworkdayjobs.com"] });
    expect(b).toMatchObject({ run: null, waiting: true }); // more in the queue, none for that lane
    const c = await ask({ busy: [slow.id, a.run!.id], only: ["myworkdayjobs.com"] });
    expect(c.run?.title).toBe("Workday one");
    // Without `busy` (an older extension, one at a time) a run silent for ten minutes is lost, as before.
    await ask({});
    const [lost] = await db.select().from(R).where(eq(R.id, slow.id));
    expect(lost.state).toBe("failed");
  });

  it("the daily run is due once, at the set time, and queues the best new matches", async () => {
    const user = await makeUser({ autopilot: { schedule: { enabled: true, time: "09:00", count: 3 } } });
    currentUserId = user.id;
    const { POST: scheduled } = await import("@/app/api/ext/autopilot/scheduled/route");
    const ask = async (today: string, now: string) => (await (await scheduled(new Request("http://app.test/api/ext/autopilot/scheduled", { method: "POST", body: JSON.stringify({ today, now }) }), undefined as never)).json()) as { due: boolean; queued: number };
    expect(await ask("2026-10-24", "08:30")).toEqual({ due: false, queued: 0 });
    const run = await ask("2026-10-24", "09:02");
    expect(run.due).toBe(true);
    expect(run.queued).toBeGreaterThan(0);
    expect(run.queued).toBeLessThanOrEqual(3);
    expect(await ask("2026-10-24", "15:00")).toEqual({ due: false, queued: 0 });
    const db = await getDb();
    const queued = await db.select().from(schema.autopilotRuns).where(eq(schema.autopilotRuns.userId, user.id));
    expect(queued.length).toBe(run.queued);
    expect((await ask("2026-10-25", "09:00")).due).toBe(true);
  });
});
