import { beforeAll, describe, expect, it } from "vitest";
import { ProfileSchema, emptyProfile, normalizeQuestion, type AgentStepRequest } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";

const { getDb, schema } = await import("@/lib/db");
const { autopilotSettings } = await import("@/lib/db/schema");
const { agentStep, agentFor, recordFor } = await import("@/lib/agent/harness");
const { agentConfig, anthropic, openaiCompatible, toAnthropic, toOpenAi } = await import("@/lib/agent/providers");
const E = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

type Call = { name: string; args: Record<string, unknown> };
/** A model that follows a script: given what it has been told so far, the calls it makes next. */
type Policy = (transcript: string) => Call[];

/** The policy, served over Anthropic's wire format. */
function anthropicServer(policy: Policy, seen: unknown[]) {
  let n = 0;
  return (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    seen.push(body);
    const transcript = JSON.stringify(body.messages);
    const calls = policy(transcript);
    const content = [{ type: "thinking", thinking: "plan", signature: "sig" }, ...calls.map((c) => ({ type: "tool_use", id: `toolu_${++n}`, name: c.name, input: c.args }))];
    return new Response(JSON.stringify({ content, stop_reason: calls.length ? "tool_use" : "end_turn", usage: { input_tokens: 100, output_tokens: 20 } }), { status: 200 });
  }) as unknown as typeof fetch;
}
/** The same policy, over OpenAI's (DeepSeek's, Ollama's…) wire format. */
function openaiServer(policy: Policy, seen: unknown[]) {
  let n = 0;
  return (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    seen.push(body);
    const calls = policy(JSON.stringify(body.messages));
    const message = { role: "assistant", content: calls.length ? null : "All done.", reasoning_content: "plan", tool_calls: calls.length ? calls.map((c) => ({ id: `call_${++n}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) : undefined };
    return new Response(JSON.stringify({ choices: [{ message, finish_reason: calls.length ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20 } }), { status: 200 });
  }) as unknown as typeof fetch;
}

/** The script: look things up, try a few things the guardrails must stop, then do it right, then finish. */
const script: Policy = (t) => {
  // (The record is in the first message now: the lookup turn is known by what search_history returns.)
  if (!t.includes("Senior Product Manager, Payments")) return [{ name: "get_profile", args: {} }, { name: "search_history", args: { query: "payments monetization" } }];
  if (!t.includes("Refused")) return [
    { name: "fill", args: { uid: "why", value: "At Paytm I grew payments revenue by 300% in a year." } },           // 300% is not in the record
    { name: "fill", args: { uid: "years", value: "Eight" } },                                                      // not an option
    { name: "fill", args: { uid: "visa", value: "No" } },                                                          // sensitive
    { name: "check", args: { uid: "privacy", checked: true } },                                                    // consent not allowed
  ];
  if (!t.includes("the field now shows")) return [
    { name: "fill", args: { uid: "why", value: "At Paytm I led monetization for merchant payments and grew take rate by 18 basis points, which is the kind of payments work this team does." } },
    { name: "fill", args: { uid: "years", value: "5-7 years" } },
    { name: "leave_for_candidate", args: { uid: "visa", reason: "Eligibility is yours to answer" } },
  ];
  return [{ name: "finish", args: { summary: "Answered the motivation and experience questions." } }];
};

const observation = (): AgentStepRequest["observation"] => ({
  url: "https://acme.example/apply", step: null,
  fields: [
    { uid: "name", label: "Full name", kind: "text", required: true, status: "filled", value: "Prabhjot Ahluwalia" },
    { uid: "why", label: "Why do you want to work on payments at Acme?", kind: "textarea", required: true, status: "unanswered", maxLength: 1000 },
    { uid: "years", label: "Years of product management experience", kind: "select", required: true, status: "unanswered", options: ["0-2 years", "3-4 years", "5-7 years", "8+ years"] },
    { uid: "visa", label: "Will you now or in the future require visa sponsorship?", kind: "radio", required: true, status: "needs_you", options: ["Yes", "No"], sensitive: true },
    { uid: "privacy", label: "I have read the privacy notice", kind: "checkbox", required: true, status: "needs_you", consent: true },
  ],
});

let user: Awaited<ReturnType<typeof makeUser>>;
async function makeUser() {
  const db = await getDb();
  const profile = { ...emptyProfile(), basics: { ...emptyProfile().basics, firstName: "Prabhjot", lastName: "Ahluwalia", email: "owner@example.com" }, skills: ["Payments", "Monetization"], extras: { ...emptyProfile().extras, yearsExperience: 6 },
    // A product manager's record: years of product management are the record's own years (vet's years-with-a-subject guard).
    experience: [{ company: "Paytm", title: "Senior Product Manager", location: "", startDate: "2019-01", endDate: "", current: true, bullets: [] }] };
  const [u] = await db.insert(schema.users).values({ email: "owner@example.com", passwordHash: "x", profile, families: [], onboarded: true, autopilot: autopilotSettings(undefined), resumeText: "Paytm — Senior Product Manager, Payments. Led monetization for merchant payments; grew take rate by 18 basis points." }).returning();
  await db.insert(schema.answers).values({ userId: u.id, question: "Why payments?", normalized: normalizeQuestion("Why payments?"), answer: "Payments is where I have done my best work.", source: "user" });
  return { ...u, profile: ProfileSchema.parse(u.profile), autopilot: autopilotSettings(u.autopilot) };
}
beforeAll(async () => { user = await makeUser(); });

async function run(provider: ReturnType<typeof anthropic>) {
  const record = await recordFor(user.id, user.profile);
  const job = { title: "Senior PM, Payments", company: "Acme", description: "Own merchant payments.", url: "https://acme.example/jobs/1" };
  const first = await agentStep(user, { job, observation: observation() }, { provider, preset: provider.name, record });
  // The extension carries the actions out and reports back with the page as it now is.
  const results = first.actions.map((a) => ({ id: a.id, ok: true, shown: a.tool === "fill" ? a.value : undefined }));
  const second = await agentStep(user, { session: first.session, job, observation: observation(), results }, { provider, preset: provider.name, record });
  return { first, second };
}

describe.each([
  ["Claude (Anthropic Messages API)", "anthropic"],
  ["DeepSeek / any OpenAI-compatible model", "openai"],
])("the agent through %s", (_label, kind) => {
  it("looks things up, is stopped by every guardrail, recovers, acts, and finishes", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const provider = kind === "anthropic"
      ? anthropic({ apiKey: "k", model: "claude-haiku-5-5", effort: "medium", fetcher: anthropicServer(script, seen) })
      : openaiCompatible({ name: "deepseek", baseUrl: "https://api.deepseek.com", apiKey: "k", model: "deepseek-flash", effort: "medium", fetcher: openaiServer(script, seen) });
    const { first, second } = await run(provider);

    if (process.env.DEBUG_AGENT) console.log(JSON.stringify(seen).match(/Refused[^"]{0,160}/g));
    expect(first.done).toBe(false);
    expect(first.actions).toEqual([
      { id: expect.any(String), tool: "fill", uid: "why", value: expect.stringContaining("18 basis points") },
      { id: expect.any(String), tool: "fill", uid: "years", value: "5-7 years" },
      { id: expect.any(String), tool: "leave", uid: "visa", reason: "Eligibility is yours to answer" },
    ]);
    const told = JSON.stringify(seen.at(-1));
    expect(told).toContain("300%, which is not in anything you were shown");
    expect(told).toContain("is not one of the options");
    expect(told).toContain("candidate's own to answer");
    expect(told).toContain("has not allowed acknowledgements");
    expect(told).toContain("Senior Product Manager, Payments"); // search_history found the resume
    expect(second.done).toBe(true);
    expect(second.summary).toBe("Answered the motivation and experience questions.");
    expect(second.usage!.input).toBeGreaterThan(0);

    if (kind === "anthropic") {
      const b = seen[0] as { model: string; output_config: unknown; tools: Array<{ input_schema: unknown }> };
      expect(b.model).toBe("claude-haiku-5-5");
      expect(b.output_config).toEqual({ effort: "medium" });
      expect(b.tools[0].input_schema).toBeTruthy();
      // Thinking blocks go back exactly as they came.
      expect(JSON.stringify(seen.at(-1))).toContain('"signature":"sig"');
    } else {
      const b = seen[0] as { model: string; reasoning_effort: string; tools: Array<{ type: string }> };
      expect(b.model).toBe("deepseek-flash");
      expect(b.reasoning_effort).toBe("medium");
      expect(b.tools[0].type).toBe("function");
      expect(JSON.stringify(seen.at(-1))).toContain('"reasoning_content":"plan"');
    }
  });
});

describe("wire formats", () => {
  it("Anthropic: tool results come back in one user turn, ahead of the page text", () => {
    const m = toAnthropic([
      { role: "user", content: "page" },
      { role: "assistant", content: "", calls: [{ id: "a", name: "get_profile", args: {} }, { id: "b", name: "fill", args: { uid: "x", value: "y" } }] },
      { role: "tool", callId: "a", name: "get_profile", content: "{}" },
      { role: "tool", callId: "b", name: "fill", content: "Done." },
      { role: "user", content: "The page now" },
    ]);
    expect(m.map((x) => x.role)).toEqual(["user", "assistant", "user"]);
    expect((m[2].content as Array<{ type: string }>).map((b) => b.type)).toEqual(["tool_result", "tool_result", "text"]);
  });

  it("OpenAI: a system message first, tool messages by call id", () => {
    const m = toOpenAi("sys", [{ role: "assistant", content: "", calls: [{ id: "a", name: "finish", args: { summary: "x" } }] }, { role: "tool", callId: "a", name: "finish", content: "OK." }]);
    expect(m[0]).toEqual({ role: "system", content: "sys" });
    expect((m[1].tool_calls as Array<{ function: { arguments: string } }>)[0].function.arguments).toBe('{"summary":"x"}');
    expect(m[2]).toEqual({ role: "tool", tool_call_id: "a", content: "OK." });
  });
});

describe("choosing the model", () => {
  it("Claude when its key is there, DeepSeek otherwise, any OpenAI-compatible service by name", () => {
    expect(agentConfig(E({ ANTHROPIC_API_KEY: "k" }))).toMatchObject({ preset: "anthropic", provider: { model: "claude-haiku-5-5" } });
    expect(agentConfig(E({ DEEPSEEK_API_KEY: "k" }))).toMatchObject({ preset: "deepseek", provider: { model: "deepseek-flash" } });
    expect(agentConfig(E({ KESTREL_AGENT: "ollama", KESTREL_AGENT_MODEL: "qwen3:14b" }))).toMatchObject({ preset: "ollama", provider: { model: "qwen3:14b" } });
    expect(agentConfig(E({ KESTREL_AGENT: "openai-compatible", KESTREL_AGENT_BASE_URL: "http://vllm:8000/v1", KESTREL_AGENT_MODEL: "m" }))).toMatchObject({ preset: "openai-compatible" });
    expect(agentConfig(E({ KESTREL_AGENT: "deepseek" }))).toEqual({ error: "DEEPSEEK_API_KEY is not set." });
    expect(agentConfig(E({ KESTREL_AGENT: "openrouter", OPENROUTER_API_KEY: "k" }))).toEqual({ error: "Set KESTREL_AGENT_MODEL for openrouter." });
    expect(agentConfig(E({ ANTHROPIC_API_KEY: "k", KESTREL_AGENT: "off" }))).toHaveProperty("error");
  });

  it("is the owner's alone until it is opened to everyone", () => {
    const env = { ANTHROPIC_API_KEY: "k", KESTREL_OWNER_EMAIL: "owner@example.com" };
    expect(agentFor({ email: "owner@example.com" }, E(env))).toHaveProperty("provider");
    expect(agentFor({ email: "someone@example.com" }, E(env))).toHaveProperty("error");
    expect(agentFor({ email: "someone@example.com" }, E({ ...env, KESTREL_AGENT_FOR: "all" }))).toHaveProperty("provider");
  });
});
