import { describe, expect, it } from "vitest";
import { MAX_NUDGE, MIN_SIGNALS, features, learn, nudge } from "@/lib/jobs/feedback";
import { effectiveMode, scheduleDue } from "@/lib/autopilot";
import { DEFAULT_AUTOPILOT, autopilotSettings } from "@/lib/db/schema";

const job = (title: string, company: string, family = "product", extra: Partial<{ level: number; remote: boolean }> = {}) => ({ title, company, family, level: 2, remote: false, ...extra });
const fx = (title: string, company: string, family = "product", terms: string[] = [], extra = {}) => features(job(title, company, family, extra), terms);

describe("learning from ratings", () => {
  it("does nothing until there is enough to go on", () => {
    const m = learn([{ vote: 1, features: fx("AI Product Manager", "Stripe") }]);
    expect(MIN_SIGNALS).toBeGreaterThan(1);
    expect(nudge(m, fx("AI Product Manager", "Stripe"))).toEqual({ delta: 0, reasons: [] });
  });

  it("pulls up postings like the liked ones and pushes down those like the passed-on ones, and says why", () => {
    const m = learn([
      { vote: 1, features: fx("AI Product Manager", "Stripe", "product", ["LLM", "payments"]) },
      { vote: 1, features: fx("Product Manager, AI Platform", "Ramp", "product", ["LLM"]) },
      { vote: 1, features: fx("Senior AI Product Manager", "Plaid", "product", ["LLM", "payments"]) },
      { vote: -1, features: fx("Product Marketing Manager", "Acme", "marketing", ["campaigns"]) },
      { vote: -1, features: fx("Growth Marketing Lead", "Acme", "marketing", ["campaigns"]) },
    ]);
    const up = nudge(m, fx("AI Product Manager", "Brex", "product", ["LLM", "payments"]));
    const down = nudge(m, fx("Marketing Manager", "Acme", "marketing", ["campaigns"]));
    expect(up.delta).toBeGreaterThan(3);
    expect(down.delta).toBeLessThan(-3);
    expect(up.reasons.join(" ")).toMatch(/rated up: .*(kind of role|title|skills)/);
    expect(down.reasons.join(" ")).toMatch(/passed on: .*(employer \(acme\)|kind of role \(marketing\))/);
    // Something it has never seen is not moved.
    expect(nudge(m, fx("Nurse", "Hospital", "healthcare", ["triage"])).delta).toBe(0);
  });

  it("never moves a score by more than the cap, however one-sided the ratings", () => {
    const liked = Array.from({ length: 40 }, () => ({ vote: 1, features: fx("AI Product Manager", "Stripe", "product", ["LLM"], { remote: true }) }));
    expect(nudge(learn(liked), fx("AI Product Manager", "Stripe", "product", ["LLM"], { remote: true })).delta).toBe(MAX_NUDGE);
  });

  it("an interview counts for more than an application; mixed signals cancel out", () => {
    const a = learn([{ vote: 0.5, features: fx("PM", "A") }, { vote: 0.5, features: fx("PM", "A") }, { vote: 0.5, features: fx("PM", "A") }, { vote: 1.5, features: fx("PM", "A") }]);
    const b = learn([{ vote: 0.5, features: fx("PM", "A") }, { vote: 0.5, features: fx("PM", "A") }, { vote: 0.5, features: fx("PM", "A") }, { vote: 0.5, features: fx("PM", "A") }]);
    expect(a.weights.get("co:a")!.weight).toBeGreaterThan(b.weights.get("co:a")!.weight);
    const mixed = learn([{ vote: 1, features: fx("PM", "A") }, { vote: -1, features: fx("PM", "A") }, { vote: 1, features: fx("X", "B") }, { vote: -1, features: fx("Y", "C") }]);
    expect(mixed.weights.get("co:a")!.weight).toBe(0);
  });
});

describe("submit mode", () => {
  const s = { ...DEFAULT_AUTOPILOT, mode: "hybrid" as const, hybridMin: 75 };
  it("always submits: no review-and-press-Submit mode (owner's decision, 31 Oct 2026)", () => {
    for (const mode of ["review", "hybrid", "auto"] as const) {
      expect(effectiveMode({ ...s, mode }, 10)).toEqual({ mode: "auto" });
      expect(effectiveMode({ ...s, mode }, null)).toEqual({ mode: "auto" });
    }
  });
});

describe("scheduled runs", () => {
  const on = { enabled: true, time: "09:00", count: 10 };
  it("is due once a day, at or after the set time", () => {
    expect(scheduleDue(on, "2026-10-24", "08:59")).toBe(false);
    expect(scheduleDue(on, "2026-10-24", "09:00")).toBe(true);
    expect(scheduleDue(on, "2026-10-24", "17:30")).toBe(true);
    expect(scheduleDue({ ...on, lastRunOn: "2026-10-24" }, "2026-10-24", "17:30")).toBe(false);
    expect(scheduleDue({ ...on, lastRunOn: "2026-10-23" }, "2026-10-24", "09:05")).toBe(true);
  });
  it("never when switched off or asked with a malformed clock", () => {
    expect(scheduleDue({ ...on, enabled: false }, "2026-10-24", "10:00")).toBe(false);
    expect(scheduleDue(on, "24/10/2026", "10:00")).toBe(false);
    expect(scheduleDue(on, "2026-10-24", "10am")).toBe(false);
  });
  it("settings saved before these existed read back with their defaults", () => {
    const old = autopilotSettings({ mode: "auto", dailyCap: 5, acceptConsent: true, autoDraft: false } as never);
    expect(old).toMatchObject({ mode: "auto", dailyCap: 5, hybridMin: 75, schedule: { enabled: false, time: "09:00", count: 10 } });
  });
  it("there is no supervised fill: review mode, unreviewed drafts, the agent and acknowledgements are always on", () => {
    const old = autopilotSettings({ mode: "review", acceptConsent: false, autoDraft: false, agent: false } as never);
    expect(old).toMatchObject({ mode: "auto", acceptConsent: true, autoDraft: true, agent: true });
  });
});
