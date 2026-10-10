import { spawn } from "node:child_process";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

/**
 * One function — `structured()` — behind three interchangeable back-ends:
 *
 *   anthropic   Claude API via the official SDK. The production path.
 *   claude-cli  A local `claude -p` (Claude Code) process. For a dev machine without an API key.
 *   mock        No model at all: each task falls back to its deterministic implementation in mock.ts.
 *
 * Callers never branch on the provider except to pick the mock path.
 */
export type Provider = "anthropic" | "claude-cli" | "mock";

export function provider(): Provider {
  const want = process.env.KESTREL_LLM;
  if (want === "mock" || want === "claude-cli") return want;
  if (want === "anthropic") return process.env.ANTHROPIC_API_KEY ? "anthropic" : "mock";
  return process.env.ANTHROPIC_API_KEY ? "anthropic" : "mock";
}

export const MODEL = process.env.KESTREL_MODEL || "claude-opus-5-5";

export class LlmError extends Error {}

let client: Anthropic | null = null;

export interface StructuredRequest<T> {
  system: string;
  user: string;
  schema: z.ZodType<T>;
  /** low for extraction and short answers; medium when quality of prose matters. */
  effort?: "low" | "medium" | "high";
}

export async function structured<T>(req: StructuredRequest<T>): Promise<T> {
  const p = provider();
  if (p === "anthropic") return viaApi(req);
  if (p === "claude-cli") return viaCli(req);
  throw new LlmError("No model configured");
}

async function viaApi<T>({ system, user, schema, effort = "low" }: StructuredRequest<T>): Promise<T> {
  client ??= new Anthropic();
  try {
    const res = await client.beta.messages.parse({
      model: MODEL,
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
    const child = spawn(process.env.KESTREL_CLI_BIN || "claude", args, { stdio: ["pipe", "pipe", "pipe"] });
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
