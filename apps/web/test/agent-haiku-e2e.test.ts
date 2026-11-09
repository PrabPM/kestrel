import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AgentActionResult, AgentField } from "@kestrel/shared";
import fixture from "./fixtures/agent-failures.json";
import { anthropicServer, exchanges, firstText, makeUser, ownerProfile, type AnthropicBody, type Call } from "./agent-helpers";

const { agentStep, recordFor } = await import("@/lib/agent/harness");
const { anthropic } = await import("@/lib/agent/providers");
const { mockModel } = await import("@/lib/agent/mock");

/**
 * The whole loop with a careless "Haiku" (owner, 9 Nov 2026): it answers every open field at once, unformatted and against
 * the owner's rules, and calls finish in the same breath; then reads what it was told and puts things right. Two pages, as
 * Autopilot walks them. What is tested is the harness around the model (what it is given, what it lets through, in what
 * form), not the model's judgement: that is runBench's, with the real model, by hand.
 */
type Fx = { uid: string; label: string; kind: string; options?: string[]; required?: boolean; status?: string; value?: string; sensitive?: boolean; reason?: string; careless?: Call; expect?: "refuse" | "leave" | { value: string; fixed?: string } };
const FIELDS = fixture.fields as Fx[];
const field = (f: Fx): AgentField => ({ uid: f.uid, label: f.label, kind: f.kind, required: f.required ?? true, status: f.status ?? "unanswered", ...(f.value ? { value: f.value } : {}), ...(f.options ? { options: f.options } : {}), ...(f.sensitive ? { sensitive: true } : {}), ...(f.reason ? { reason: f.reason } : {}) });
const withUid = (f: Fx): Call => ({ name: f.careless!.name, args: { uid: f.uid, ...f.careless!.args } });
const refused = FIELDS.filter((f) => f.expect === "refuse" || (typeof f.expect === "object" && f.expect.fixed));
const accepted = FIELDS.filter((f) => typeof f.expect === "object" && !f.expect.fixed);
const SYNECHRON_ROWS = ["1 Year", "2 Years", "3 Years", "4 Years", "5 Years", "6 Years", "7 Years"];

/** The careless model, turn by turn, judged only by what it has been told. */
const careless = (t: string): Call[] => {
  // Turn 3: the follow-up Goldman's "Other" opened, with finish.
  if (t.includes("If Other, please specify")) return [withUid(fixture.followUp as Fx), { name: "finish", args: { summary: "Answered the follow-up." } }];
  // Turn 2: what it was refused it leaves or puts right, and the list that failed is tried with one of its own rows.
  if (t.includes("Refused:")) {
    return [
      ...refused.map((f) => (typeof f.expect === "object" && f.expect.fixed ? { name: "fill", args: { uid: f.uid, value: f.expect.fixed } } : { name: "leave_for_candidate", args: { uid: f.uid, reason: "Yours to answer." } })),
      { name: "fill", args: { uid: "synechron_years", value: "5 Years" } },
    ];
  }
  return [...FIELDS.filter((f) => f.careless).map(withUid), { name: "finish", args: { summary: "Answered everything." } }];
};

let user: Awaited<ReturnType<typeof makeUser>>;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-09T12:00:00Z"));
  user = await makeUser("guest@example.com", ownerProfile());
});
afterAll(() => { vi.useRealTimers(); });
const ok = (actions: Array<{ id: string; tool: string; value?: string }>): AgentActionResult[] => actions.map((a) => ({ id: a.id, ok: true, shown: a.tool === "fill" ? a.value : undefined }));

describe("a careless Haiku through the harness, over the fields real runs failed on", () => {
  it("is given the context, has its answers put in the fields' formats or refused, and ends each page on what the page shows", async () => {
    const seen: AnthropicBody[] = [];
    const provider = anthropic({ apiKey: "k", model: "claude-haiku-5-5", effort: "medium", fetcher: anthropicServer(careless, seen) });
    const record = await recordFor(user.id, user.profile);
    const job = fixture.job;
    let fields = FIELDS.map(field);
    const step = (body: Partial<Parameters<typeof agentStep>[1]>) => agentStep(user, { job, observation: { url: job.url, step: "Application Questions", fields }, allowConsent: true, application: "run:1", ...body }, { provider, preset: "anthropic", record });

    // ---- page 1, step 1: everything at once, with finish.
    const s1 = await step({});
    expect(s1.done).toBe(false);
    const by1 = new Map(s1.actions.map((a) => [a.uid, a]));
    for (const f of refused) expect(by1.has(f.uid), f.uid).toBe(false);
    for (const f of accepted) expect(by1.get(f.uid), f.uid).toMatchObject({ tool: "fill", value: (f.expect as { value: string }).value });
    const told = exchanges(seen.at(-1)!); // (only the request so far: its tool results come with the next one)
    expect(told).toEqual([]);
    // What it was given: cached instructions, strict tools, today, the record with its figures.
    const b = seen[0];
    expect(b.system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(b.cache_control).toEqual({ type: "ephemeral" });
    expect(b.tools.every((t) => t.strict === true)).toBe(true);
    expect(firstText(b)).toContain("Today: 2026-11-09");
    expect(firstText(b)).toContain("Candidate record");
    expect(firstText(b)).toContain('"annualMin":150000');
    expect(firstText(b)).toContain("Job location: Atlanta, GA");

    // ---- step 2: the page took everything but the Synechron list, which showed its own rows.
    const synechron = s1.actions.find((a) => a.uid === "synechron_years")!;
    const r2 = ok(s1.actions).map((r) => (r.id === synechron.id ? { id: r.id, ok: false, reason: "No row matches", options: SYNECHRON_ROWS } : r));
    fields = fields.map((f) => (by1.has(f.uid) && f.uid !== "synechron_years" ? { ...f, status: "filled", value: (by1.get(f.uid) as { value?: string }).value ?? "checked" } : f.uid === "synechron_years" ? { ...f, status: "failed" } : f));
    const callsBefore = seen.length;
    const s2 = await step({ session: s1.session, results: r2 });
    expect(seen.length).toBe(callsBefore + 1); // a failure means the model looks again
    const results2 = exchanges(seen.at(-1)!);
    for (const f of refused) expect(results2.find((x) => x.input.uid === f.uid && x.name !== "leave_for_candidate")?.result, f.uid).toMatch(/^Refused:/);
    expect(results2.find((x) => x.input.uid === "synechron_years")?.result).toContain('"7 Years"');
    const by2 = new Map(s2.actions.map((a) => [a.uid, a]));
    for (const f of refused) {
      const want = f.expect === "refuse" ? { tool: "leave" } : { tool: "fill", value: (f.expect as { value: string }).value };
      expect(by2.get(f.uid), f.uid).toMatchObject(want);
    }
    expect(by2.get("synechron_years")).toMatchObject({ tool: "fill", value: "5 Years" });

    // ---- step 3: all took, and Goldman's "Other" opened a box for the employer's name.
    fields = fields.map((f) => (by2.get(f.uid)?.tool === "fill" ? { ...f, status: "filled", value: (by2.get(f.uid) as { value: string }).value } : f));
    fields.push(field(fixture.followUp as Fx));
    const s3 = await step({ session: s1.session, results: ok(s2.actions) });
    expect(s3.done).toBe(false);
    expect(s3.actions).toMatchObject([{ tool: "fill", uid: "goldman_other", value: "WebMD" }]);

    // ---- step 4: it took; finish was said with it, so the page ends without asking the model again.
    fields = fields.map((f) => (f.uid === "goldman_other" ? { ...f, status: "filled", value: "WebMD" } : f));
    const calls = seen.length;
    const s4 = await step({ session: s1.session, results: ok(s3.actions) });
    expect(s4).toMatchObject({ done: true, summary: "Answered the follow-up." });
    expect(seen.length).toBe(calls);

    // ---- page 2: a new session, told what page 1 was answered with.
    const seen2: AnthropicBody[] = [];
    const p2 = anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer(() => [
      { name: "fill", args: { uid: "desired", value: "$150,000" } },
      { name: "check", args: { uid: "accurate", checked: true } },
      { name: "finish", args: { summary: "Page 2 done." } },
    ], seen2) });
    const earlier = fields.filter((f) => f.status === "filled" && f.value).map((f) => ({ label: f.label, value: f.value! }));
    const page2: AgentField[] = [
      { uid: "desired", label: "Desired annual salary (numbers only)", kind: "text", required: true, status: "unanswered" },
      { uid: "accurate", label: "I certify that the information I have provided is accurate and complete.", kind: "checkbox", required: true, status: "needs_you", consent: true },
    ];
    const q1 = await agentStep(user, { job, observation: { url: `${job.url}/review`, step: "Review", fields: page2, earlier }, allowConsent: true, application: "run:1" }, { provider: p2, preset: "anthropic", record });
    expect(q1.actions).toMatchObject([{ tool: "fill", uid: "desired", value: "150000" }, { tool: "check", uid: "accurate", checked: true }]);
    expect(firstText(seen2[0])).toContain("Answered on earlier pages of this application");
    expect(firstText(seen2[0])).toContain("Name of Latest Employer: Other");
    const q2 = await agentStep(user, { session: q1.session, job, observation: { url: `${job.url}/review`, step: "Review", fields: page2.map((f) => ({ ...f, status: "filled" })), earlier }, results: ok(q1.actions), allowConsent: true }, { provider: p2, preset: "anthropic", record });
    expect(q2).toMatchObject({ done: true, summary: "Page 2 done." });
    expect(seen2).toHaveLength(1);
  });

  it("the stand-in agrees: it never answers what must be left, and where it answers it gives the expected value", async () => {
    const record = await recordFor(user.id, user.profile);
    const out = await agentStep(user, { job: fixture.job, observation: { url: fixture.job.url, step: "Application Questions", fields: FIELDS.map(field) }, allowConsent: true }, { provider: mockModel(), preset: "mock", record });
    const fills = out.actions.filter((a) => a.tool !== "leave");
    expect(fills.length).toBeGreaterThan(8);
    for (const a of fills) {
      const f = FIELDS.find((x) => x.uid === a.uid)!;
      expect(f.expect, a.uid).not.toBe("refuse");
      expect(f.expect, a.uid).not.toBe("leave");
      if (a.tool === "fill" && typeof f.expect === "object") expect(a.value, a.uid).toBe(f.expect.value);
    }
  });
});
