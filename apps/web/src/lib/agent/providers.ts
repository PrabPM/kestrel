/**
 * One chat-with-tools interface, two wire formats. Everything the agent says and does goes through
 * `ChatProvider.complete`; which company's model answers is configuration.
 *
 *   anthropic           Claude's Messages API (tool_use / tool_result blocks).
 *   openai-compatible   Chat Completions with function calling: DeepSeek, OpenRouter, OpenAI, Ollama, vLLM,
 *                       Groq, Together, LM Studio… anything that speaks it.
 *
 * Each provider's own assistant message is kept (`raw`) and sent back as it came, so reasoning a model
 * must see again (Claude's thinking blocks, DeepSeek's reasoning_content) survives the round trip.
 */

import { mockModel } from "./mock";

export interface ToolSpec { name: string; description: string; parameters: Record<string, unknown> }
export interface ToolCall { id: string; name: string; args: Record<string, unknown> }
export type ChatMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; calls: ToolCall[]; raw?: unknown }
  | { role: "tool"; callId: string; name: string; content: string };
export interface Completion {
  text: string; calls: ToolCall[]; raw: unknown;
  usage: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
  stop: string;
  /** Why the model declined, when stop is "refusal" (Anthropic's stop_details). */
  stopDetails?: { category?: string; explanation?: string };
}

export interface ChatProvider {
  /** "anthropic", "deepseek", "openrouter"… */
  name: string;
  model: string;
  complete(system: string, messages: ChatMessage[], tools: ToolSpec[]): Promise<Completion>;
}

export type ProviderErrorKind = "auth" | "billing" | "rate" | "overloaded" | "server" | "timeout" | "network" | "bad_request" | "refusal";
export class ProviderError extends Error {
  constructor(message: string, public status?: number, public kind?: ProviderErrorKind) { super(message); }
}

type Fetch = typeof fetch;
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
/** One call: Haiku answers a page in well under this; the step's own deadline (harness) bounds the retries. */
const TIMEOUT = 60_000;
const RETRY_STATUS = new Set([408, 409, 429, 500, 502, 503, 504, 529]);
/** Waits between attempts: 1 s, then 3 s, each with up to a quarter more at random. Overridable for tests. */
export const retry = { delays: [1000, 3000], sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };

function kindOf(status: number, msg: string): ProviderErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (/credit balance|billing/i.test(msg)) return "billing";
  if (status === 429) return "rate";
  if (status === 529) return "overloaded";
  if (status === 408) return "timeout";
  if (status >= 500) return "server";
  return "bad_request";
}

/**
 * One request, tried again on what passes (overloaded, rate-limited, a server error, a dropped connection): twice more at
 * most, after the wait the service asks for (retry-after, up to 20 s) or the backoff. Never again on a request it refused.
 */
async function post(fetcher: Fetch, url: string, headers: Record<string, string>, body: unknown, who: string): Promise<Record<string, unknown>> {
  let last: ProviderError | undefined;
  for (let attempt = 0; attempt <= retry.delays.length; attempt++) {
    let res: Response;
    try {
      res = await fetcher(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT) });
    } catch (e) {
      const timeout = e instanceof Error && /timeout|aborted/i.test(`${e.name} ${e.message}`);
      last = new ProviderError(`${who} could not be reached (${e instanceof Error ? e.message : "network"})`, undefined, timeout ? "timeout" : "network");
      if (attempt < retry.delays.length) { await retry.sleep(retry.delays[attempt] * (1 + Math.random() / 4)); continue; }
      throw last;
    }
    const text = await res.text();
    if (res.ok) {
      try { return JSON.parse(text); } catch { throw new ProviderError(`${who} returned something that is not JSON`, res.status, "server"); }
    }
    let msg = text.slice(0, 300);
    try { const j = JSON.parse(text); msg = j?.error?.message ?? j?.message ?? msg; } catch { /* not JSON */ }
    const kind = kindOf(res.status, msg);
    last = new ProviderError(
      kind === "auth" ? `${who} rejected the API key`
        : kind === "billing" ? `${who} says the credit balance is too low`
        : kind === "rate" ? `${who} is rate-limiting: try again shortly`
        : kind === "overloaded" ? `${who} is overloaded: try again shortly`
        : `${who} error ${res.status}: ${msg}`,
      res.status, kind);
    if (!RETRY_STATUS.has(res.status) || attempt >= retry.delays.length) throw last;
    const after = Number(res.headers.get("retry-after"));
    await retry.sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 20) * 1000 : retry.delays[attempt] * (1 + Math.random() / 4));
  }
  throw last ?? new ProviderError(`${who} failed`);
}

// ---- Anthropic ---------------------------------------------------------------------------------------

export function anthropic(opts: { apiKey: string; model: string; effort?: Effort; baseUrl?: string; maxTokens?: number; fetcher?: Fetch }): ChatProvider {
  const base = (opts.baseUrl || "https://api.anthropic.com").replace(/\/$/, "");
  const f = opts.fetcher ?? fetch;
  return {
    name: "anthropic",
    model: opts.model,
    async complete(system, messages, tools) {
      const body: Record<string, unknown> = {
        model: opts.model,
        max_tokens: opts.maxTokens ?? 16000,
        // The instructions and tools are the same on every call: cached, and the conversation so far with them
        // (top-level cache_control caches up to the last message, each turn).
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        cache_control: { type: "ephemeral" },
        messages: toAnthropic(messages),
        // Strict: the arguments always match the schema (every tool's has additionalProperties false and its required list).
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters, strict: true })),
      };
      if (opts.effort) body.output_config = { effort: opts.effort };
      const r = await post(f, `${base}/v1/messages`, { "x-api-key": opts.apiKey, "anthropic-version": "2023-06-01" }, body, "Anthropic");
      const content = (r.content as Array<Record<string, unknown>>) ?? [];
      const usage = (r.usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }) ?? {};
      const details = r.stop_details as { category?: string; explanation?: string } | undefined;
      return {
        text: content.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("\n").trim(),
        calls: content.filter((b) => b.type === "tool_use").map((b) => ({ id: String(b.id), name: String(b.name), args: (b.input as Record<string, unknown>) ?? {} })),
        raw: content,
        usage: { input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0, cacheRead: usage.cache_read_input_tokens ?? 0, cacheWrite: usage.cache_creation_input_tokens ?? 0 },
        stop: String(r.stop_reason ?? ""),
        ...(details ? { stopDetails: details } : {}),
      };
    },
  };
}

/** Tool results go back in one user turn, straight after the assistant turn that asked for them. */
export function toAnthropic(messages: ChatMessage[]): Array<{ role: "user" | "assistant"; content: unknown }> {
  const out: Array<{ role: "user" | "assistant"; content: unknown[] }> = [];
  const push = (role: "user" | "assistant", blocks: unknown[]) => {
    const last = out.at(-1);
    if (last && last.role === role && role === "user") last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const m of messages) {
    if (m.role === "user") push("user", [{ type: "text", text: m.content }]);
    else if (m.role === "tool") push("user", [{ type: "tool_result", tool_use_id: m.callId, content: m.content }]);
    else if (Array.isArray(m.raw)) push("assistant", m.raw as unknown[]);
    else push("assistant", [...(m.content ? [{ type: "text", text: m.content }] : []), ...m.calls.map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.args }))]);
  }
  // Tool results must come before any text in the user turn that carries them.
  for (const m of out) if (m.role === "user") m.content.sort((a, b) => Number((b as { type: string }).type === "tool_result") - Number((a as { type: string }).type === "tool_result"));
  return out;
}

// ---- OpenAI-compatible (DeepSeek, OpenRouter, OpenAI, Ollama…) ------------------------------------------

export function openaiCompatible(opts: { name: string; baseUrl: string; apiKey?: string; model: string; effort?: Effort; maxTokens?: number; extra?: Record<string, unknown>; fetcher?: Fetch }): ChatProvider {
  const base = opts.baseUrl.replace(/\/$/, "");
  const f = opts.fetcher ?? fetch;
  return {
    name: opts.name,
    model: opts.model,
    async complete(system, messages, tools) {
      const body: Record<string, unknown> = {
        model: opts.model,
        max_tokens: opts.maxTokens ?? 8000,
        messages: toOpenAi(system, messages),
        tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })),
        tool_choice: "auto",
        ...(opts.effort ? { reasoning_effort: opts.effort } : {}),
        ...(opts.extra ?? {}),
      };
      const r = await post(f, `${base}/chat/completions`, opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}, body, opts.name);
      const choice = ((r.choices as Array<Record<string, unknown>>) ?? [])[0] ?? {};
      const msg = (choice.message as Record<string, unknown>) ?? {};
      const usage = (r.usage as { prompt_tokens?: number; completion_tokens?: number }) ?? {};
      const calls = ((msg.tool_calls as Array<Record<string, unknown>>) ?? []).map((c, i) => {
        const fn = (c.function as { name?: string; arguments?: string | object }) ?? {};
        let args: Record<string, unknown> = {};
        if (typeof fn.arguments === "string") { try { args = fn.arguments.trim() ? JSON.parse(fn.arguments) : {}; } catch { args = { __unparsed: fn.arguments }; } }
        else if (fn.arguments && typeof fn.arguments === "object") args = fn.arguments as Record<string, unknown>;
        return { id: String(c.id ?? `call_${i}`), name: String(fn.name ?? ""), args };
      });
      return { text: typeof msg.content === "string" ? msg.content.trim() : "", calls, raw: msg, usage: { input: usage.prompt_tokens ?? 0, output: usage.completion_tokens ?? 0 }, stop: String(choice.finish_reason ?? "") };
    },
  };
}

export function toOpenAi(system: string, messages: ChatMessage[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "user") out.push({ role: "user", content: m.content });
    else if (m.role === "tool") out.push({ role: "tool", tool_call_id: m.callId, content: m.content });
    else if (m.raw && typeof m.raw === "object") out.push({ ...(m.raw as Record<string, unknown>), role: "assistant" });
    else out.push({ role: "assistant", content: m.content || null, ...(m.calls.length ? { tool_calls: m.calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) });
  }
  return out;
}

// ---- which one ---------------------------------------------------------------------------------------

/**
 * Presets for KESTREL_AGENT. Any other OpenAI-compatible service: KESTREL_AGENT=openai-compatible with
 * KESTREL_AGENT_BASE_URL, KESTREL_AGENT_MODEL and (if it wants one) KESTREL_AGENT_API_KEY.
 */
export const PRESETS: Record<string, { kind: "anthropic" | "openai" | "mock"; base?: string; key?: string; model?: string }> = {
  // A stand-in that plays Haiku's part from the candidate's record, for when there are no API credits (agent/mock.ts).
  mock: { kind: "mock", model: "claude-haiku-5-5" },
  anthropic: { kind: "anthropic", key: "ANTHROPIC_API_KEY", model: "claude-haiku-5-5" },
  deepseek: { kind: "openai", base: "https://api.deepseek.com", key: "DEEPSEEK_API_KEY", model: "deepseek-flash" },
  openrouter: { kind: "openai", base: "https://openrouter.ai/api/v1", key: "OPENROUTER_API_KEY" },
  openai: { kind: "openai", base: "https://api.openai.com/v1", key: "OPENAI_API_KEY" },
  ollama: { kind: "openai", base: "http://localhost:11434/v1" },
  "openai-compatible": { kind: "openai" },
};

export interface AgentConfig { preset: string; provider: ChatProvider }
let warned = false;

/**
 * The agent's model, from the environment. Left unset, the first key present wins: Claude, then DeepSeek.
 * KESTREL_AGENT=off turns the agent off. Returns null (with why) when nothing usable is configured.
 */
export function agentConfig(env: NodeJS.ProcessEnv = process.env, fetcher?: Fetch): AgentConfig | { error: string } {
  let want = (env.KESTREL_AGENT || "").toLowerCase().trim();
  if (want === "off") return { error: "The agent is turned off (KESTREL_AGENT=off)." };
  if (!want) want = env.ANTHROPIC_API_KEY ? "anthropic" : env.DEEPSEEK_API_KEY ? "deepseek" : env.OPENROUTER_API_KEY && env.KESTREL_AGENT_MODEL ? "openrouter" : "";
  if (!want) return { error: "No model for the agent: set ANTHROPIC_API_KEY or DEEPSEEK_API_KEY, or KESTREL_AGENT with its key." };
  const p = PRESETS[want];
  if (!p) return { error: `KESTREL_AGENT=${want} is not one of ${Object.keys(PRESETS).join(", ")}.` };
  const apiKey = env.KESTREL_AGENT_API_KEY || (p.key ? env[p.key] : "") || "";
  const model = env.KESTREL_AGENT_MODEL || p.model || "";
  const base = env.KESTREL_AGENT_BASE_URL || p.base || "";
  const effortRaw = (env.KESTREL_AGENT_EFFORT || "medium").toLowerCase();
  const effort = effortRaw === "none" ? undefined : (["low", "medium", "high", "xhigh", "max"].includes(effortRaw) ? effortRaw : "medium") as Effort;
  if (!model) return { error: `Set KESTREL_AGENT_MODEL for ${want}.` };
  if (p.kind === "mock") return { preset: want, provider: mockModel({ model }) };
  if (p.kind === "anthropic") {
    if (!apiKey) return { error: "ANTHROPIC_API_KEY is not set." };
    // A base URL or a model meant for another service, left set from an earlier setup, would send the agent elsewhere.
    const odd = [env.KESTREL_AGENT_BASE_URL ? `KESTREL_AGENT_BASE_URL=${env.KESTREL_AGENT_BASE_URL}` : "", env.KESTREL_AGENT_MODEL && !/^claude-/i.test(env.KESTREL_AGENT_MODEL) ? `KESTREL_AGENT_MODEL=${env.KESTREL_AGENT_MODEL}` : ""].filter(Boolean);
    if (odd.length && !warned) {
      warned = true;
      console.warn(`[agent] KESTREL_AGENT=anthropic with ${odd.join(" and ")}: is that meant? Unset them to use Claude Haiku (claude-haiku-5-5) directly.`);
    }
    return { preset: want, provider: anthropic({ apiKey, model, effort, baseUrl: env.KESTREL_AGENT_BASE_URL, fetcher }) };
  }
  if (!base) return { error: `Set KESTREL_AGENT_BASE_URL for ${want}.` };
  if (p.key && !apiKey) return { error: `${p.key} is not set.` };
  // Only services known to take it get a reasoning effort; others may reject the unknown field.
  const takesEffort = want === "deepseek" || want === "openai" || env.KESTREL_AGENT_SEND_EFFORT === "1";
  return { preset: want, provider: openaiCompatible({ name: want, baseUrl: base, apiKey, model, effort: takesEffort ? effort : undefined, fetcher }) };
}
