import { ProfileSchema, emptyProfile, normalizeQuestion, type AgentField, type Profile } from "@kestrel/shared";

/**
 * Shared pieces of the agent tests: the owner's record as the seed holds it (the facts the rules are about), an account
 * in a memory database, and a scripted model served over Anthropic's wire format. No network: every "model" is a script.
 */
process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";

export function ownerProfile(over: Partial<Profile> = {}): Profile {
  const base = emptyProfile();
  return ProfileSchema.parse({
    ...base,
    basics: { ...base.basics, firstName: "Prabhjot Singh", lastName: "Ahluwalia", email: "owner@example.com", phone: "4706312844", address: "1264 Barnes St NW", city: "Atlanta", region: "Georgia", postalCode: "30318", country: "United States", linkedin: "https://www.linkedin.com/in/prabhjot-ahluwalia", github: "https://github.com/PrabPM" },
    experience: [
      { company: "WebMD", title: "Senior Product Manager", startDate: "2026-08", current: true, bullets: ["Work on data products and onboarding"] },
      { company: "Paytm", title: "Senior Product Manager", startDate: "2021-04", endDate: "2025-12", bullets: ["Led monetization for merchant payments; grew take rate by 18 basis points"] },
    ],
    education: [{ school: "Georgia Institute of Technology", degree: "Master of Science", field: "Computer Science", startDate: "2018-08", endDate: "2020-05" }],
    skills: ["Payments", "Fintech", "SQL", "Python", "LangChain"],
    preferences: { ...base.preferences, workMode: "any" },
    eligibility: { ...base.eligibility, over18: "yes" },
    standing: { ...base.standing, referredBy: "NA" },
    extras: { ...base.extras, yearsExperience: 5, salaryMin: 150000, salaryMax: 200000, salaryCurrency: "USD", languages: ["English", "Hindi"] },
    ...over,
  });
}

export async function makeUser(email: string, profile: Profile, answers: Array<{ question: string; answer: string; source?: "user" | "ai_accepted"; company?: string }> = [], resumeText = "WebMD — Senior Product Manager. Paytm — Senior Product Manager. Led monetization for merchant payments; grew take rate by 18 basis points.") {
  const { getDb, schema } = await import("@/lib/db");
  const { autopilotSettings } = await import("@/lib/db/schema");
  const db = await getDb();
  const [u] = await db.insert(schema.users).values({ email, passwordHash: "x", profile, families: [], onboarded: true, autopilot: autopilotSettings(undefined), resumeText }).returning();
  for (const a of answers) await db.insert(schema.answers).values({ userId: u.id, question: a.question, normalized: normalizeQuestion(a.question, a.company), answer: a.answer, source: a.source ?? "user", company: a.company ?? "" });
  return { ...u, profile: ProfileSchema.parse(u.profile), autopilot: autopilotSettings(u.autopilot) };
}

export type Call = { name: string; args: Record<string, unknown> };
/** What a scripted model sends back for one request: its tool calls, and (optionally) a stop reason and its details. */
export type Turn = Call[] | { calls: Call[]; stop?: string; details?: Record<string, unknown> };
/** The script: given the conversation so far (as JSON text) and the request, the model's next turn. */
export type Policy = (transcript: string, body: AnthropicBody, n: number) => Turn;
export interface AnthropicBody { model: string; system: Array<{ type: string; text: string; cache_control?: unknown }>; cache_control?: unknown; messages: Array<{ role: string; content: Array<Record<string, unknown>> }>; tools: Array<{ name: string; strict?: boolean }>; max_tokens: number; output_config?: unknown }

/** The policy over Anthropic's Messages API, with a thinking block on every reply (sent back as it came). */
export function anthropicServer(policy: Policy, seen: AnthropicBody[]) {
  let id = 0;
  return (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as AnthropicBody;
    seen.push(body);
    const turn = policy(JSON.stringify(body.messages), body, seen.length);
    const { calls, stop, details } = Array.isArray(turn) ? { calls: turn, stop: undefined, details: undefined } : turn;
    const content = [{ type: "thinking", thinking: "plan", signature: "sig" }, ...calls.map((c) => ({ type: "tool_use", id: `toolu_${++id}`, name: c.name, input: c.args }))];
    return new Response(JSON.stringify({ content, stop_reason: stop ?? (calls.length ? "tool_use" : "end_turn"), ...(details ? { stop_details: details } : {}), usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50 } }), { status: 200 });
  }) as unknown as typeof fetch;
}

/** The text of the first user message of a request: the job, the facts, the record and the page. */
export const firstText = (b: AnthropicBody) => String((b.messages[0].content.find((c) => c.type === "text") as { text?: string })?.text ?? "");
/** The tool results in a request, by the tool_use id they answer. */
export function toolResults(b: AnthropicBody): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of b.messages) for (const c of m.content) if (c.type === "tool_result") out.set(String(c.tool_use_id), String(c.content));
  return out;
}
/** Each tool call the model made in a request's history, with what it was told back. */
export function exchanges(b: AnthropicBody): Array<{ name: string; input: Record<string, unknown>; result?: string }> {
  const told = toolResults(b);
  return b.messages.flatMap((m) => m.content.filter((c) => c.type === "tool_use").map((c) => ({ name: String(c.name), input: c.input as Record<string, unknown>, result: told.get(String(c.id)) })));
}

export const open = (uid: string, label: string, kind: string, extra: Partial<AgentField> = {}): AgentField => ({ uid, label, kind, required: true, status: "unanswered", ...extra });
