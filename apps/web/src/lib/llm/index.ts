import { spawn } from "node:child_process";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

/**
 * One function — `structured()` — behind interchangeable back-ends:
 *
 *   gateway     Any service that speaks the OpenAI chat-completions protocol and lists its models:
 *               OpenRouter, OpenCode Zen, Groq, a local Ollama… Hundreds of models behind one key, several
 *               of them free at any given time. Which model answers is a setting, not code: by default the
 *               free ones the service lists today, best first, each tried in turn.
 *   anthropic   Claude API via the official SDK.
 *   claude-cli  A local `claude -p` (Claude Code) process. For a dev machine without an API key.
 *   mock        No model at all: each task falls back to its deterministic implementation in mock.ts.
 *
 * Callers never branch on the provider except to pick the mock path.
 *
 * Whose model it is: a gateway key and a local Claude are the operator's own allowance (a free tier is a
 * few dozen requests a day, and free endpoints may keep what they are sent). They work for the accounts
 * named in KESTREL_OWNER_EMAIL and for nobody else. Every other account gets the metered Claude API if
 * the server has a key for it, and otherwise the built-in drafter, until it brings a key of its own.
 * `backendFor()` is the one place that decides, and the one place a per-user key will plug in.
 */
export type Provider = "gateway" | "anthropic" | "claude-cli" | "mock";

/**
 * Model gateways with a preset. Anything else is `KESTREL_LLM=openai-compatible` with
 * KESTREL_LLM_BASE_URL (and KESTREL_LLM_API_KEY if the service wants one).
 */
const GATEWAYS: Record<string, { base: string; key: string; free: (m: GatewayModel) => boolean }> = {
  // Free models carry a zero price in the listing. `openrouter/free` is the service's own router over them.
  openrouter: { base: "https://openrouter.ai/api/v1", key: "OPENROUTER_API_KEY", free: (m) => Number(m.pricing?.prompt) === 0 && Number(m.pricing?.completion) === 0 },
  // Zen names its free models; a few of them answer on other endpoints than chat completions.
  opencode: { base: "https://opencode.ai/zen/v1", key: "OPENCODE_API_KEY", free: (m) => /(-free$|^big-pickle$)/.test(m.id) && !/^(muse|jev)/.test(m.id) },
};

interface GatewayModel {
  id: string;
  created?: number;
  context_length?: number;
  pricing?: { prompt?: string; completion?: string };
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  supported_parameters?: string[];
}

export interface Gateway { name: string; base: string; key: string; models: string[] | "free"; free: (m: GatewayModel) => boolean }

/** The gateway the environment asks for, or null. A named gateway with no key is not configured. */
export function gateway(env: NodeJS.ProcessEnv = process.env): Gateway | null {
  const want = (env.KESTREL_LLM || "").toLowerCase();
  const listed = (env.KESTREL_LLM_MODELS || "").split(",").map((m) => m.trim()).filter(Boolean);
  const models: Gateway["models"] = listed.length && listed[0] !== "free" ? listed : "free";
  const preset = GATEWAYS[want] ? want : !want || want === "gateway" ? Object.keys(GATEWAYS).find((g) => env[GATEWAYS[g].key]) : undefined;
  if (preset) {
    const g = GATEWAYS[preset];
    const key = env.KESTREL_LLM_API_KEY || env[g.key] || "";
    return key ? { name: preset, base: (env.KESTREL_LLM_BASE_URL || g.base).replace(/\/$/, ""), key, models, free: g.free } : null;
  }
  if (want === "openai-compatible" && env.KESTREL_LLM_BASE_URL) {
    return { name: new URL(env.KESTREL_LLM_BASE_URL).hostname, base: env.KESTREL_LLM_BASE_URL.replace(/\/$/, ""), key: env.KESTREL_LLM_API_KEY || "", models, free: (m) => Number(m.pricing?.prompt) === 0 || /free/i.test(m.id) };
  }
  return null;
}

/** What answers for one account. */
export interface Backend { provider: Provider; gateway?: Gateway }

/** Is this the account the operator's own model allowance is for? Nobody is, until KESTREL_OWNER_EMAIL says who. */
export function isOwner(email: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const owners = (env.KESTREL_OWNER_EMAIL || "").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
  return !!email && owners.includes(email.trim().toLowerCase());
}

/**
 * Accounts the operator lends their Claude key to for drafting (KESTREL_MODEL_FOR, comma-separated emails),
 * with the owner's "always answer" drafting, and nothing else of the owner's: no operator views, no metering
 * change, never the free gateway. Added for a supervised UAT on a second candidate (2026-10-30).
 */
export function hasModelAccess(email: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (isOwner(email, env)) return true;
  const guests = (env.KESTREL_MODEL_FOR || "").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
  return !!email && guests.includes(email.trim().toLowerCase());
}

/**
 * The model back-end for an account, by its sign-in email. Called with no email it answers for
 * "anyone", which is never the gateway: a caller that forgets to say who is asking cannot spend the
 * owner's allowance or send a stranger's history to a free endpoint.
 */
export function backendFor(email?: string | null, env: NodeJS.ProcessEnv = process.env): Backend {
  const want = (env.KESTREL_LLM || "").toLowerCase();
  if (want === "mock") return { provider: "mock" };
  // KESTREL_ANTHROPIC_FOR=owner keeps a Claude key to the owner's account, like the gateway: the operator's
  // own credits (a subscriber's monthly API allowance, say) answer for them and nobody else.
  const ownerOnly = (env.KESTREL_ANTHROPIC_FOR || "").toLowerCase() === "owner";
  const metered: Backend = env.ANTHROPIC_API_KEY && (!ownerOnly || hasModelAccess(email, env)) ? { provider: "anthropic" } : { provider: "mock" };
  if (!isOwner(email, env)) return metered;
  if (want === "claude-cli") return { provider: "claude-cli" };
  if (want === "anthropic") return metered;
  const g = gateway(env);
  // Nothing asked for: whichever key is present. A paid Claude key is taken to be deliberate.
  if (!want) return env.ANTHROPIC_API_KEY ? metered : g ? { provider: "gateway", gateway: g } : metered;
  return g ? { provider: "gateway", gateway: g } : { provider: "mock" };
}

/** Read when a request is made, not at import: a script that loads .env.local after its imports still gets the model it names. */
export const claudeModel = () => process.env.KESTREL_MODEL || "claude-opus-5-5";

export class LlmError extends Error {}

let client: Anthropic | null = null;

export interface StructuredRequest<T> {
  system: string;
  user: string;
  schema: z.ZodType<T>;
  /** low for extraction and short answers; medium when quality of prose matters. */
  effort?: "low" | "medium" | "high";
  /** A Claude model for this task only (the API back-end); otherwise KESTREL_MODEL. */
  model?: string;
}

export async function structured<T>(req: StructuredRequest<T>, backend: Backend = backendFor(null)): Promise<T> {
  if (backend.provider === "gateway" && backend.gateway) return viaGateway(req, backend.gateway);
  if (backend.provider === "anthropic") return viaApi(req);
  if (backend.provider === "claude-cli") return viaCli(req);
  throw new LlmError("No model configured");
}

// ---- gateways -------------------------------------------------------------------------------------

/** Not for writing prose: image, audio and music models, moderation models, embedders, rerankers. */
const NOT_A_WRITER = /safety|guard|moderation|embed|rerank|lyria|imagen|whisper|tts|speech|audio|vision-only|\bclip\b|image-|video/i;
const LIST_TTL = 6 * 3600_000;
const lists = new Map<string, { at: number; models: GatewayModel[] }>();
/** Models that failed recently are tried last for a while: free capacity comes and goes by the hour. */
const cooling = new Map<string, number>();
let lastModel = "";
/** Which model produced the last answer (for the log, and for whoever is choosing between them). */
export const answeredBy = () => lastModel;

async function listModels(g: Gateway): Promise<GatewayModel[]> {
  const hit = lists.get(g.base);
  if (hit && Date.now() - hit.at < LIST_TTL) return hit.models;
  try {
    const res = await fetch(`${g.base}/models`, { headers: g.key ? { authorization: `Bearer ${g.key}` } : {}, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as { data?: GatewayModel[] } | GatewayModel[];
    const models = (Array.isArray(body) ? body : body.data ?? []).filter((m) => m && typeof m.id === "string");
    lists.set(g.base, { at: Date.now(), models });
    return models;
  } catch {
    return hit?.models ?? [];
  }
}

/** How much model there is behind a name, read off the name: "…-120b-…" is bigger than "…-26b-…". A rough guide, nothing more. */
const size = (id: string) => Math.max(0, ...[...id.matchAll(/(\d+(?:\.\d+)?)b\b/gi)].map((m) => Number(m[1])).filter((n) => n < 2000));

/**
 * The models to try, in order. A list in KESTREL_LLM_MODELS is used as given. Otherwise: what the
 * gateway lists as free today, biggest and newest first, then the gateway's own "any free model" router.
 * Promotions come and go; nothing here names a model.
 */
export async function modelChain(g: Gateway, now = Date.now()): Promise<Array<{ id: string; json: boolean }>> {
  const listed = await listModels(g);
  const byId = new Map(listed.map((m) => [m.id, m]));
  const json = (id: string) => !!byId.get(id)?.supported_parameters?.some((p) => p === "response_format" || p === "structured_outputs");
  let ids: string[];
  if (g.models !== "free") ids = g.models;
  else {
    const text = (m: GatewayModel) => !m.architecture || ((m.architecture.output_modalities ?? ["text"]).includes("text") && (m.architecture.input_modalities ?? ["text"]).includes("text"));
    const free = listed.filter((m) => g.free(m) && text(m) && !NOT_A_WRITER.test(m.id) && (m.context_length ?? 32_000) >= 16_000 && !/^openrouter\//.test(m.id));
    const score = (m: GatewayModel) => Math.min(size(m.id), 600) + (json(m.id) ? 40 : 0) + Math.min(30, ((m.created ?? 0) - 1.7e9) / 3e6) - (/\b(nano|mini|small|lite|xs)\b/i.test(m.id) ? 25 : 0) - (/code|coder/i.test(m.id) ? 60 : 0);
    ids = free.sort((a, b) => score(b) - score(a)).slice(0, 4).map((m) => m.id);
    if (byId.has("openrouter/free") || g.name === "openrouter") ids.push("openrouter/free");
  }
  const cool = (id: string) => (cooling.get(id) ?? 0) > now;
  return [...ids.filter((id) => !cool(id)), ...ids.filter(cool)].map((id) => ({ id, json: json(id) }));
}

/** The JSON object in a model's reply: free models wrap it in a code fence, or in a sentence, as often as not. */
export function jsonIn(text: string): unknown {
  const t = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(t)?.[1];
  for (const candidate of [fenced, t, t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)]) {
    if (!candidate) continue;
    try { return JSON.parse(candidate); } catch { /* next shape */ }
  }
  throw new LlmError("The model did not return JSON");
}

async function viaGateway<T>({ system, user, schema }: StructuredRequest<T>, g: Gateway): Promise<T> {
  const chain = await modelChain(g);
  if (!chain.length) throw new LlmError(`${g.name} lists no model to use — set KESTREL_LLM_MODELS`);
  const shape = JSON.stringify(z.toJSONSchema(schema));
  const messages = [
    { role: "system", content: `${system}\n\nReply with one JSON object and nothing else: no code fence, no commentary. It must validate against this JSON Schema:\n${shape}` },
    { role: "user", content: user },
  ];
  let why = "";
  // Each model gets one go. A free model that is busy, or that cannot hold the shape, is skipped for a while.
  for (const m of chain.slice(0, 4)) {
    try {
      const res = await fetch(`${g.base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(g.key ? { authorization: `Bearer ${g.key}` } : {}), "http-referer": "https://github.com/EngineeringEverday/kestrel", "x-title": "Kestrel" },
        body: JSON.stringify({ model: m.id, messages, temperature: 0.4, max_tokens: 4000, ...(m.json ? { response_format: { type: "json_object" } } : {}) }),
        signal: AbortSignal.timeout(60_000),
      });
      if (res.status === 401 || res.status === 403) throw new LlmError(`${g.name} rejected the API key`);
      if (!res.ok) {
        // 402: out of credit (a model that stopped being free); 429: the free allowance for now; 5xx: the provider behind it.
        cooling.set(m.id, Date.now() + (res.status === 429 ? 10 : 30) * 60_000);
        why = `${m.id}: ${res.status}`;
        continue;
      }
      const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }>; error?: { message?: string } };
      const text = body.choices?.[0]?.message?.content ?? "";
      if (!text.trim()) { cooling.set(m.id, Date.now() + 10 * 60_000); why = `${m.id}: ${body.error?.message ?? "empty reply"}`; continue; }
      const parsed = schema.safeParse(jsonIn(text));
      if (!parsed.success) { cooling.set(m.id, Date.now() + 60 * 60_000); why = `${m.id}: wrong shape`; continue; }
      lastModel = `${g.name}:${m.id}`;
      return parsed.data;
    } catch (e) {
      if (e instanceof LlmError && /API key/.test(e.message)) throw e;
      cooling.set(m.id, Date.now() + 10 * 60_000);
      why = `${m.id}: ${e instanceof Error ? e.message : "failed"}`;
    }
  }
  throw new LlmError(`No model on ${g.name} answered (${why})`);
}

async function viaApi<T>({ system, user, schema, effort = "low", model }: StructuredRequest<T>): Promise<T> {
  client ??= new Anthropic();
  try {
    const res = await client.beta.messages.parse({
      model: model || claudeModel(),
      max_tokens: 16000,
      // If a safety classifier declines, retry server-side on Anthropic's recommended fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      messages: [{ role: "user", content: user }],
      output_config: { effort, format: betaZodOutputFormat(schema) },
    });
    if (res.stop_reason === "refusal") throw new LlmError("The model declined this request");
    if (res.stop_reason === "max_tokens" || res.parsed_output == null) throw new LlmError("The model returned an incomplete answer");
    lastModel = `anthropic:${res.model}`;
    return res.parsed_output as T;
  } catch (e) {
    if (e instanceof LlmError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new LlmError("ANTHROPIC_API_KEY was rejected");
    if (e instanceof Anthropic.RateLimitError) throw new LlmError("The AI service is busy — try again in a moment");
    if (e instanceof Anthropic.APIError) throw new LlmError(`AI request failed (${e.status ?? "network"})`);
    throw e;
  }
}

/** Runs `claude -p` with the prompt on stdin and expects a single JSON object back. */
async function viaCli<T>({ system, user, schema }: StructuredRequest<T>): Promise<T> {
  const prompt = `${system}\n\n${user}\n\nRespond with one JSON object and nothing else. It must validate against this JSON Schema:\n${JSON.stringify(z.toJSONSchema(schema))}`;
  const stdout = await new Promise<string>((resolve, reject) => {
    const args = ["-p", "--output-format", "json"];
    if (process.env.KESTREL_CLI_MODEL) args.push("--model", process.env.KESTREL_CLI_MODEL);
    // A command name, not a file: told so, so the production build does not trace the whole project into its bundle.
    const child = spawn(/* turbopackIgnore: true */ process.env.KESTREL_CLI_BIN || "claude", args, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    const timer = setTimeout(() => { child.kill(); reject(new LlmError("Local Claude timed out")); }, 120_000);
    child.stdout.on("data", (d) => (out += d));
    child.on("error", () => { clearTimeout(timer); reject(new LlmError("Could not start the `claude` CLI — is Claude Code installed?")); });
    child.on("close", () => { clearTimeout(timer); resolve(out); });
    child.stdin.end(prompt);
  });
  let envelope: { is_error?: boolean; result?: string };
  try { envelope = JSON.parse(stdout); } catch { throw new LlmError("Local Claude returned unreadable output"); }
  if (envelope.is_error || !envelope.result) throw new LlmError(`Local Claude: ${envelope.result || "no result"}`);
  const json = /\{[\s\S]*\}/.exec(envelope.result)?.[0];
  if (!json) throw new LlmError("Local Claude did not return JSON");
  const parsed = schema.safeParse(JSON.parse(json));
  if (!parsed.success) throw new LlmError("Local Claude returned JSON in the wrong shape");
  return parsed.data;
}
