import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { emptyProfile, type DraftQuestion, type Profile } from "@kestrel/shared";
import { LlmError, backendFor, gateway, isOwner, jsonIn, modelChain, structured, type Gateway } from "@/lib/llm";
import { draftAnswers, draftPrompt, parseResume } from "@/lib/llm/tasks";
import { mockDraft, yearsSubject } from "@/lib/llm/mock";
import { canon, humanize, specific, tells, unbacked } from "@/lib/llm/voice";

const env = (e: Record<string, string>) => e as unknown as NodeJS.ProcessEnv;
const OWNER = "owner@example.com";
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

/** A stand-in for a model gateway: a model listing, and one canned reply (or status) per model. */
function fakeGateway(models: unknown[], replies: Record<string, string | number>) {
  const calls: Array<{ url: string; model?: string; body?: { messages: Array<{ role: string; content: string }> } }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/models")) { calls.push({ url: String(url) }); return new Response(JSON.stringify({ data: models })); }
    const body = JSON.parse(String(init?.body));
    calls.push({ url: String(url), model: body.model, body });
    const r = replies[body.model] ?? replies["*"] ?? 500;
    return typeof r === "number" ? new Response("no", { status: r }) : new Response(JSON.stringify({ choices: [{ message: { content: r } }] }));
  }));
  return calls;
}
let n = 0;
const gw = (models: Gateway["models"] = "free"): Gateway => ({ name: "test", base: `https://gw${++n}.test/v1`, key: "k", models, free: (m) => Number(m.pricing?.prompt) === 0 });
const free = (id: string, extra: object = {}) => ({ id, pricing: { prompt: "0", completion: "0" }, context_length: 64_000, created: 1.78e9, ...extra });

describe("whose model it is", () => {
  it("gives the gateway key to the owner's account and to nobody else", () => {
    const e = env({ OPENROUTER_API_KEY: "sk-or-x", KESTREL_OWNER_EMAIL: OWNER });
    expect(backendFor(OWNER, e).provider).toBe("gateway");
    expect(backendFor("Owner@Example.com ", e).provider).toBe("gateway");
    expect(backendFor("someone@else.com", e)).toEqual({ provider: "mock" });
    expect(backendFor(null, e)).toEqual({ provider: "mock" });
    expect(backendFor(undefined, e)).toEqual({ provider: "mock" });
  });
  it("gives it to no one until the owner is named", () => {
    const e = env({ OPENROUTER_API_KEY: "sk-or-x" });
    expect(isOwner(OWNER, e)).toBe(false);
    expect(backendFor(OWNER, e)).toEqual({ provider: "mock" });
  });
  it("accepts several owners", () => {
    const e = env({ OPENROUTER_API_KEY: "k", KESTREL_OWNER_EMAIL: "a@x.com, b@x.com" });
    expect(backendFor("b@x.com", e).provider).toBe("gateway");
    expect(backendFor("c@x.com", e).provider).toBe("mock");
  });
  it("keeps a Claude key to the owner when KESTREL_ANTHROPIC_FOR=owner", () => {
    const e = env({ ANTHROPIC_API_KEY: "sk-ant", KESTREL_OWNER_EMAIL: OWNER, KESTREL_LLM: "anthropic", KESTREL_ANTHROPIC_FOR: "owner" });
    expect(backendFor(OWNER, e)).toEqual({ provider: "anthropic" });
    expect(backendFor("someone@else.com", e)).toEqual({ provider: "mock" });
    expect(backendFor(null, e)).toEqual({ provider: "mock" });
  });

  it("leaves everyone else on the metered Claude key when the server has one", () => {
    const e = env({ OPENROUTER_API_KEY: "k", ANTHROPIC_API_KEY: "sk-ant", KESTREL_OWNER_EMAIL: OWNER, KESTREL_LLM: "openrouter" });
    expect(backendFor(OWNER, e).provider).toBe("gateway");
    expect(backendFor("someone@else.com", e)).toEqual({ provider: "anthropic" });
  });
  it("takes a paid Claude key to be deliberate when nothing is asked for", () => {
    expect(backendFor(OWNER, env({ OPENROUTER_API_KEY: "k", ANTHROPIC_API_KEY: "sk-ant", KESTREL_OWNER_EMAIL: OWNER })).provider).toBe("anthropic");
  });
  it("honours KESTREL_LLM=mock for everyone, and a named gateway with no key is no gateway", () => {
    expect(backendFor(OWNER, env({ OPENROUTER_API_KEY: "k", KESTREL_OWNER_EMAIL: OWNER, KESTREL_LLM: "mock" })).provider).toBe("mock");
    expect(backendFor(OWNER, env({ KESTREL_OWNER_EMAIL: OWNER, KESTREL_LLM: "openrouter", ANTHROPIC_API_KEY: "sk-ant" })).provider).toBe("mock");
  });
  it("keeps a local Claude to the owner too", () => {
    const e = env({ KESTREL_LLM: "claude-cli", KESTREL_OWNER_EMAIL: OWNER });
    expect(backendFor(OWNER, e).provider).toBe("claude-cli");
    expect(backendFor("someone@else.com", e).provider).toBe("mock");
  });
  it("never reaches a gateway for a caller that does not say who is asking", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-x");
    vi.stubEnv("KESTREL_OWNER_EMAIL", OWNER);
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("KESTREL_LLM", "");
    const calls = fakeGateway([], { "*": "{}" });
    await expect(structured({ system: "s", user: "u", schema: z.object({}) })).rejects.toThrow(LlmError);
    const drafts = await draftAnswers([{ id: "q", label: "Why do you want this job?", kind: "text" }], emptyProfile(), {});
    expect(drafts).toHaveLength(1);
    expect(calls).toHaveLength(0);
  });
});

describe("gateways", () => {
  it("reads the presets and the model list from the environment", () => {
    expect(gateway(env({}))).toBeNull();
    expect(gateway(env({ OPENROUTER_API_KEY: "k" }))).toMatchObject({ name: "openrouter", base: "https://openrouter.ai/api/v1", models: "free" });
    expect(gateway(env({ OPENCODE_API_KEY: "k", KESTREL_LLM: "opencode", KESTREL_LLM_MODELS: "big-pickle, other-free" }))).toMatchObject({ name: "opencode", base: "https://opencode.ai/zen/v1", models: ["big-pickle", "other-free"] });
    expect(gateway(env({ KESTREL_LLM: "openrouter" }))).toBeNull();
    expect(gateway(env({ KESTREL_LLM: "openai-compatible", KESTREL_LLM_BASE_URL: "http://localhost:11434/v1/" }))).toMatchObject({ name: "localhost", base: "http://localhost:11434/v1", key: "" });
  });
  it("picks today's free writing models, biggest first, and ends on the gateway's own free router", async () => {
    const g = { ...gw(), name: "openrouter" };
    fakeGateway([
      free("acme/small-8b:free"), free("acme/big-120b:free", { supported_parameters: ["response_format"] }),
      { id: "acme/paid-400b", pricing: { prompt: "0.000002", completion: "0.000004" } },
      free("acme/embed-large:free"), free("acme/guard-12b:free"), free("acme/tiny-ctx-70b:free", { context_length: 4000 }),
      free("acme/painter-90b:free", { architecture: { input_modalities: ["text"], output_modalities: ["image"] } }),
      free("openrouter/free"),
    ], {});
    const chain = await modelChain(g);
    expect(chain.map((m) => m.id)).toEqual(["acme/big-120b:free", "acme/small-8b:free", "openrouter/free"]);
    expect(chain[0].json).toBe(true);
  });
  it("uses a named list exactly as given", async () => {
    fakeGateway([free("x/one:free")], {});
    expect((await modelChain(gw(["my/model", "x/one:free"]))).map((m) => m.id)).toEqual(["my/model", "x/one:free"]);
  });
  it("moves on when a free model is busy or cannot hold the shape, and says so when none answers", async () => {
    const g = gw(["busy", "babbles", "good"]);
    const calls = fakeGateway([], { busy: 429, babbles: "I'd be happy to help!", good: "Sure:\n```json\n{\"ok\": true}\n```" });
    const backend = { provider: "gateway" as const, gateway: g };
    expect(await structured({ system: "s", user: "u", schema: z.object({ ok: z.boolean() }) }, backend)).toEqual({ ok: true });
    expect(calls.filter((c) => c.model).map((c) => c.model)).toEqual(["busy", "babbles", "good"]);
    // The ones that failed are tried last next time.
    expect((await modelChain(g)).map((m) => m.id)).toEqual(["good", "busy", "babbles"]);
    fakeGateway([], { "*": 503 });
    await expect(structured({ system: "s", user: "u", schema: z.object({}) }, { provider: "gateway", gateway: gw(["a", "b"]) })).rejects.toThrow(/No model on test answered/);
  });
  it("stops at once on a rejected key", async () => {
    const calls = fakeGateway([], { "*": 401 });
    await expect(structured({ system: "s", user: "u", schema: z.object({}) }, { provider: "gateway", gateway: gw(["a", "b"]) })).rejects.toThrow(/rejected the API key/);
    expect(calls.filter((c) => c.model)).toHaveLength(1);
  });
  it("finds the JSON in whatever a model wraps it in", () => {
    expect(jsonIn('{"a":1}')).toEqual({ a: 1 });
    expect(jsonIn('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(jsonIn('<think>hmm {x}</think>Here you go: {"a":1} Hope that helps.')).toEqual({ a: 1 });
    expect(() => jsonIn("no json here")).toThrow(LlmError);
  });
});

describe("how a draft is made to read", () => {
  it("takes out the mechanical tells and adds nothing", () => {
    const out = humanize("Certainly! **I led** the pricing engine — it cut leakage; I leveraged SQL to find it. Furthermore, I utilized dashboards. Thank you for considering my application.");
    expect(out).toBe("I led the pricing engine, it cut leakage. I used SQL to find it. I used dashboards.");
    expect(tells(out)).toEqual([]);
  });
  it("leaves figures whole", () => {
    const text = "Retention rose 1.3% in the A/B test. It saved $2.4M a year, e.g. in support cost. Cycle time went from 9 days to 1 day across 10-12 teams.";
    expect(humanize(text)).toBe(text);
  });
  it("drops list markers, quotes and exclamation marks", () => {
    expect(humanize('"- Built the thing!\n- Shipped it"')).toBe("Built the thing. Shipped it");
  });
  it("shortens at a sentence, never mid-word", () => {
    const out = humanize("I ran the migration over two quarters. It moved every merchant to the new engine without downtime. Then I wrote the runbook.", 90);
    expect(out).toBe("I ran the migration over two quarters.");
  });
  it("knows that 300K and 300,000 are one claim", () => {
    expect(canon("300K, 300,000, 0.3M and $300k")).toEqual(["300000", "300000", "300000", "300000"]);
    expect(canon("$2.4M; 2.4 million; 40 %; 40%; Rs 2.1 Cr; 3x")).toEqual(["2400000", "2400000", "40%", "40%", "2.1cr", "3x"]);
    expect(["300000", "60%", "3.66", "847", "40bps"].every(specific)).toBe(true);
    expect(["3", "12", "2025"].some(specific)).toBe(false);
  });
  it("flags a figure that is nowhere in the candidate's record", () => {
    const evidence = "Cut invoice cycle time from 9 days to 1 day and saved $2.4M a year across 300,000 merchants.";
    expect(unbacked("I saved 2.4 million dollars a year for 300K merchants in 9 days.", evidence)).toEqual([]);
    expect(unbacked("I saved $3M a year and grew revenue 40%.", evidence)).toEqual(["3000000", "40%"]);
  });
});

describe("drafting", () => {
  const profile: Profile = { ...emptyProfile(), basics: { ...emptyProfile().basics, firstName: "Asha", lastName: "Rao", headline: "Product manager" }, experience: [{ ...({ company: "Northwind", title: "Product Manager", location: "", startDate: "2021-03", endDate: "", current: true, bullets: ["Cut invoice cycle time from 9 days to 1 day"] } as Profile["experience"][number]) }] };
  const story = `# Stories

## Story finder

| If they ask about | Lead with |
| --- | --- |
| Ambiguity | S2 |

## 1. Invoicing automation

I automated invoicing for 12,000 merchants and cut cycle time from 9 days to 1 day.

## 2. Retention pricing

Nobody could say why merchants returned their devices. I interviewed 40 merchants, found the rental charge was the cause, and tested a new charging rule that lifted retention 1.3%. It reached 300,000 activations a month.

> [!WARNING]
> **Your fact needed:** the month the test ran.

## 3. Facts to reconcile

| Fact | Values | What this book uses |
| --- | --- | --- |
| Activations | Story: 300,000 a month. Resume: 0.2M monthly | V1 |
`;
  const ctx = { documents: [{ id: "d1", title: "Stories", kind: "work" as const, text: story }] };
  const backend = () => ({ provider: "gateway" as const, gateway: gw(["m"]) });
  const reply = (drafts: unknown[]) => fakeGateway([], { m: JSON.stringify({ drafts }) });
  const q = (id: string, label: string, extra: Partial<DraftQuestion> = {}): DraftQuestion => ({ id, label, kind: "text", ...extra });

  it("sends the passages chosen for each question, the limits on them, and none of the unsettled list", () => {
    const { user, held } = draftPrompt([q("a", "Tell us about a time you handled ambiguity."), q("b", "Why do you want to work at Initech?")], profile, { title: "PM", company: "Initech" }, ctx);
    expect(user).toContain("2. Retention pricing");
    expect(user).toContain("Chosen for: “Tell us about a time you handled ambiguity.”");
    expect(user).toContain("Not established, do not state it: the month the test ran.");
    expect(user).toContain("Activations: the candidate's own records disagree");
    expect(user).not.toContain("0.2M");
    expect(user).not.toContain("Lead with");
    expect(user).not.toContain("1. Invoicing automation");
    expect(held.map((h) => h.figure).sort()).toEqual(["200000", "300000"]);
  });
  it("cleans what comes back, and takes out a sentence that states a disputed figure", async () => {
    const calls = reply([{ id: "a", answer: "Certainly! Nobody could say why merchants returned their devices — I interviewed 40 merchants and found the rental charge was the cause. A new charging rule lifted retention 1.3%. It reached 300K activations a month.", grounded: true }]);
    const [d] = await draftAnswers([q("a", "Tell us about a time you handled ambiguity.")], profile, {}, { ...ctx, backend: backend() });
    expect(d).toEqual({ id: "a", grounded: true, answer: "Nobody could say why merchants returned their devices, I interviewed 40 merchants and found the rental charge was the cause. A new charging rule lifted retention 1.3%." });
    expect(calls.find((c) => c.model)?.body?.messages[0].content).toContain("no dashes used as punctuation");
  });
  it("drops an answer that states a figure found nowhere in the record", async () => {
    reply([{ id: "a", answer: "I interviewed 40 merchants and grew revenue 25%.", grounded: true }]);
    const [d] = await draftAnswers([q("a", "Tell us about a time you handled ambiguity.")], profile, {}, { ...ctx, backend: backend() });
    expect(d.grounded).toBe(false);
    expect(d.answer).toBe("");
    expect(d.note).toMatch(/25%/);
  });
  it("accepts a choice only when it is one of the options, spelled as the form spells it", async () => {
    reply([{ id: "a", answer: "yes.", grounded: true }, { id: "b", answer: "Probably", grounded: true }, { id: "c", answer: "", grounded: false, note: "Nothing about Kubernetes" }]);
    const out = await draftAnswers([q("a", "Have you managed invoicing systems?", { kind: "choice", options: ["Yes", "No"] }), q("b", "Have you used Looker?", { kind: "choice", options: ["Yes", "No"] }), q("c", "Describe your Kubernetes experience.")], profile, {}, { ...ctx, backend: backend() });
    expect(out.find((d) => d.id === "a")).toEqual({ id: "a", answer: "Yes", grounded: true });
    expect(out.find((d) => d.id === "b")?.grounded).toBe(false);
    expect(out.find((d) => d.id === "c")).toMatchObject({ grounded: false, note: "Nothing about Kubernetes" });
  });
  it("never sends an eligibility question to a model", async () => {
    const calls = reply([{ id: "a", answer: "I automated invoicing.", grounded: true }]);
    const out = await draftAnswers([q("a", "What did you build at Northwind?"), q("s", "Will you now or in the future require visa sponsorship?", { kind: "choice", options: ["Yes", "No"] })], profile, {}, { ...ctx, backend: backend() });
    expect(out.find((d) => d.id === "s")).toMatchObject({ grounded: false, answer: "" });
    const sent = calls.find((c) => c.model)?.body?.messages.find((m) => m.role === "user")?.content ?? "";
    expect(sent).toContain("What did you build at Northwind?");
    expect(sent).not.toContain("sponsorship");
  });
  it("falls back to the built-in drafter when no free model answers", async () => {
    fakeGateway([], { "*": 429 });
    const out = await draftAnswers([q("a", "Why do you want to work here?")], profile, { company: "Initech", title: "PM" }, { ...ctx, backend: backend() });
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("a");
  });
  it("does not hand a whole resume to a free endpoint", async () => {
    const calls = fakeGateway([], { "*": "{}" });
    const { via } = await parseResume("Asha Rao\nasha@example.com\n+1 404 555 0100\nProduct Manager at Northwind, 2021 to now. Cut invoice cycle time from 9 days to 1 day.", backend());
    expect(via).toBe("heuristic");
    expect(calls).toHaveLength(0);
  });
});

describe("the built-in drafter", () => {
  const profile: Profile = { ...emptyProfile(), basics: { ...emptyProfile().basics, headline: "Senior Product Manager" }, experience: [{ company: "Northwind", title: "Product Manager", location: "", startDate: "2019-01", endDate: "", current: true, bullets: ["Owned billing"] } as Profile["experience"][number]], extras: { ...emptyProfile().extras, yearsExperience: 6 } };
  const ask = (label: string, options?: string[]) => mockDraft([{ id: "q", label, kind: options ? "choice" : "text", options }], { profile, job: {} })[0];
  it("knows what a years question is about", () => {
    expect(yearsSubject("How many years of experience do you have?")).toBe("");
    expect(yearsSubject("Years of professional experience")).toBe("");
    expect(yearsSubject("How many years of experience do you have with Snowflake?")).toBe("snowflake");
    expect(yearsSubject("How many years of product management experience do you have?")).toBe("product management");
    expect(yearsSubject("How many years of relevant experience do you have in data analytics?")).toBe("data analytics");
  });
  it("gives total years for experience at large and for the candidate's own trade, and for nothing else", () => {
    expect(ask("How many years of experience do you have?")).toMatchObject({ answer: "6", grounded: true });
    expect(ask("How many years of product management experience do you have?")).toMatchObject({ answer: "6", grounded: true });
    expect(ask("Years of product or program management experience")).toMatchObject({ answer: "6", grounded: true });
    expect(ask("Years of sales or account management experience")).toMatchObject({ answer: "", grounded: false });
    expect(ask("How many years of experience do you have with Snowflake?")).toMatchObject({ answer: "", grounded: false });
    expect(ask("Do you have 5+ years of experience?", ["Yes", "No"])).toMatchObject({ answer: "Yes", grounded: true });
    expect(ask("Do you have 5+ years of experience with Kubernetes?", ["Yes", "No"])).toMatchObject({ answer: "", grounded: false });
    expect(ask("Do you have 8+ years of experience in product management?", ["Yes", "No"])).toMatchObject({ answer: "No", grounded: true });
  });
});

describe("banned draft claims (UAT 30 Oct 2026)", () => {
  it("catches dodged salary and invented plans", async () => {
    const { BANNED_CLAIMS } = await import("@/lib/llm/tasks");
    for (const s of ["My expectations are negotiable.", "I am actively interviewing elsewhere.", "I am planning to relocate."]) expect(BANNED_CLAIMS.test(s)).toBe(true);
    expect(BANNED_CLAIMS.test("My range is $75,000 to $100,000.")).toBe(false);
  });
});
