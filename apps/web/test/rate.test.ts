import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ProfileSchema, emptyProfile } from "@kestrel/shared";

/** The model's rating of postings, on a real (in-memory) Postgres; the model itself is stood in for. */
process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";
process.env.KESTREL_LLM = "anthropic";
process.env.ANTHROPIC_API_KEY = "sk-ant-api03-test";
process.env.KESTREL_ANTHROPIC_FOR = "owner";
process.env.KESTREL_OWNER_EMAIL = "owner@example.com";

const asked: Array<{ user: string; effort?: string; model?: string }> = [];
let fail: Error | null = null;
vi.mock("@/lib/llm", async (orig) => {
  const real = await orig<typeof import("@/lib/llm")>();
  return {
    ...real,
    structured: async (req: { user: string; effort?: string; model?: string }) => {
      asked.push({ user: req.user, effort: req.effort, model: req.model });
      if (fail) throw fail;
      const ids = [...req.user.matchAll(/\{"id":"([^"]+)","title":"([^"]+)"/g)].map((m) => ({ id: m[1], title: m[2] }));
      return { ratings: ids.map((j) => ({ id: j.id, score: /AI Product/.test(j.title) ? 92 : /Marketing/.test(j.title) ? 15 : 50, reason: `Because ${j.title}` })) };
    },
  };
});

const { getDb, schema } = await import("@/lib/db");
const { eq } = await import("drizzle-orm");
const { feed, rateFeed } = await import("@/lib/queries");
const { withRating, candidateBrief, BLEND, rateProgress } = await import("@/lib/jobs/rate");
const { LlmError } = await import("@/lib/llm");
const { autopilotSettings } = await import("@/lib/db/schema");

const job = (n: number, title: string, source = "greenhouse") => ({
  id: `${source}:co${n}:${n}`, source: source as never, board: `co${n}`, company: `Company ${n}`, title, family: /market/i.test(title) ? "marketing" : "product", level: 2,
  location: "Remote, US", remote: true, department: "", url: `https://example.test/${n}`, applyUrl: `https://example.test/${n}/apply`,
  description: "<p>We want product sense, SQL, A/B testing and LLM experience.</p>", compensation: "", postedAt: new Date(), active: true,
});

async function makeUser(email: string) {
  const db = await getDb();
  const profile = { ...emptyProfile(), basics: { ...emptyProfile().basics, firstName: "Maya", email: "maya.private@example.com", phone: "+1 555 0100" }, preferences: { ...emptyProfile().preferences, titles: ["AI Product Manager"] }, extras: { ...emptyProfile().extras, yearsExperience: 4 }, skills: ["SQL", "A/B testing", "LLM"],
    experience: [{ company: "Northwind", title: "Product Manager", location: "", startDate: "2021-01", endDate: "", current: true, bullets: ["Shipped an LLM assistant"] }] };
  const [u] = await db.insert(schema.users).values({ email, passwordHash: "x", profile, families: [], onboarded: true, autopilot: autopilotSettings(undefined) }).returning();
  return { ...u, profile: ProfileSchema.parse(u.profile), autopilot: autopilotSettings(u.autopilot) };
}

beforeAll(async () => {
  const db = await getDb();
  await db.insert(schema.jobs).values([
    ...Array.from({ length: 14 }, (_, i) => job(i, i % 2 ? "Product Marketing Manager" : "AI Product Manager")),
    job(99, "Practice: AI Product Manager", "practice"),
  ]);
});
beforeEach(() => { asked.length = 0; fail = null; delete process.env.KESTREL_RATE_DAILY; });

describe("blending the model's rating into the fit", () => {
  it("weights the model, sets the band and puts its reason first", () => {
    const fit = { score: 40, band: "low" as const, matched: [], missing: [], reasons: ["rules"], flags: [] };
    const out = withRating(fit, { score: 90, reason: "Exact match" });
    expect(out.score).toBe(Math.round((1 - BLEND) * 40 + BLEND * 90));
    expect(out.band).toBe("strong");
    expect(out.reasons[0]).toBe("AI rating 90: Exact match");
    expect(withRating(fit, undefined)).toBe(fit);
  });

  it("never sends contact details", () => {
    const brief = candidateBrief(ProfileSchema.parse({ ...emptyProfile(), basics: { ...emptyProfile().basics, email: "a@b.c", phone: "555", firstName: "Maya" } }), []);
    expect(brief).not.toMatch(/a@b\.c|555|Maya/);
  });
});

describe("rating the feed", () => {
  it("rates every unrated posting in batches with Haiku at medium effort, skips practice, and re-ranks", async () => {
    const u = await makeUser("owner@example.com");
    const st = await rateFeed(u);
    expect(st.error).toBeUndefined();
    expect(st.total).toBe(14);
    expect(asked.length).toBe(2);
    expect(asked.every((a) => a.effort === "medium" && a.model === "claude-haiku-5-5")).toBe(true);
    expect(asked.some((a) => a.user.includes("practice:"))).toBe(false);
    expect(asked.some((a) => /maya\.private|555 0100/.test(a.user))).toBe(false);
    const rows = await (await getDb()).select().from(schema.jobRatings).where(eq(schema.jobRatings.userId, u.id));
    expect(rows.length).toBe(14);
    const { jobs } = await feed(u);
    const real = jobs.filter((s) => s.job.source !== "practice");
    expect(real[0].fit.ai?.score).toBe(92);
    expect(real.at(-1)!.fit.ai?.score).toBe(15);
    expect(real.findIndex((s) => /Marketing/.test(s.job.title))).toBeGreaterThan(real.filter((s) => /AI Product/.test(s.job.title)).length - 1);
    expect(rateProgress(u.id).running).toBe(false);
  });

  it("does not rate again until the profile changes, then does", async () => {
    const u = await makeUser("owner@example.com".replace("owner", "OWNER"));
    await rateFeed(u);
    asked.length = 0;
    expect((await rateFeed(u)).total).toBe(0);
    expect(asked.length).toBe(0);
    const changed = { ...u, profile: { ...u.profile, skills: [...u.profile.skills, "Kubernetes"] } };
    expect((await rateFeed(changed)).total).toBe(14);
  });

  it("keeps to the daily allowance", async () => {
    process.env.KESTREL_RATE_DAILY = "5";
    const u = await makeUser("Owner@Example.com");
    expect((await rateFeed(u)).total).toBe(5);
    expect((await rateFeed(u)).total).toBe(0);
  });

  it("stops and says why when the key is rejected, storing nothing", async () => {
    fail = new LlmError("ANTHROPIC_API_KEY was rejected");
    const u = await makeUser("owner@example.com ");
    const st = await rateFeed(u);
    expect(st.error).toBe("ANTHROPIC_API_KEY was rejected");
    expect(rateProgress(u.id).error).toBe("ANTHROPIC_API_KEY was rejected");
    expect((await (await getDb()).select().from(schema.jobRatings).where(eq(schema.jobRatings.userId, u.id))).length).toBe(0);
  });

  it("does nothing for an account without a model", async () => {
    const u = await makeUser("stranger@example.com");
    const st = await rateFeed(u);
    expect(st.total).toBe(0);
    expect(st.error).toMatch(/No AI model/);
    expect(asked.length).toBe(0);
  });
});
