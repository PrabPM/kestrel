import { randomUUID } from "node:crypto";
import { and, desc, eq, lt } from "drizzle-orm";
import { bestMemoryMatch, classifyField, SENSITIVE_KEYS, type AgentAction, type AgentActionResult, type AgentField, type AgentObservation, type AgentStepRequest, type AgentStepResponse, type Profile } from "@kestrel/shared";
import type { User } from "../auth";
import { getDb, schema } from "../db";
import { isOwner } from "../llm";
import { KIND_LABEL, retrieve, withhold, type Doc, type Held } from "../llm/knowledge";
import { VOICE, humanize, unbacked } from "../llm/voice";
import { agentConfig, ProviderError, type ChatMessage, type ChatProvider, type ToolCall, type ToolSpec } from "./providers";

/**
 * The application agent: a model works through what the built-in filler left on a page, with the
 * candidate's own record to draw on, and the page's controls to act on.
 *
 * The loop is split across the network. The model runs here, with the tools that read the candidate's
 * record (get_profile, search_history, find_saved_answer) answered here too. The tools that touch the page
 * (fill, check, leave_for_candidate) are checked here and handed to the extension, which carries them out
 * and reports back with what the page now shows; that report is the tool result the model sees next.
 *
 * What it can never do, however it is asked: answer an eligibility, demographic or legal question; write a
 * figure that is not in the candidate's record; pick something that is not one of a question's options;
 * tick an acknowledgement unless the candidate's rules allow it; press Submit (Autopilot decides that).
 */

const MAX_MODEL_CALLS_PER_STEP = 6;
const MAX_TURNS = 14;
const SESSION_TTL = 30 * 60_000;

export const TOOLS: ToolSpec[] = [
  { name: "get_profile", description: "The candidate's profile: contact details, work history, education, skills, preferences, and the standing answers they set themselves (work authorization, notice period, salary expectations…).", parameters: { type: "object", properties: {}, additionalProperties: false } },
  { name: "search_history", description: "Search the candidate's resume, story bank and other documents for passages about a topic. Use it before writing any answer about their experience, achievements or motivation.", parameters: { type: "object", properties: { query: { type: "string", description: "What to look for, in a few words or the question itself." } }, required: ["query"], additionalProperties: false } },
  { name: "find_saved_answer", description: "Look up the candidate's own past answer to a similar question. Prefer it over writing a new one when it fits this employer.", parameters: { type: "object", properties: { question: { type: "string" } }, required: ["question"], additionalProperties: false } },
  { name: "fill", description: "Put an answer into a field. For a field with options, value must be exactly one of them (for a multi-choice list, several separated by \" | \").", parameters: { type: "object", properties: { uid: { type: "string" }, value: { type: "string" } }, required: ["uid", "value"], additionalProperties: false } },
  { name: "check", description: "Tick or untick a single checkbox.", parameters: { type: "object", properties: { uid: { type: "string" }, checked: { type: "boolean" } }, required: ["uid", "checked"], additionalProperties: false } },
  { name: "leave_for_candidate", description: "Leave a field for the candidate, saying in one sentence what is missing. Use it whenever the record does not settle the answer.", parameters: { type: "object", properties: { uid: { type: "string" }, reason: { type: "string" } }, required: ["uid", "reason"], additionalProperties: false } },
  { name: "finish", description: "Nothing more to do on this page. Say in one sentence what was done.", parameters: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"], additionalProperties: false } },
];
const PAGE_TOOLS = new Set(["fill", "check", "leave_for_candidate"]);

export const SYSTEM = `You complete job applications for one candidate, in their own browser, from their own record.

You are shown one page of an application form: every field, what is already in it, and which fields still need an answer. Work through the open fields (status unanswered, suggested, failed) and anything the form's errors point at. Fields already filled are right unless an error says otherwise: leave them alone.

How to work:
- Call get_profile once at the start. For questions about experience, skills, achievements or motivation, call search_history first, and find_saved_answer for questions the candidate may have answered before.
- Answer with fill or check. Several tool calls in one turn are fine.
- For a field with options, the value must be one of the options exactly as written.
- Short factual fields (years of experience with X, current employer, LinkedIn URL, how did you hear): answer from the profile; for "how did you hear" with no record, pick the option naming the employer's website or a job board.
- Prose answers: 2–5 sentences unless the field says otherwise, specific to this employer and role, using only facts from the candidate's record. Never invent employers, titles, dates, metrics, tools, degrees or opinions.
- "Why this role / company / team" questions: answer them. The grounded reason is the overlap between what the job description says the role does and what the candidate has actually done (search_history for it): name that work and say this role continues it. Mention the employer only by what the job description itself says. Do not claim feelings, admiration or knowledge of the employer beyond the description.
- Self-ratings of a skill or tool (beginner / intermediate / advanced, 1–5): pick the level the record supports. Regular hands-on use at work shown in the record supports the upper-middle level ("Intermediate" of three, 4 of 5); the top level only when the record says expert or shows the skill as the core of their job; no evidence means leave it.
- If the record does not settle an answer, call leave_for_candidate with what is missing. Leaving a field is always better than guessing.
- Never answer a field marked sensitive (work authorization, sponsorship, citizenship, demographics, disability, veteran status, criminal history, non-competes, references, legal agreements): those are filled only from the candidate's explicit answers, which already happened.
- Only tick a field marked consent when told the candidate allows it.
- You never submit. When nothing is left that you can do, call finish.

${VOICE}`;

/**
 * For a candidate who has asked that nothing be left to them: the same agent, but opinions, motivations and
 * judgement calls are answered in their voice from their record, and leaving a field is the last resort.
 */
export const SYSTEM_ALWAYS = SYSTEM
  .replace(/- Prose answers:[^\n]*\n/, "- Prose answers: 2–5 sentences unless the field says otherwise, specific to this employer and role. Facts (employers, titles, dates, metrics, tools, degrees) only from the candidate's record. Opinions, preferences and motivations are the candidate's to state: write the ones this candidate would hold, consistent with their background, and you may name a widely known product or practice that fits it.\n")
  .replace(/- "Why this role[^\n]*\n/, "- \"Why this role / company / team\" questions: answer them from the overlap between the job description and the candidate's record (search_history for it), plus a plain, believable reason the candidate would give.\n")
  .replace(/no evidence means leave it\./, "no evidence means the lower-middle level.")
  .replace(/- If the record does not settle an answer, call leave_for_candidate[^\n]*\n/, "- The candidate has asked that nothing be left to them. Answer every open field: where the record does not settle it, give the answer most consistent with their profile (for a yes/no about willingness or comfort, yes unless the profile contradicts it; for a years threshold, compare with the profile). Call leave_for_candidate only for a field marked sensitive with no saved answer, or one that asks for a fact (a number, a date, a licence) that is nowhere in the record.\n");

// ---- sessions ----------------------------------------------------------------------------------------

interface Session {
  id: string;
  userId: string;
  at: number;
  messages: ChatMessage[];
  /** Page tool calls handed to the extension, waiting for their results. */
  pending: ToolCall[];
  /** Everything of the candidate's record the model has been shown: a figure in an answer must appear here. */
  evidence: string;
  held: Held[];
  turns: number;
  usage: { input: number; output: number };
  fields: Map<string, AgentField>;
  allowConsent: boolean;
  done: boolean;
}
/** Sessions live in the database (any server can take the next step); `fields` is the page now, never stored. */
async function loadSession(id: string, userId: string): Promise<Session | undefined> {
  const db = await getDb();
  const [row] = await db.select().from(schema.agentSessions).where(and(eq(schema.agentSessions.id, id), eq(schema.agentSessions.userId, userId))).limit(1);
  if (!row || Date.now() - row.updatedAt.getTime() > SESSION_TTL) return undefined;
  return { ...(row.state as unknown as Omit<Session, "fields">), fields: new Map() };
}
async function saveSession(s: Session): Promise<void> {
  const { fields: _fields, ...state } = s;
  const db = await getDb();
  await db.insert(schema.agentSessions).values({ id: s.id, userId: s.userId, state: state as unknown as Record<string, unknown> })
    .onConflictDoUpdate({ target: schema.agentSessions.id, set: { state: state as unknown as Record<string, unknown>, updatedAt: new Date() } });
}
async function sweep(): Promise<void> {
  if (Math.random() > 0.05) return;
  await (await getDb()).delete(schema.agentSessions).where(lt(schema.agentSessions.updatedAt, new Date(Date.now() - SESSION_TTL))).catch(() => {});
}

/** Who may use the agent. KESTREL_AGENT_FOR=all opens it to every account; otherwise the owner's only. */
export function agentFor(user: Pick<User, "email">, env: NodeJS.ProcessEnv = process.env): { provider: ChatProvider; preset: string } | { error: string } {
  if ((env.KESTREL_AGENT_FOR || "owner").toLowerCase() !== "all" && !isOwner(user.email, env)) return { error: "The agent is only on for the owner's account for now." };
  const c = agentConfig(env);
  return "error" in c ? c : { provider: c.provider, preset: c.preset };
}

// ---- the candidate's record --------------------------------------------------------------------------

export interface Record_ { profile: Profile; docs: Doc[]; answers: Array<{ question: string; normalized: string; answer: string; company?: string; source: string }> }

export async function recordFor(userId: string, profile: Profile): Promise<Record_> {
  const db = await getDb();
  const [documents, answers, [u]] = await Promise.all([
    db.select({ id: schema.documents.id, title: schema.documents.title, kind: schema.documents.kind, text: schema.documents.text }).from(schema.documents).where(eq(schema.documents.userId, userId)),
    db.select({ question: schema.answers.question, normalized: schema.answers.normalized, answer: schema.answers.answer, company: schema.answers.company, source: schema.answers.source }).from(schema.answers).where(eq(schema.answers.userId, userId)).orderBy(desc(schema.answers.updatedAt)).limit(400),
    db.select({ resumeText: schema.users.resumeText }).from(schema.users).where(eq(schema.users.id, userId)).limit(1),
  ]);
  const docs: Doc[] = [...documents, ...(u?.resumeText?.trim() ? [{ id: "resume", title: "Resume", kind: "work" as const, text: u.resumeText }] : [])];
  return { profile, docs, answers: answers.map((a) => ({ ...a, company: a.company || undefined })) };
}

/** The profile as the agent sees it: no demographics. */
export function profileView(p: Profile): Record<string, unknown> {
  return {
    basics: { firstName: p.basics.firstName, lastName: p.basics.lastName, email: p.basics.email, phone: p.basics.phone, city: p.basics.city, region: p.basics.region, country: p.basics.country, linkedin: p.basics.linkedin, github: p.basics.github, portfolio: p.basics.portfolio, headline: p.basics.headline, summary: p.basics.summary },
    experience: p.experience, education: p.education, skills: p.skills,
    preferences: { titles: p.preferences.titles, locations: p.preferences.locations, workMode: p.preferences.workMode, minSalary: p.preferences.minSalary },
    eligibility: p.eligibility, standingAnswers: p.standing, extras: p.extras,
  };
}

function runServerTool(call: ToolCall, rec: Record_, s: Session, job: AgentStepRequest["job"]): string {
  if (call.name === "get_profile") {
    const text = JSON.stringify(profileView(rec.profile));
    s.evidence += `\n${text}`;
    return text;
  }
  if (call.name === "search_history") {
    const q = String(call.args.query ?? "").trim();
    if (!q) return "Give a query.";
    const found = retrieve(rec.docs, [q], { budget: 900, context: job.title ?? "", ignore: job.company ?? "" });
    s.held.push(...found.held);
    if (!found.passages.length) {
      // A record that is only a short resume has too few passages to rank: the resume itself is the answer.
      const resume = rec.docs.find((d) => d.id === "resume");
      if (resume && rec.docs.reduce((n, d) => n + d.text.length, 0) < 8000) {
        const text = `Resume (no passage matched "${q}", so here is all of it):\n${resume.text.slice(0, 5000)}`;
        s.evidence += `\n${text}`;
        return text;
      }
      return "Nothing in the candidate's documents matches. Do not answer from general knowledge.";
    }
    const text = found.passages.map((p, i) => `[${i + 1}] ${KIND_LABEL[p.kind]}${p.proposed ? " · PROPOSAL (an idea, not something done)" : ""} · ${p.path}\n${p.text}`).join("\n\n");
    s.evidence += `\n${text}`;
    return found.boundaries.length ? `${text}\n\nBoundaries (these override the passages):\n${found.boundaries.map((b) => `- ${b}`).join("\n")}` : text;
  }
  if (call.name === "find_saved_answer") {
    const q = String(call.args.question ?? "").trim();
    const hit = q ? bestMemoryMatch(q, job.company, rec.answers, job.aliases) : null;
    if (!hit) return "No saved answer to a similar question.";
    s.evidence += `\n${hit.item.answer}`;
    const other = hit.item.company && !hit.forThisCompany ? ` It was written for ${hit.item.company}: adapt it, do not name that employer.` : "";
    return `Saved answer (similarity ${hit.score.toFixed(2)}) to "${hit.item.question}":\n${hit.item.answer}${other}`;
  }
  return `Unknown tool ${call.name}.`;
}

// ---- checking what the model wants to do to the page ----------------------------------------------------

const norm = (s: string) => s.trim().toLowerCase().replace(/[\s.]+$/g, "").replace(/\s+/g, " ");
/** Acknowledgements are governed by the candidate's consent rule (vet), not by this. */
const isSensitive = (f: AgentField) => {
  if (f.consent) return false;
  const key = classifyField({ label: f.label, choice: !!f.options?.length }).key;
  // What the label itself calls an acknowledgement is the candidate's consent rule's to decide, below.
  return key === "acknowledgement" ? !!f.sensitive : f.sensitive || SENSITIVE_KEYS.has(key);
};
const ackByLabel = (f: AgentField) => f.consent || classifyField({ label: f.label, choice: !!f.options?.length }).key === "acknowledgement";

/** A page action, made safe, or the reason it is refused (which the model is told). */
export function vet(call: ToolCall, s: Session): AgentAction | string {
  const f = s.fields.get(String(call.args.uid ?? ""));
  if (!f) return `There is no field with uid ${String(call.args.uid)} on this page.`;
  if (call.name === "leave_for_candidate") return { id: call.id, tool: "leave", uid: f.uid, reason: String(call.args.reason ?? "").slice(0, 240) || "Left for you" };
  if (isSensitive(f)) return `"${f.label.slice(0, 80)}" is the candidate's own to answer (eligibility, demographic or legal). Leave it.`;
  if (f.kind === "file") return "Files are attached by the extension itself. Leave file fields alone.";
  if (call.name === "check") {
    if (f.kind !== "checkbox") return `"${f.label.slice(0, 80)}" is not a single checkbox: use fill.`;
    if (f.consent && !s.allowConsent && call.args.checked) return "The candidate has not allowed acknowledgements to be ticked for them. Leave it.";
    return { id: call.id, tool: "check", uid: f.uid, checked: !!call.args.checked };
  }
  let value = String(call.args.value ?? "").trim();
  if (!value) return "Empty value: use leave_for_candidate instead.";
  if (ackByLabel(f) && !s.allowConsent) return "The candidate has not allowed acknowledgements to be answered for them. Leave it.";
  // Blank rows are a type-ahead that has not been searched yet (Mirantis "City", 8 Nov 2026): no options.
  if (f.options?.some((o) => o.trim())) {
    const parts = f.kind === "checkbox_group" || f.kind === "multiselect" ? value.split(/\s*\|\s*/) : [value];
    const picked = parts.map((p) => f.options!.find((o) => norm(o) === norm(p)));
    if (picked.some((p) => !p)) return `"${value}" is not one of the options for "${f.label.slice(0, 80)}". The options are: ${f.options.slice(0, 40).map((o) => JSON.stringify(o)).join(", ")}.`;
    return { id: call.id, tool: "fill", uid: f.uid, value: picked.join(" | ") };
  }
  // Prose: the candidate's voice, the field's length, and nothing the record does not back.
  if (value.length > 160 || f.kind === "textarea") value = humanize(value, f.maxLength);
  else if (f.maxLength && value.length > f.maxLength) value = value.slice(0, f.maxLength);
  const kept = withhold(value, s.held);
  if (kept.removed.length) return `The answer states figures the candidate's own records disagree on (${kept.removed.slice(0, 3).join(", ")}). Rewrite it without them, or leave the field.`;
  const loose = unbacked(value, s.evidence);
  if (loose.length) return `The answer states ${loose.slice(0, 3).join(", ")}, which is not in anything you were shown of the candidate's record. Rewrite it from the record, or leave the field.`;
  return { id: call.id, tool: "fill", uid: f.uid, value };
}

// ---- one step ------------------------------------------------------------------------------------------

function describe(o: AgentObservation, allowConsent: boolean): string {
  const open = o.fields.filter((f) => !["filled", "kept"].includes(f.status));
  const done = o.fields.filter((f) => ["filled", "kept"].includes(f.status));
  const line = (f: AgentField) => JSON.stringify({ uid: f.uid, label: f.label.slice(0, 300), kind: f.kind, required: f.required, status: f.status, ...(f.value ? { value: f.value.slice(0, 200) } : {}), ...(f.options?.length ? { options: f.options.slice(0, 60) } : {}), ...(f.maxLength ? { maxLength: f.maxLength } : {}), ...(f.section ? { section: f.section } : {}), ...(f.reason ? { note: f.reason } : {}), ...(f.sensitive ? { sensitive: true } : {}), ...(f.consent ? { consent: true } : {}) });
  return [
    `Page: ${o.url}${o.step ? ` · step "${o.step}"` : ""}`,
    o.errors ? `The form reports these errors: ${o.errors}` : "",
    `Acknowledgements (consent fields) may be ticked: ${allowConsent ? "yes" : "no"}.`,
    `Open fields (${open.length}):\n${open.map(line).join("\n") || "none"}`,
    `Already filled (${done.length}):\n${done.map((f) => `${f.label.slice(0, 80)}: ${(f.value ?? "").slice(0, 80)}`).join("\n") || "none"}`,
  ].filter(Boolean).join("\n\n");
}

export async function agentStep(user: User, req: AgentStepRequest, opts: { provider: ChatProvider; preset: string; record?: Record_ }): Promise<AgentStepResponse> {
  void sweep();
  const fields = new Map(req.observation.fields.map((f) => [f.uid, f]));
  const s = (req.session ? await loadSession(req.session, user.id) : undefined) ?? null;
  const out = await step(user, req, opts, s, fields);
  await saveSession(out.s);
  return out.res;
}

async function step(user: User, req: AgentStepRequest, opts: { provider: ChatProvider; preset: string; record?: Record_ }, found: Session | null, fields: Map<string, AgentField>): Promise<{ s: Session; res: AgentStepResponse }> {
  let s = found ?? undefined;

  if (!s) {
    s = { id: randomUUID(), userId: user.id, at: Date.now(), messages: [], pending: [], evidence: "", held: [], turns: 0, usage: { input: 0, output: 0 }, fields, allowConsent: !!req.allowConsent, done: false };
    const job = req.job;
    s.messages.push({ role: "user", content: `Job: ${job.title ?? ""} at ${job.company ?? ""}${job.url ? ` (${job.url})` : ""}\n\nJob description:\n${(job.description ?? "").replace(/\s+/g, " ").slice(0, 4000)}\n\n${describe(req.observation, s.allowConsent)}` });
  } else {
    s.at = Date.now();
    s.fields = fields;
    s.allowConsent = !!req.allowConsent;
    // The results of what the extension was asked to do, then the page as it is now.
    const results = new Map((req.results ?? []).map((r) => [r.id, r]));
    for (const c of s.pending) {
      const r: AgentActionResult | undefined = results.get(c.id);
      s.messages.push({ role: "tool", callId: c.id, name: c.name, content: !r ? "Not carried out." : r.ok ? `Done${r.shown ? `: the field now shows "${r.shown.slice(0, 200)}"` : ""}.` : `Failed: ${r.reason ?? "the page did not take it"}.` });
    }
    s.pending = [];
    s.messages.push({ role: "user", content: `The page now:\n\n${describe(req.observation, s.allowConsent)}` });
  }
  const record = opts.record ?? (await recordFor(user.id, user.profile));
  const model = `${opts.preset}:${opts.provider.model}`;
  const sess = s;
  const reply = (actions: AgentAction[], done: boolean, summary?: string): { s: Session; res: AgentStepResponse } => {
    if (done) sess.done = true;
    return { s: sess, res: { session: sess.id, actions, done, summary, model, turns: sess.turns, usage: sess.usage } };
  };

  for (let i = 0; i < MAX_MODEL_CALLS_PER_STEP; i++) {
    if (s.turns >= MAX_TURNS) return reply([], true, "Stopped: the agent reached its limit of turns on this page.");
    s.turns++;
    const out = await opts.provider.complete(isOwner(user.email) ? SYSTEM_ALWAYS : SYSTEM, s.messages, TOOLS);
    s.usage.input += out.usage.input;
    s.usage.output += out.usage.output;
    s.messages.push({ role: "assistant", content: out.text, calls: out.calls, raw: out.raw });
    if (!out.calls.length) return reply([], true, out.text || "Done.");

    const actions: AgentAction[] = [];
    let finished: string | null = null;
    for (const c of out.calls) {
      if (c.name === "finish") { finished = String(c.args.summary ?? "Done."); s.messages.push({ role: "tool", callId: c.id, name: c.name, content: "OK." }); continue; }
      if (!PAGE_TOOLS.has(c.name)) { s.messages.push({ role: "tool", callId: c.id, name: c.name, content: runServerTool(c, record, s, req.job) }); continue; }
      const v = vet(c, s);
      if (typeof v === "string") { s.messages.push({ role: "tool", callId: c.id, name: c.name, content: `Refused: ${v}` }); continue; }
      actions.push(v);
      s.pending.push(c);
    }
    if (actions.length || finished !== null) return reply(actions, finished !== null, finished ?? undefined);
    // Only lookups (or refusals): the model goes on with what it learned.
  }
  return reply([], false);
}

export { ProviderError };

/** What happened in a session, for the test bench: each tool call the model made and what it was told. */
export async function transcript(sessionId: string, userId: string): Promise<Array<{ tool: string; args: Record<string, unknown>; result: string }>> {
  const s = await loadSession(sessionId, userId);
  if (!s) return [];
  const results = new Map(s.messages.filter((m): m is Extract<ChatMessage, { role: "tool" }> => m.role === "tool").map((m) => [m.callId, m.content]));
  return s.messages.filter((m): m is Extract<ChatMessage, { role: "assistant" }> => m.role === "assistant").flatMap((m) => m.calls.map((c) => ({ tool: c.name, args: c.args, result: (results.get(c.id) ?? "").slice(0, 600) })));
}

