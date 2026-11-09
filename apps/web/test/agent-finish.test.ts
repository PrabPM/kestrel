import { beforeAll, describe, expect, it } from "vitest";
import type { AgentField, AgentStepRequest } from "@kestrel/shared";
import { anthropicServer, exchanges, makeUser, open, ownerProfile, toolResults, type AnthropicBody } from "./agent-helpers";

const { agentStep, recordFor } = await import("@/lib/agent/harness");
const { anthropic } = await import("@/lib/agent/providers");

/**
 * A page is done when the page says so, not when the model does: finish sent with answers in the same turn ended the
 * page before the extension reported back, and before the follow-ups those answers opened (agent, 9 Nov 2026).
 */
let user: Awaited<ReturnType<typeof makeUser>>;
let record: Awaited<ReturnType<typeof recordFor>>;
beforeAll(async () => { user = await makeUser("guest@example.com", ownerProfile()); record = await recordFor(user.id, user.profile); });
const job = { title: "Senior PM, Payments", company: "Acme", description: "Own merchant payments.", url: "https://acme.example/jobs/1" };
const page = (fields: AgentField[]): AgentStepRequest["observation"] => ({ url: "https://acme.example/apply", step: "Questions", fields });
const WHY = open("why", "Why do you want to work on payments at Acme?", "textarea");
const YEARS = open("years", "Years of product management experience", "select", { options: ["0-2 years", "3-4 years", "5-7 years", "8+ years"] });

function provider(seen: AnthropicBody[]) {
  return anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer((t) => {
    if (!t.includes("search_history")) return [{ name: "search_history", args: { query: "payments" } }];
    if (t.includes("Failed:")) return [{ name: "leave_for_candidate", args: { uid: "years", reason: "The list would not take it." } }];
    return [
      { name: "fill", args: { uid: "why", value: "At Paytm I led monetization for merchant payments, which is the work this team does." } },
      { name: "fill", args: { uid: "years", value: "5-7 years" } },
      { name: "finish", args: { summary: "Answered both questions." } },
    ];
  }, seen) });
}

describe("finish sent beside answers", () => {
  it("waits for the page, then ends it without another model call when everything took", async () => {
    const seen: AnthropicBody[] = [];
    const p = provider(seen);
    const first = await agentStep(user, { job, observation: page([WHY, YEARS]), allowConsent: true }, { provider: p, preset: "anthropic", record });
    expect(first.done).toBe(false);
    expect(first.actions.map((a) => a.uid)).toEqual(["why", "years"]);
    const calls = seen.length;
    const results = first.actions.map((a) => ({ id: a.id, ok: true, shown: a.tool === "fill" ? a.value : undefined }));
    const second = await agentStep(user, { session: first.session, job, observation: page([{ ...WHY, status: "filled" }, { ...YEARS, status: "filled", value: "5-7 years" }]), results, allowConsent: true }, { provider: p, preset: "anthropic", record });
    expect(second).toMatchObject({ done: true, summary: "Answered both questions.", actions: [] });
    expect(seen.length).toBe(calls);
  });

  it("asks the model again when a write failed, and tells it the list's own rows", async () => {
    const seen: AnthropicBody[] = [];
    const p = provider(seen);
    const first = await agentStep(user, { job, observation: page([WHY, YEARS]), allowConsent: true }, { provider: p, preset: "anthropic", record });
    const results = first.actions.map((a) => (a.uid === "years" ? { id: a.id, ok: false, reason: "No row matches", options: ["5 to 7 years", "8 or more years"] } : { id: a.id, ok: true, shown: a.tool === "fill" ? a.value : undefined }));
    const second = await agentStep(user, { session: first.session, job, observation: page([{ ...WHY, status: "filled" }, { ...YEARS, status: "failed" }]), results, allowConsent: true }, { provider: p, preset: "anthropic", record });
    expect(seen.length).toBeGreaterThan(2);
    const failed = [...toolResults(seen.at(-1)!).values()].find((r) => r.startsWith("Failed:"));
    expect(failed).toContain('"5 to 7 years"');
    expect(failed).toContain("Pick one exactly as written");
    expect(second.actions).toMatchObject([{ tool: "leave", uid: "years" }]);
  });
});

describe("a write that failed", () => {
  it("brings the rows the list showed, and a retry with one of them is a fill", async () => {
    const seen: AnthropicBody[] = [];
    const city = open("city", "City", "combobox", { typeahead: true });
    const p = anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer((t) => (t.includes("Failed:") ? [{ name: "fill", args: { uid: "city", value: "Atlanta, GA" } }] : [{ name: "fill", args: { uid: "city", value: "Atlanta" } }]), seen) });
    const first = await agentStep(user, { job, observation: page([city]) }, { provider: p, preset: "anthropic", record });
    expect(first.actions).toMatchObject([{ tool: "fill", uid: "city", value: "Atlanta" }]);
    const second = await agentStep(user, { session: first.session, job, observation: page([{ ...city, status: "failed" }]), results: [{ id: first.actions[0].id, ok: false, reason: "No row matches", options: ["Atlanta, GA", "Athens, GA"] }] }, { provider: p, preset: "anthropic", record });
    const told = [...toolResults(seen.at(-1)!).values()].join("\n");
    expect(told).toContain('"Atlanta, GA"');
    expect(told).toContain('"Athens, GA"');
    expect(second.actions).toMatchObject([{ tool: "fill", uid: "city", value: "Atlanta, GA" }]);
  });

  it("says when the field shows something other than what was asked", async () => {
    const seen: AnthropicBody[] = [];
    const city = open("city", "City", "combobox", { typeahead: true });
    const p = anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer((t) => (t.includes("the field shows") ? [{ name: "finish", args: { summary: "ok" } }] : [{ name: "fill", args: { uid: "city", value: "Atlanta, Georgia" } }]), seen) });
    const first = await agentStep(user, { job, observation: page([city]) }, { provider: p, preset: "anthropic", record });
    await agentStep(user, { session: first.session, job, observation: page([{ ...city, status: "filled", value: "Athens" }]), results: [{ id: first.actions[0].id, ok: true, shown: "Athens" }] }, { provider: p, preset: "anthropic", record });
    expect([...toolResults(seen.at(-1)!).values()].join("\n")).toContain('Done, but the field shows "Athens", not "Atlanta, Georgia": check it.');
  });
});

describe("a page the form refused, and the pages before it", () => {
  it("shows a filled field the form refused with its error, and lets the model put it right", async () => {
    const seen: AnthropicBody[] = [];
    const yrs: AgentField = { uid: "yrs", label: "Years of relevant experience", kind: "text", required: true, status: "filled", value: "5+", error: "Enter a whole number" };
    const p = anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer(() => [{ name: "fill", args: { uid: "yrs", value: "5" } }], seen) });
    const out = await agentStep(user, { job, observation: { ...page([yrs]), errors: "Enter a whole number", earlier: [{ label: "What are your salary expectations?", value: "Annual Salary" }] } }, { provider: p, preset: "anthropic", record });
    const text = JSON.stringify(seen[0].messages);
    expect(text).toContain("Filled fields the form refused (fix or leave)");
    expect(text).toContain('\\"uid\\":\\"yrs\\"');
    expect(text).toContain("Enter a whole number");
    expect(text).toContain("Answered on earlier pages of this application (1)");
    expect(text).toContain("What are your salary expectations?: Annual Salary");
    expect(out.actions).toMatchObject([{ tool: "fill", uid: "yrs", value: "5" }]);
    expect(exchanges(seen[0]).length).toBe(0);
  });
});
