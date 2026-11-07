import { beforeAll, describe, expect, it } from "vitest";
import { emptyProfile } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";
const { getDb, schema } = await import("@/lib/db");
const { autopilotSettings, DEFAULT_GUARD } = await import("@/lib/db/schema");
const { guardCheck, pastFor, roleKey } = await import("@/lib/guardrails");

const now = new Date("2026-10-25T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 864e5);
const job = (id: string, company: string, title: string) => ({ id, company, title, source: "greenhouse" });

describe("reputation rules", () => {
  it("knows a role reposted under another title spelling", () => {
    expect(roleKey("Senior Product Manager (Payments) - Atlanta, GA")).toBe(roleKey("Senior Product Manager, Payments"));
    expect(roleKey("Senior Product Manager, Payments · R-123456")).toBe(roleKey("Senior Product Manager Payments"));
    expect(roleKey("Product Manager, Payments")).not.toBe(roleKey("Senior Product Manager, Payments"));
  });

  it("never applies to the same role at the same employer twice within the window", () => {
    const past = [{ jobId: "gh:1", company: "Stripe, Inc.", title: "Senior PM, Payments", at: daysAgo(40), what: "applied" as const }];
    expect(guardCheck(job("gh:2", "Stripe", "Senior PM (Payments)"), 90, past, DEFAULT_GUARD, now)).toMatch(/applied to this role at Stripe 40 days ago/);
    expect(guardCheck(job("gh:2", "Stripe", "Senior PM (Payments)"), 90, past, { ...DEFAULT_GUARD, reapplyDays: 30 }, now)).toBeNull();
    expect(guardCheck(job("gh:1", "Stripe", "Senior PM, Payments"), 90, past, DEFAULT_GUARD, now)).toMatch(/already applied to this posting/);
  });

  it("limits applications to one employer", () => {
    const past = [1, 2, 3].map((n) => ({ jobId: `gh:${n}`, company: "Acme", title: `Role ${n}`, at: daysAgo(n * 5), what: "applied" as const }));
    expect(guardCheck(job("gh:9", "Acme Inc", "Role 9"), 90, past, DEFAULT_GUARD, now)).toMatch(/3 applications to Acme Inc in the last 30 days/);
    expect(guardCheck(job("gh:9", "Acme", "Role 9"), 90, past, { ...DEFAULT_GUARD, perCompany: 0 }, now)).toBeNull();
    expect(guardCheck(job("gh:9", "Acme", "Role 9"), 90, past.slice(0, 2), DEFAULT_GUARD, now)).toBeNull();
  });

  it("skips weak fits, and never holds back the practice employer", () => {
    expect(guardCheck(job("gh:5", "X", "PM"), 40, [], DEFAULT_GUARD, now)).toMatch(/Fit score 40 is under your minimum of 55/);
    expect(guardCheck(job("gh:5", "X", "PM"), 40, [], { ...DEFAULT_GUARD, minFit: 0 }, now)).toBeNull();
    expect(guardCheck({ ...job("practice:a", "Acme", "PM"), source: "practice" }, 1, [], DEFAULT_GUARD, now)).toBeNull();
  });

  it("reads the history from applications and from Autopilot's runs, but not from what is merely queued", async () => {
    const db = await getDb();
    const [u] = await db.insert(schema.users).values({ email: "g@example.com", passwordHash: "x", profile: emptyProfile(), families: [], autopilot: autopilotSettings(undefined) }).returning();
    await db.insert(schema.applications).values([
      { userId: u.id, jobId: "gh:a", url: "u1", title: "PM", company: "Acme", status: "applied", appliedAt: new Date() },
      { userId: u.id, jobId: "gh:s", url: "u2", title: "PM 2", company: "Acme", status: "saved" },
    ]);
    await db.insert(schema.autopilotRuns).values([
      { userId: u.id, jobId: "gh:b", url: "u3", title: "PM 3", company: "Acme", state: "submitted" },
      { userId: u.id, jobId: "gh:c", url: "u4", title: "PM 4", company: "Acme", state: "ready" },
      { userId: u.id, jobId: "gh:d", url: "u5", title: "PM 5", company: "Acme", state: "queued" },
    ]);
    const past = await pastFor(u.id);
    expect(past.map((p) => p.jobId).sort()).toEqual(["gh:a", "gh:b", "gh:c"]);
    expect(guardCheck(job("gh:d", "Acme", "PM 5"), 90, past, DEFAULT_GUARD)).toMatch(/3 applications to Acme/);
  });
});

beforeAll(async () => { await getDb(); });
