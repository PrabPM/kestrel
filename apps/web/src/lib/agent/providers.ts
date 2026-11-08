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
export interface Completion { text: string; calls: ToolCall[]; raw: unknown; usage: { input: number; output: number }; stop: string }

export interface ChatProvider {
  /** "anthropic", "deepseek", "openrouter"… */
  name: string;
  model: string;
  complete(system: string, messages: ChatMessage[], tools: ToolSpec[]): Promise<Completion>;
}

export class ProviderError extends Error {
  constructor(message: string, public status?: number) { super(message); }
}

type Fetch = typeof fetch;
const TIMEOUT = 120_000;

async function post(fetcher: Fetch, url: string, headers: Record<string, string>, body: unknown, who: string): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetcher(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT) });
  } catch (e) {
    throw new ProviderError(`${who} could not be reached (${e instanceof Error ? e.message : "network"})`);
  }
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 300);
    try { const j = JSON.parse(text); msg = j?.error?.message ?? j?.message ?? msg; } catch { /* not JSON */ }
    throw new ProviderError(res.status === 401 || res.status === 403 ? `${who} rejected the API key` : res.status === 429 ? `${who} is rate-limiting: try again shortly` : `${who} error ${res.status}: ${msg}`, res.status);
  }
  try { return JSON.parse(text); } catch { throw new ProviderError(`${who} returned something that is not JSON`); }
}

// ---- Anthropic ---------------------------------------------------------------------------------------

export function anthropic(opts: { apiKey: string; model: string; effort?: "low" | "medium" | "high"; baseUrl?: string; maxTokens?: number; fetcher?: Fetch }): ChatProvider {
  const base = (opts.baseUrl || "https://api.anthropic.com").replace(/\/$/, "");
  const f = opts.fetcher ?? fetch;
  return {
    name: "anthropic",
    model: opts.model,
    async complete(system, messages, tools) {
      const body: Record<string, unknown> = {
        model: opts.model,
        max_tokens: opts.maxTokens ?? 8000,
        system,
        messages: toAnthropic(messages),
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
      };
      if (opts.effort) body.output_config = { effort: opts.effort };
      const r = await post(f, `${base}/v1/messages`, { "x-api-key": opts.apiKey, "anthropic-version": "2023-06-01" }, body, "Anthropic");
      const content = (r.content as Array<Record<string, unknown>>) ?? [];
      const usage = (r.usage as { input_tokens?: number; output_tokens?: number }) ?? {};
      return {
        text: content.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("\n").trim(),
        calls: content.filter((b) => b.type === "tool_use").map((b) => ({ id: String(b.id), name: String(b.name), args: (b.input as Record<string, unknown>) ?? {} })),
        raw: content,
        usage: { input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0 },
        stop: String(r.stop_reason ?? ""),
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

export function openaiCompatible(opts: { name: string; baseUrl: string; apiKey?: string; model: string; effort?: "low" | "medium" | "high"; maxTokens?: number; extra?: Record<string, unknown>; fetcher?: Fetch }): ChatProvider {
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
  const effort = effortRaw === "none" ? undefined : (["low", "medium", "high"].includes(effortRaw) ? effortRaw : "medium") as "low" | "medium" | "high";
  if (!model) return { error: `Set KESTREL_AGENT_MODEL for ${want}.` };
  if (p.kind === "mock") return { preset: want, provider: mockModel({ model }) };
  if (p.kind === "anthropic") {
    if (!apiKey) return { error: "ANTHROPIC_API_KEY is not set." };
    return { preset: want, provider: anthropic({ apiKey, model, effort, baseUrl: env.KESTREL_AGENT_BASE_URL, fetcher }) };
  }
  if (!base) return { error: `Set KESTREL_AGENT_BASE_URL for ${want}.` };
  if (p.key && !apiKey) return { error: `${p.key} is not set.` };
  // Only services known to take it get a reasoning effort; others may reject the unknown field.
  const takesEffort = want === "deepseek" || want === "openai" || env.KESTREL_AGENT_SEND_EFFORT === "1";
  return { preset: want, provider: openaiCompatible({ name: want, baseUrl: base, apiKey, model, effort: takesEffort ? effort : undefined, fetcher }) };
}
