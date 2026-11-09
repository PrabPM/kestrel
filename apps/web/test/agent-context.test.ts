import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { anthropicServer, exchanges, firstText, makeUser, open, ownerProfile, type AnthropicBody } from "./agent-helpers";

const { agentStep, recordFor, SYSTEM, SYSTEM_ALWAYS } = await import("@/lib/agent/harness");
const { anthropic } = await import("@/lib/agent/providers");
const { postingFacts, recordFacts, jobText } = await import("@/lib/agent/context");

/**
 * What Haiku is told before it answers anything (owner, 9 Nov 2026: "provide it with necessary context"): today's date,
 * the employer's other names, where the job is, what the posting states, and the record with its figures worked out.
 */
let user: Awaited<ReturnType<typeof makeUser>>;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-09T12:00:00Z"));
  user = await makeUser("guest@example.com", ownerProfile());
});
afterAll(() => { vi.useRealTimers(); });

// A long posting whose pay range is at its very end, past where the old prompt cut it (4,000 characters).
const filler = "You will own merchant onboarding and payouts, work with engineering, risk and data, and decide what to build next. ".repeat(52);
const description = `${filler}Hybrid in Pittsburgh, up to 10% travel. 5+ years of product management experience. The base pay range is $150,000 - $190,000 per year.`;

describe("the first message", () => {
  it("holds today, the employer's other names, the job's place, the posting's facts and the record with its figures", async () => {
    expect(description.length).toBeGreaterThan(6000);
    const seen: AnthropicBody[] = [];
    // A model that answers straight from what it was given: no get_profile call.
    const provider = anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer(() => [{ name: "fill", args: { uid: "amount", value: "150000" } }], seen) });
    const record = await recordFor(user.id, user.profile);
    const fields = [
      { uid: "period", label: "What are your salary expectations?", kind: "listbox_button", required: true, status: "filled", value: "Annual Salary" },
      open("amount", "Please include the amount. (The amount should be a numeric value and greater than 0)", "text"),
    ];
    const out = await agentStep(user, {
      job: { title: "Senior Product Manager", company: "Evercommerce", aliases: ["EverCommerce Solutions Inc."], description, url: "https://evercommerce.wd1.myworkdayjobs.com/job/Pittsburgh-PA/123", location: "Pittsburgh, PA" },
      observation: { url: "https://evercommerce.wd1.myworkdayjobs.com/apply", step: "Application Questions", fields },
    }, { provider, preset: "anthropic", record });

    const text = firstText(seen[0]);
    expect(text.split("\n")[0]).toBe("Job: Senior Product Manager at Evercommerce (https://evercommerce.wd1.myworkdayjobs.com/job/Pittsburgh-PA/123)");
    expect(text).toContain("Today: 2026-11-09");
    expect(text).toContain("Employer also known as: EverCommerce Solutions Inc.");
    expect(text).toContain("Job location: Pittsburgh, PA");
    expect(text).toContain('"annualMin":150000');
    expect(text).toContain('"hourlyMin":72');
    expect(text).toContain('"monthlyMin":12500');
    expect(text).toContain("Atlanta, Georgia, United States");
    expect(text).toContain("payRange: 150000-190000");
    expect(text).toContain("travel: 10%");
    expect(text).toContain("The base pay range is $150,000 - $190,000 per year.");
    expect(text).toContain("Candidate record (the same as get_profile returns; no need to call it)");
    // The figure the record holds is accepted without a get_profile call.
    expect(exchanges(seen[0]).length).toBe(0);
    expect(out.actions).toMatchObject([{ tool: "fill", uid: "amount", value: "150000" }]);
  });

  it("works the record's figures out as the filler does", () => {
    const f = recordFacts(user.profile, new Date("2026-11-09"));
    expect(f).toMatchObject({ today: "2026-11-09", years: { total: 5 }, location: "Atlanta, Georgia, United States", currentEmployer: { company: "WebMD" }, languages: ["English", "Hindi"] });
    expect(f.pay).toEqual({ currency: "USD", annualMin: 150000, annualMax: 200000, monthlyMin: 12500, monthlyMax: 16700, hourlyMin: 72, hourlyMax: 96 });
    expect(f.phone).toEqual(["4706312844", "(470) 631-2844", "470-631-2844"]);
    expect(f.degreesCompleted).toEqual(["Master of Science in Computer Science (Georgia Institute of Technology)"]);
    expect(postingFacts(description)).toMatchObject({ payRange: [150000, 190000], travelPct: 10, workModes: ["hybrid"], minYears: 5 });
    const short = jobText(description);
    expect(short.length).toBeLessThan(4100);
    expect(short).toContain(" … ");
    expect(short.endsWith("per year.")).toBe(true);
  });
});

describe("the instructions", () => {
  it("carry the owner's answering rules, in both modes", () => {
    for (const s of [SYSTEM, SYSTEM_ALWAYS]) {
      for (const want of ["False Claims Act", "I am not", "never worked", "Full-time", "25%", "facebook.com", "Atlanta, Georgia, United States", "## Formats", "digits only", "YYYY-MM-DD"]) expect(s, want).toContain(want);
      expect(s).not.toContain("years of experience with X");
    }
    // The stand-in keys on this phrase to answer as the owner asked.
    expect(SYSTEM_ALWAYS).toContain("nothing be left to them");
    expect(SYSTEM_ALWAYS).toContain("Opinions may be stated");
    // Today's date is never in the instructions: they are cached, the date changes.
    expect(SYSTEM).not.toMatch(/\b2026-\d\d-\d\d\b/);
  });
});
