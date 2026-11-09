import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Profile } from "@kestrel/shared";
import { anthropicServer, makeUser, open, ownerProfile, toolResults, type AnthropicBody } from "./agent-helpers";

// The agent route as the extension reaches it (for the breaker), with sign-in and plans stood in for.
const who: { user?: { id: string; email: string; profile: Profile } } = {};
vi.mock("@/lib/ext", () => {
  class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
  return { HttpError, ext: (handler: (user: unknown, req: Request) => Promise<unknown>) => (req: Request) => handler(who.user, req) };
});
vi.mock("@/lib/plans", () => ({ counted: async () => true, remaining: async () => null, spend: async () => {} }));

const { anthropic, retry, ProviderError } = await import("@/lib/agent/providers");
const { agentStep, recordFor, limits } = await import("@/lib/agent/harness");

/** Fake fetchers only: no request leaves the machine. Waits between retries are recorded, not slept. */
const waits: number[] = [];
retry.sleep = async (ms: number) => { waits.push(ms); };
afterEach(() => { waits.length = 0; });
const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
const ok = () => reply(200, { content: [{ type: "text", text: "hi" }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 2, cache_read_input_tokens: 1200, cache_creation_input_tokens: 30 } });
function serving(...answers: Array<() => Response>) {
  const calls: RequestInit[] = [];
  const f = (async (_u: string, init: RequestInit) => { calls.push(init); const next = answers[Math.min(calls.length - 1, answers.length - 1)]; return next(); }) as unknown as typeof fetch;
  return { f, calls };
}
const haiku = (f: typeof fetch) => anthropic({ apiKey: "k", model: "claude-haiku-5-5", effort: "medium", fetcher: f });
const TOOLS = [{ name: "fill", description: "x", parameters: { type: "object", properties: { uid: { type: "string" } }, required: ["uid"], additionalProperties: false } }];

describe("the Anthropic provider", () => {
  it("tries again when Anthropic is overloaded, and gives up after three tries", async () => {
    const once = serving(() => reply(529, { error: { message: "Overloaded" } }), ok);
    await expect(haiku(once.f).complete("sys", [{ role: "user", content: "hi" }], TOOLS)).resolves.toMatchObject({ text: "hi" });
    expect(once.calls).toHaveLength(2);
    const always = serving(() => reply(529, { error: { message: "Overloaded" } }));
    await expect(haiku(always.f).complete("sys", [{ role: "user", content: "hi" }], TOOLS)).rejects.toMatchObject({ kind: "overloaded" });
    expect(always.calls).toHaveLength(3);
  });

  it("waits as long as retry-after asks (up to 20 s)", async () => {
    const s = serving(() => reply(429, { error: { message: "slow down" } }, { "retry-after": "1" }), ok);
    await haiku(s.f).complete("sys", [{ role: "user", content: "hi" }], TOOLS);
    expect(waits).toEqual([1000]);
  });

  it("never retries a request it refused, and says what kind of refusal it was", async () => {
    const bad = serving(() => reply(400, { error: { message: "messages: bad" } }));
    await expect(haiku(bad.f).complete("sys", [{ role: "user", content: "hi" }], TOOLS)).rejects.toMatchObject({ kind: "bad_request" });
    expect(bad.calls).toHaveLength(1);
    const key = serving(() => reply(401, { error: { message: "invalid x-api-key" } }));
    await expect(haiku(key.f).complete("sys", [{ role: "user", content: "hi" }], TOOLS)).rejects.toMatchObject({ kind: "auth" });
    const broke = serving(() => reply(400, { error: { message: "Your credit balance is too low to access the Anthropic API." } }));
    const e = await haiku(broke.f).complete("sys", [{ role: "user", content: "hi" }], TOOLS).catch((x) => x);
    expect(e).toBeInstanceOf(ProviderError);
    expect(e).toMatchObject({ kind: "billing", message: "Anthropic says the credit balance is too low" });
    expect(broke.calls).toHaveLength(1);
  });

  it("caches the instructions and the conversation, sends strict tools, and reports cache use", async () => {
    const s = serving(ok);
    const out = await haiku(s.f).complete("sys", [{ role: "user", content: "hi" }], TOOLS);
    const body = JSON.parse(String(s.calls[0].body));
    expect(body.system[0]).toEqual({ type: "text", text: "sys", cache_control: { type: "ephemeral" } });
    expect(body.cache_control).toEqual({ type: "ephemeral" });
    expect(body.tools.every((t: { strict: boolean }) => t.strict === true)).toBe(true);
    expect(body.max_tokens).toBe(16000);
    expect(body.model).toBe("claude-haiku-5-5");
    expect(body.output_config).toEqual({ effort: "medium" });
    expect(out.usage).toMatchObject({ cacheRead: 1200, cacheWrite: 30 });
  });
});

describe("the harness, on what Haiku sends back", () => {
  let user: Awaited<ReturnType<typeof makeUser>>;
  beforeAll(async () => { user = await makeUser("guest@example.com", ownerProfile()); });
  const page = { url: "https://x.example/apply", fields: [open("why", "Why this role?", "textarea")] };
  const job = { title: "PM", company: "Acme", description: "Own payments." };

  it("answers every tool call of a reply cut off at max_tokens, and asks for fewer at a time", async () => {
    const seen: AnthropicBody[] = [];
    const p = anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer((_t, _b, n) => (n === 1 ? { calls: [{ name: "fill", args: {} }], stop: "max_tokens" } : [{ name: "leave_for_candidate", args: { uid: "why", reason: "x" } }]), seen) });
    const out = await agentStep(user, { job, observation: page }, { provider: p, preset: "anthropic", record: await recordFor(user.id, user.profile) });
    expect(out.done).toBe(false);
    expect([...toolResults(seen[1]).values()]).toEqual(["Not carried out: your reply was cut off."]);
    expect(JSON.stringify(seen[1].messages)).toContain("Your last reply was cut off: answer at most 6 fields per turn.");
  });

  it("stops on a refusal with what Haiku said", async () => {
    const p = anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer(() => ({ calls: [], stop: "refusal", details: { category: "general_harms" } }), []) });
    await expect(agentStep(user, { job, observation: page }, { provider: p, preset: "anthropic", record: await recordFor(user.id, user.profile) })).rejects.toMatchObject({ kind: "refusal", message: "Haiku declined (general_harms)" });
  });

  it("answers at its deadline when the model has not", async () => {
    const was = limits.stepDeadline;
    limits.stepDeadline = 50;
    try {
      const never = { name: "anthropic", model: "claude-haiku-5-5", complete: () => new Promise<never>(() => {}) };
      const out = await agentStep(user, { job, observation: page }, { provider: never, preset: "anthropic", record: await recordFor(user.id, user.profile) });
      expect(out).toMatchObject({ done: false, actions: [] });
    } finally { limits.stepDeadline = was; }
  });

  it("tells a model that answered in words to use the tools, once", async () => {
    const seen: AnthropicBody[] = [];
    const p = anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer(() => [], seen) });
    const out = await agentStep(user, { job, observation: page }, { provider: p, preset: "anthropic", record: await recordFor(user.id, user.profile) });
    expect(seen).toHaveLength(2);
    expect(JSON.stringify(seen[1].messages)).toContain("Use the tools: answer or leave each open field, then call finish.");
    expect(out.done).toBe(true);
  });
});

describe("the breaker", () => {
  it("fails fast for ten minutes once Anthropic says the credit balance is too low", async () => {
    const owner = await makeUser("owner@example.com", ownerProfile());
    who.user = owner;
    vi.stubEnv("KESTREL_OWNER_EMAIL", "owner@example.com");
    vi.stubEnv("KESTREL_AGENT", "anthropic");
    vi.stubEnv("ANTHROPIC_API_KEY", "k");
    const broke = serving(() => reply(400, { error: { message: "Your credit balance is too low to access the Anthropic API." } }));
    vi.stubGlobal("fetch", broke.f);
    const { POST } = await import("@/app/api/ext/agent/route");
    const post = () => POST(new Request("http://kestrel.test/api/ext/agent", { method: "POST", body: JSON.stringify({ job: { title: "PM", company: "Acme", url: `https://x.example/${Math.random()}` }, observation: { url: "https://x.example/apply", fields: [open("why", "Why this role?", "textarea")] } }) }), undefined as never);
    await expect(post()).rejects.toMatchObject({ status: 502, message: "Anthropic says the credit balance is too low" });
    expect(broke.calls).toHaveLength(1);
    await expect(post()).rejects.toMatchObject({ status: 503, message: "Anthropic says the credit balance is too low" });
    expect(broke.calls).toHaveLength(1);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
});
