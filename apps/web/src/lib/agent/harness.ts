import { randomUUID } from "node:crypto";
import { and, desc, eq, lt } from "drizzle-orm";
import { AI_ATTESTATION, MEMORY_AUTO, MEMORY_SUGGEST, bestMemoryMatch, classifyField, normText, ownerOnly, SENSITIVE_KEYS, type AgentAction, type AgentActionResult, type AgentField, type AgentObservation, type AgentStepRequest, type AgentStepResponse, type Profile } from "@kestrel/shared";
import type { User } from "../auth";
import { getDb, schema } from "../db";
import { isOwner } from "../llm";
import { KIND_LABEL, retrieve, withhold, type Doc, type Held } from "../llm/knowledge";
import { ownField, yearsSubject } from "../llm/mock";
import { VOICE, humanize, unbacked } from "../llm/voice";
import { jobText, postingFacts, postingLine, recordFacts } from "./context";
import { fit, formatOf } from "./format";
import { agentConfig, ProviderError, type ChatMessage, type ChatProvider, type Completion, type ToolCall, type ToolSpec } from "./providers";

/**
 * The application agent: a model works through what the built-in filler left on a page, with the
 * candidate's own record to draw on, and the page's controls to act on.
 *
 * The loop is split across the network. The model runs here, with the tools that read the candidate's
 * record (get_profile, search_history, find_saved_answer) answered here too. The tools that touch the page
 * (fill, check, leave_for_candidate) are checked here and handed to the extension, which carries them out
 * and reports back with what the page now shows; that report is the tool result the model sees next.
 *
 * What it can never do, however it is asked: answer an eligibility, demographic or legal question, or one only the
 * candidate answers (ownerOnly: proficiency, debarment, cover letters, AI-use promises…); write a figure, link or
 * phone number that is not in the candidate's record; pick something that is not one of a question's options; tick
 * an acknowledgement unless the candidate's rules allow it, or a tick box nobody recognises; press Submit (Autopilot
 * decides that). What it writes is put in the field's own format (format.ts) or refused with what to give instead.
 */

const MAX_MODEL_CALLS_PER_STEP = 6;
/** The extension polls a step for 170 s: a step answers by this, with whatever it has. (An object, so tests can shorten it.) */
export const limits = { stepDeadline: 140_000 };
const SESSION_TTL = 30 * 60_000;
/** Turns per session (one page): enough for a lookup turn, an answer turn and a repair per few fields. */
const turnBudget = (askable: number) => Math.min(30, 8 + 2 * askable);

export const TOOLS: ToolSpec[] = [
  { name: "get_profile", description: "The candidate's profile: contact details, work history, education, skills, preferences, the standing answers they set themselves, and facts worked out from it. The first message already holds it: call this only if you need it again.", parameters: { type: "object", properties: {}, additionalProperties: false } },
  { name: "search_history", description: "Search the candidate's resume, story bank and other documents for passages about a topic. Use it before writing any answer about their experience, achievements or motivation.", parameters: { type: "object", properties: { query: { type: "string", description: "What to look for, in a few words or the question itself." } }, required: ["query"], additionalProperties: false } },
  { name: "find_saved_answer", description: "Look up the candidate's own past answer to a similar question. Prefer it over writing a new one when it fits this employer.", parameters: { type: "object", properties: { question: { type: "string" } }, required: ["question"], additionalProperties: false } },
  { name: "fill", description: "Put an answer into a field, in the field's format. For a field with options, value must be exactly one of them (for a checkbox_group or multiselect, several separated by \" | \"). Not for a single checkbox: use check.", parameters: { type: "object", properties: { uid: { type: "string" }, value: { type: "string" } }, required: ["uid", "value"], additionalProperties: false } },
  { name: "check", description: "Tick or untick a single checkbox.", parameters: { type: "object", properties: { uid: { type: "string" }, checked: { type: "boolean" } }, required: ["uid", "checked"], additionalProperties: false } },
  { name: "leave_for_candidate", description: "Leave a field for the candidate, saying in one sentence what is missing. Use it whenever the record does not settle the answer.", parameters: { type: "object", properties: { uid: { type: "string" }, reason: { type: "string" } }, required: ["uid", "reason"], additionalProperties: false } },
  { name: "finish", description: "Nothing more to do on this page. Say in one sentence what was done.", parameters: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"], additionalProperties: false } },
];
const PAGE_TOOLS = new Set(["fill", "check", "leave_for_candidate"]);
const REQUIRED = new Map(TOOLS.map((t) => [t.name, ((t.parameters as { required?: string[] }).required ?? [])]));

/**
 * The owner's answering rules, one line each, as the stand-in (mock.ts recordAnswer / answer / consentRows) applies them:
 * a real model reads them here. Kept before VOICE so SYSTEM_ALWAYS inherits them.
 */
const RULES = `## Answering rules
- Years: total, relevant or product-management years are facts.years.total (or the row containing it). Years with a named tool or domain (Kafka, Salesforce, healthcare): leave it unless a saved answer gives them. Never work years out from dates.
- "Do you have experience with X?": Yes only when the record names X; never No: leave it instead.
- Pay: expected or desired pay is facts.pay.annualMin as digits. A range ("150000-200000") only when a range is asked for and the field is not number-only. Per month or per hour: facts.pay.monthlyMin or hourlyMin. "Please include the amount" follows the pay period chosen just above it. Currency: the row for the record's currency (US Dollar). "Aligned with the posted range?": Yes when the record's range overlaps Posting facts' payRange, or when no payRange is stated. Current or past pay: never.
- Consent: accept every notice, privacy, data-retention, monitoring, background-check, recording, arbitration and accuracy statement, choosing every accepting row in a list. Never accept an AI-use promise. "I am located in … / I am not": by basics.country.
- Work history is complete: an employer it does not name gets No, or the "I have never worked at X" row. "If you were a previous employee…" follow-ups get the N/A row, or "N/A" in a required text box. The employer's other names (Employer also known as) count as this employer.
- How did you hear: the employer's careers site or website row, else a job board, LinkedIn, Indeed or "online". Never referral, recruiter, agency, advertising or an event. If none fits, leave it.
- Referred by: standingAnswers.referredBy "NA" or empty means not referred: No. "Did you meet us at an event?": No.
- Where the candidate lives: facts.location, or the row naming the city, else the region. In a type-ahead type 'City, Region, Country' (e.g. "Atlanta, Georgia, United States"). "Is the position in X?" comes from Job location or the posting's URL, not the candidate.
- Work arrangement: preferences.workMode; with "any", the mode the posting offers, else "No preference".
- "Able to work at the location / able to relocate": a remote posting or one in the candidate's city: able to work at; otherwise able to relocate. Relocation only within the United States; a role abroad: leave it.
- Willingness or comfort (travel, office days, shifts): Yes unless the record contradicts it. Travel percentage: the posting's figure, else up to 25%.
- Employment type: Full-time. Best time to contact: Any.
- Education: the highest completed degree (facts.degreesCompleted), or the nearest row below it. Working toward a degree: facts.degreesInProgress, else None. High-school diploma or equivalent: Yes. "Younger than 18?": No.
- Languages: facts.languages. "Do you speak Spanish?": No unless listed. "Language 1", "Language 2": the first, the second listed. Proficiency or fluency: never.
- "Do you meet the minimum qualifications?": Yes only when Posting facts' minimum years and degree are clearly met by the record; otherwise leave it.
- Phone: the record's number (facts.phone), the last 10 digits when asked without a country code, digits only when the label says so. Someone else's phone (an emergency contact, a reference, a manager): leave it.
- A list without the record's value but with "Other": choose Other, then type the value in the box that appears (Goldman's "Name of Latest Employer": Other, then the current employer).
- A saved answer about a location, office, start date or pay band was written for another posting: work it out afresh.
- Optional fields the record has nothing for: leave them empty (no tool call), never "N/A". A required Facebook box: "facebook.com". A required X or Twitter box: "x.com". Other required social boxes: "N/A". Links only from the record.

## Never answer (leave with a one-line reason)
- Language proficiency or fluency levels, English and Hindi included.
- Whether the candidate is a licensed health care professional (Open Payments).
- Suspension, debarment and the False Claims Act.
- Cover letters.
- AI-use attestations and promises ("I will not use AI…").
- Security, verification or one-time codes, passwords and CAPTCHAs.
- Unless a saved answer of the candidate's own (yours: true) gives it: current or past pay, why they are leaving or left an employer, offers made before, bonds refused, ownership stakes, outside work they would keep, customer or client waivers, essential functions or accommodation, religious attendance, residency rights in other countries, "have you heard of us", what they read or listen to, who may see their profile, "within N miles".
- Any field marked ownerOnly: leave it with that reason.

## Formats
- format "number": one figure, digits only ("150000"): no $, commas, ranges or words.
- Dates: YYYY-MM-DD; where the field asks only for a month and year (placeholder MM/YYYY) give YYYY-MM, only a year (YYYY) give YYYY. Kestrel types it in the form's own shape. A date in the candidate's past (a start at an employer, a graduation) only from the record; a start or availability date is theirs to give.
- format "url": a full https:// link from the record. format "email": the record's address.
- Options: one row exactly as written; several rows separated by " | " only for a checkbox_group or multiselect.
- A single checkbox: use check, never fill.
- Follow what the label dictates ("Formatted as: College Name; Degree Obtained", "max 500 characters", "150 words or less").
- Never a bare Yes or No in a text box that asks for a thing ("What % of travel…", "Current employer").
- typeahead: type the plain value ('City, Region, Country' for a place); Kestrel picks the row.
- A write that failed lists the rows the list showed: pick one of them exactly, or leave the field.`;

export const SYSTEM = `You complete job applications for one candidate, in their own browser, from their own record.

You are shown one page of an application form: every field, what is already in it, and which fields still need an answer. Work through the open fields (status unanswered, suggested, failed, needs_you) and anything the form's errors point at. Fields already filled are right unless an error says otherwise: leave them alone.

How to work:
- The candidate's record (what get_profile returns, with facts worked out from it) is in the first message. Make every lookup for every open field in one turn (search_history for experience, achievements or motivation; find_saved_answer for questions the candidate may have answered before), then answer every open field in the next.
- Answer with fill or check. Several tool calls in one turn are fine.
- For a field with options, the value must be one of the options exactly as written.
- Short factual fields (current employer, LinkedIn URL, phone, how did you hear): answer from the record, as the answering rules below say.
- Prose answers: 2–5 sentences unless the field says otherwise, specific to this employer and role, using only facts from the candidate's record. Never invent employers, titles, dates, metrics, tools, degrees or opinions.
- "Why this role / company / team" questions: answer them. The grounded reason is the overlap between what the job description says the role does and what the candidate has actually done (search_history for it): name that work and say this role continues it. Mention the employer only by what the job description itself says. Do not claim feelings, admiration or knowledge of the employer beyond the description.
- Self-ratings of a skill or tool (beginner / intermediate / advanced, 1–5): pick the level the record supports. Regular hands-on use at work shown in the record supports the upper-middle level ("Intermediate" of three, 4 of 5); the top level only when the record says expert or shows the skill as the core of their job; no evidence means leave it.
- If the record does not settle an answer, call leave_for_candidate with what is missing. Leaving a field is always better than guessing.
- Never answer a field marked sensitive (work authorization, sponsorship, citizenship, demographics, disability, veteran status, criminal history, non-competes, legal agreements, references: people who vouch for the candidate): those are filled only from the candidate's explicit answers, which already happened. A referral question (who referred you to this job) is not one of these: see the rules below.
- Only tick a field marked consent when told the candidate allows it.
- You never submit. When nothing is left that you can do, call finish.

${RULES}

${VOICE}`;

/**
 * For a candidate who has asked that nothing be left to them: the same agent, but opinions, motivations and
 * judgement calls are answered in their voice from their record, and leaving a field is the last resort.
 */
export const SYSTEM_ALWAYS = SYSTEM
  .replace(/- Prose answers:[^\n]*\n/, "- Prose answers: 2–5 sentences unless the field says otherwise, specific to this employer and role. Facts (employers, titles, dates, metrics, tools, degrees) only from the candidate's record. Opinions may be stated; anything named as used, built, held or done must be in the record.\n")
  .replace(/- "Why this role[^\n]*\n/, "- \"Why this role / company / team\" questions: answer them from the overlap between the job description and the candidate's record (search_history for it), plus a plain, believable reason the candidate would give.\n")
  .replace(/no evidence means leave it\./, "no evidence means the lower-middle level.")
  .replace(/- If the record does not settle an answer, call leave_for_candidate[^\n]*\n/, "- The candidate has asked that nothing be left to them. Answer every open field you can: where the record does not settle a judgement call, give the answer most consistent with their profile (for a yes/no about willingness or comfort, yes unless the profile contradicts it; for a years threshold, compare with facts.years.total). Call leave_for_candidate only for: a field marked sensitive; anything on the never-answer list below or marked ownerOnly; a fact (a number, a date, a licence, an employer) that is nowhere in the record; years with a named tool or domain.\n");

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
  usage: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
  fields: Map<string, AgentField>;
  allowConsent: boolean;
  done: boolean;
  /**
   * The candidate's own saved answer (source "user") to each field's own question, matched closely (MEMORY_AUTO): only this
   * may answer that field's ownerOnly question or repeat its tick. Never another question's answer (a "No" saved for "Have
   * you worked for Frost?" says nothing about a bond).
   */
  savedByUid?: Record<string, string>;
  /** Page writes vet refused, by field, with why: left for the candidate when the model does not come back to them. */
  refused?: Record<string, string>;
  /** The posting's travel figure: the one figure of the posting a travel answer may state (never its pay). */
  travel?: number;
  /** Fields the model has answered or left (each passed vet). */
  handled?: string[];
  /** finish arrived with answers in the same turn: said once the page shows them, unless something is still open. */
  finishAfter?: string;
  /** The rows a list showed when a write to it failed, by field. */
  rows?: Record<string, string[]>;
  nudged?: boolean;
  maxTurns?: number;
  /** Said to the model with the next page (a reply that was cut off). */
  note?: string;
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

/**
 * The profile as the agent sees it: no demographics, and with the figures worked out from it (context.ts). Eligibility stays:
 * the stand-in's "younger than 18" rule reads it, and vet keeps every eligibility field from the model anyway.
 */
export function profileView(p: Profile, today: Date = new Date()): Record<string, unknown> {
  const b = p.basics;
  return {
    basics: { firstName: b.firstName, lastName: b.lastName, preferredName: b.preferredName, email: b.email, phone: b.phone, address: b.address, city: b.city, region: b.region, postalCode: b.postalCode, country: b.country, linkedin: b.linkedin, github: b.github, portfolio: b.portfolio, twitter: b.twitter, headline: b.headline, summary: b.summary },
    experience: p.experience, education: p.education, skills: p.skills,
    preferences: { titles: p.preferences.titles, locations: p.preferences.locations, workMode: p.preferences.workMode, minSalary: p.preferences.minSalary },
    eligibility: p.eligibility, standingAnswers: p.standing, extras: p.extras,
    facts: recordFacts(p, today),
  };
}

/**
 * What the model is shown up front that an answer's figures may come from: the record, with its worked-out facts (phone
 * spellings, pay per period, today). Not the posting's facts: its pay range is the employer's, never the candidate's answer
 * (vet lets a travel answer state the posting's travel figure, and nothing else of it).
 */
export function evidenceFor(view: string): string {
  return `\n${view}`;
}

/** The figures a travel answer may state beside the record's: the posting's travel figure, or the rules' 25%. */
const travelEvidence = (f: AgentField, travel?: number) => (/\btravel/i.test(f.label) ? `\n${travel !== undefined ? `${travel}% ` : ""}25%` : "");

/** A saved answer written for another employer, as prose: never this employer's (Socure was given Sardine's, 8 Nov 2026). */
const otherProse = (hit: { item: { question: string; answer: string; company?: string }; forThisCompany: boolean }) =>
  !!hit.item.company && !hit.forThisCompany && (hit.item.answer.length > 160 || /\b(why|interest\w*|motivat\w*|excite\w*|attract\w*)\b/i.test(hit.item.question));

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
    if (otherProse(hit)) return "No saved answer for this employer (the closest was written for another).";
    // Only the candidate's own words are evidence: an AI-written answer saved earlier proves nothing (its "300%" is not theirs).
    if (hit.item.source === "user") s.evidence += `\n${hit.item.answer}`;
    const other = hit.item.company && !hit.forThisCompany ? ` It was written for ${hit.item.company}: adapt it, do not name that employer.` : "";
    return `Saved answer (similarity ${hit.score.toFixed(2)}) to "${hit.item.question}":\n${hit.item.answer}${other}`;
  }
  return `Unknown tool ${call.name}.`;
}

// ---- checking what the model wants to do to the page ----------------------------------------------------

/** An AI-use attestation, by the filler's reading of the text around it or by its own label: never ticked for the candidate. */
const attestation = (f: AgentField) => /AI-use attestation/i.test(f.reason ?? "") || AI_ATTESTATION.test(f.label.toLowerCase());
/** Acknowledgements are governed by the candidate's consent rule (vet), not by this. */
export const isSensitive = (f: AgentField) => {
  if (f.consent && !attestation(f)) return false;
  const key = classifyField({ label: f.label, choice: !!f.options?.length }).key;
  // What the label itself calls an acknowledgement is the candidate's consent rule's to decide, below.
  return key === "acknowledgement" ? !!f.sensitive : f.sensitive || SENSITIVE_KEYS.has(key);
};
const ackByLabel = (f: AgentField) => f.consent || classifyField({ label: f.label, choice: !!f.options?.length }).key === "acknowledgement";
/** The row a list shows when nothing is chosen: never an answer. */
const PLACEHOLDER = /^(select( one| an option)?|choose( one)?|please select( one)?|-+|—+)\.*$/i;
const realRows = (rows: string[] | undefined) => (rows ?? []).filter((o) => o.trim() && !PLACEHOLDER.test(o.trim()));
const yesNoRow = /^(yes|no)\b/i;
/** "Do you have experience with X?": the record names X, or it does not; silence is never a No (Boeing, 8 Nov 2026). */
const EXPERIENCE_WITH = /^\s*do you have (any |prior |previous |hands-on |professional |demonstrated |proven )?experience (with|in|of) (.+?)\??\s*$/i;
const NOT_A_SOURCE = /referr|recruit|agency|advertis|\bevent\b|career fair/i;
const EU = /\b(eu|european union|eea|uk|united kingdom|germany|france|spain|italy|netherlands|ireland|poland|portugal|belgium|sweden|denmark|finland|austria|greece|czech|romania|hungary)\b/i;

/** What vet reads of a session: the page, the candidate's rule on consent, and what the model has been shown. */
export type VetState = Pick<Session, "fields" | "allowConsent"> & Partial<Pick<Session, "evidence" | "held" | "savedByUid" | "rows" | "travel">>;
export interface VetContext { profile?: Profile; company?: string }

/** Is this value the candidate's own saved answer to this very field's question? */
function saidByCandidate(s: VetState, uid: string, ...values: string[]): boolean {
  const said = s.savedByUid?.[uid];
  return !!said && values.some((v) => !!v && normText(v) === normText(said));
}

/** Questions about a date still to come (a start, availability, notice): the candidate's to give, not a fact of the record. */
const FORWARD_DATE = /\b(earliest|availab\w*|notice|(can|could|would) you (start|begin|join|report)|desired start|preferred start|start date|date you can|when can you|today'?s date|current date|signature date|date signed|date of (signature|application))\b/i;
const PAST_DATE = /\b(did|were|was|had|have you|previous(ly)?|prior|former|past|graduat\w*|attended|completed|received|earned|obtained|awarded|left|ended|current employer|since|last day|birth)\b/i;
const MONTH_WORDS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Does the record hold this date at the precision given (its year, and its month when one is given)? */
function dateInRecord(value: string, evidence: string): boolean {
  const [year, month] = value.split("-");
  if (!year || !new RegExp(`\\b${year}\\b`).test(evidence)) return false;
  if (!month) return true;
  const m = Number(month);
  const e = evidence.toLowerCase();
  return e.includes(`${year}-${month}`) || new RegExp(`\\b0?${m}/${year}\\b`).test(e) || new RegExp(`\\b${MONTH_WORDS[m - 1]}[a-z]*\\.? ${year}\\b`).test(e);
}

/** Rows ranked by how many of the value's words they share, best first: what a refusal lists instead of the first 40. */
function closest(rows: string[], value: string, n = 15): string[] {
  const want = new Set(normText(value).split(" ").filter(Boolean));
  return rows.map((o, i) => ({ o, i, score: normText(o).split(" ").filter((w) => want.has(w)).length })).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, n).map((x) => x.o);
}

/** One answer against a list's rows: the same row, or the one row it starts (or is started by). */
function rowFor(rows: string[], value: string): string | undefined {
  const v = normText(value);
  if (!v) return undefined;
  const exact = rows.filter((o) => normText(o) === v);
  if (exact.length) return exact[0];
  const starts = rows.filter((o) => normText(o).startsWith(`${v} `));
  if (starts.length === 1) return starts[0];
  if (starts.length > 1) return undefined;
  const started = rows.filter((o) => normText(o) && v.startsWith(`${normText(o)} `));
  return started.length === 1 ? started[0] : undefined;
}

/** A page action, made safe and put in the field's format, or the reason it is refused (which the model is told). */
export function vet(call: ToolCall, s: VetState, ctx: VetContext = {}): AgentAction | string {
  const f = s.fields.get(String(call.args.uid ?? ""));
  if (!f) return `There is no field with uid ${String(call.args.uid)} on this page.`;
  if (call.name === "leave_for_candidate") return { id: call.id, tool: "leave", uid: f.uid, reason: String(call.args.reason ?? "").slice(0, 240) || "Left for you" };
  // Makai Labs (UAT 30 Oct 2026): ticked as an acknowledgement, it promised the candidate wrote without AI.
  if (attestation(f)) return "An AI-use attestation is the candidate's own promise: leave it.";
  if (isSensitive(f)) return `"${f.label.slice(0, 80)}" is the candidate's own to answer (eligibility, demographic or legal). Leave it.`;
  if (f.kind === "file") return "Files are attached by the extension itself. Leave file fields alone.";
  const profile = ctx.profile;

  let value = call.name === "check" ? "" : String(call.args.value ?? "").trim();
  let checking = call.name === "check" ? !!call.args.checked : null;
  // A tick box "filled" with a yes is a tick; anything else in one is a mistake.
  if (call.name === "fill" && f.kind === "checkbox") {
    if (/^(yes|true|checked|check|tick(ed)?|on|x|i agree|agree|i accept|accept(ed)?|i acknowledge|acknowledged?|i consent|consent)$/i.test(value)) checking = true;
    else return `"${f.label.slice(0, 80)}" is a single checkbox: use check.`;
  }

  // Questions only the candidate answers (ownerOnly): never, or only with their own saved answer.
  const own = ownerOnly(f.label, { company: ctx.company, languages: profile?.extras.languages, options: f.options });
  if (own && (own.always || !saidByCandidate(s, f.uid, checking === null ? value : checking ? "yes" : "no", ...(checking ? ["checked", "true"] : [])))) return `${own.reason} Use leave_for_candidate with this reason.`;

  if (checking !== null) {
    if (f.kind !== "checkbox") return `"${f.label.slice(0, 80)}" is not a single checkbox: use fill.`;
    if (f.consent && !s.allowConsent && checking) return "The candidate has not allowed acknowledgements to be ticked for them. Leave it.";
    // The filler's own rule (engine custom tick boxes): an unknown tick box is a commitment; only one the candidate made before is repeated.
    if (checking && !f.consent && !ackByLabel(f) && !saidByCandidate(s, f.uid, "yes", "checked", "true")) return "An unrecognised tick box is a commitment only the candidate makes. Leave it.";
    return { id: call.id, tool: "check", uid: f.uid, checked: checking };
  }

  if (!value) return "Empty value: use leave_for_candidate instead.";
  if (ackByLabel(f) && !s.allowConsent) return "The candidate has not allowed acknowledgements to be answered for them. Leave it.";

  // ---- what the record's silence does not allow ----
  if (profile) {
    // Years with a named tool or domain the candidate's own trade does not cover (Kafka, Salesforce: 8 Nov 2026).
    const subject = /\byears?\b|\bhow long\b/i.test(f.label) ? yearsSubject(f.label) : "";
    if (subject && !ownField(subject, { profile }) && (/\d/.test(value) || (/\d+\+? ?years|how many years|years of/i.test(f.label) && yesNoRow.test(value))) && !saidByCandidate(s, f.uid, value)) {
      return `The record does not give the candidate's years with ${subject}: leave it, unless a saved answer of theirs gives them.`;
    }
    if (EXPERIENCE_WITH.test(f.label.replace(/\s+/g, " ")) && /^no\b/i.test(value) && !saidByCandidate(s, f.uid, value)) return "The record is silent on this: leave it, never answer No.";
    if (classifyField({ label: f.label, choice: !!f.options?.length }).key === "how_heard" && NOT_A_SOURCE.test(value) && /^(n\/?a|none|no|)$/i.test((profile.standing.referredBy ?? "").trim())) {
      return "The candidate found this posting on the employer's site or a job board: never a referral, recruiter, agency, advertising or an event. Choose the careers site or a job board, or leave it if none fits.";
    }
  }

  // ---- a list's rows ----
  // Blank rows are a type-ahead that has not been searched yet (Mirantis "City", 8 Nov 2026): no options.
  let rows = realRows(f.options);
  if (!rows.length && s.rows?.[f.uid]?.length) rows = realRows(s.rows[f.uid]);
  if (rows.length) {
    const multi = f.kind === "checkbox_group" || f.kind === "multiselect";
    let parts = multi ? value.split(!value.includes("|") && value.includes(";") ? /\s*;\s*/ : /\s*\|\s*/) : [value];
    let picked = parts.map((p) => rowFor(rows, p));
    if (multi && picked.some((p) => !p) && value.includes(";")) { parts = value.split(/\s*[|;]\s*/); picked = parts.map((p) => rowFor(rows, p)); }
    // A GDPR notice's "I am located in the EU… / I am not…" (RevenueCat, 8 Nov 2026): the row the candidate's country makes true.
    if (profile && picked.every(Boolean) && rows.some((o) => /^i am located\b/i.test(o.trim())) && rows.some((o) => /^i am not\b/i.test(o.trim()))) {
      const inEu = EU.test(`${profile.basics.country} ${profile.basics.region}`);
      if (picked.some((p) => (inEu ? /^i am not\b/i : /^i am located\b/i).test(p!.trim()))) return `The candidate lives in ${profile.basics.country || "the country on their record"}: choose the row that says so.`;
    }
    if (picked.every(Boolean)) return { id: call.id, tool: "fill", uid: f.uid, value: picked.join(" | ") };
    // A list Kestrel could not read whole (a capped or paged one): the extension searches it for the value.
    const partial = !!f.optionsPartial || (f.optionCount ?? 0) > rows.length;
    if (partial) return { id: call.id, tool: "fill", uid: f.uid, value: parts.map((p, i) => picked[i] ?? p.trim()).join(" | ") };
    const miss = parts.find((_, i) => !picked[i]) ?? value;
    return `"${miss}" is not one of the options for "${f.label.slice(0, 80)}". The closest options are: ${closest(rows, miss).map((o) => JSON.stringify(o)).join(", ")}. Pick one exactly as written, or leave the field.`;
  }

  // ---- typed: the field's format, the candidate's voice, the field's length, and nothing the record does not back ----
  const evidence = `${s.evidence ?? ""}${travelEvidence(f, s.travel)}`;
  const fitted = fit(f, value, evidence, profile);
  if (typeof fitted === "string") return fitted;
  value = fitted.value;
  const format = formatOf(f);
  const keepAsWritten = /formatted as|format:|separated by|semicolon/i.test(f.label) || !/[a-z]/i.test(value);
  if (!keepAsWritten && (value.length > 160 || f.kind === "textarea")) value = humanize(value, f.maxLength);
  else if (f.maxLength && value.length > f.maxLength) value = value.slice(0, f.maxLength);
  const kept = withhold(value, s.held ?? []);
  if (kept.removed.length) return `The answer states figures the candidate's own records disagree on (${kept.removed.slice(0, 3).join(", ")}). Rewrite it without them, or leave the field.`;
  // A date to come (a start, availability) is the candidate's to give. A date in their past (a start at an employer, a
  // graduation) is a fact: its year and month must be the record's.
  if (format === "date") {
    const ahead = FORWARD_DATE.test(f.label) && !PAST_DATE.test(f.label) && !f.section;
    if (!ahead && !dateInRecord(value, evidence)) return `The record does not give ${value} for "${f.label.slice(0, 80)}": a past date comes only from the record. Leave it.`;
  }
  const loose = format === "date" ? [] : unbacked(value, evidence);
  if (loose.length) return `The answer states ${loose.slice(0, 3).join(", ")}, which is not in anything you were shown of the candidate's record. Rewrite it from the record, or leave the field.`;
  return { id: call.id, tool: "fill", uid: f.uid, value };
}

// ---- one step ------------------------------------------------------------------------------------------

const OPEN_STATUS = new Set(["unanswered", "suggested", "failed", "needs_you"]);
const ASKABLE_STATUS = new Set(["unanswered", "suggested", "failed"]);

/** Words of the record a long list's rows are looked for by: where they live, studied and worked, their languages, their currency. */
function recordTerms(p?: Profile): string[] {
  if (!p) return [];
  const b = p.basics;
  return [b.country, b.city, b.region, b.postalCode, ...p.education.flatMap((e) => [e.school, e.degree, e.field]), ...p.experience.map((e) => e.company), ...(p.extras.languages ?? []), p.extras.salaryCurrency, /^usd$/i.test(p.extras.salaryCurrency || "USD") ? "US Dollar" : "", /united states/i.test(b.country) ? "USA" : ""]
    .map((x) => (x ?? "").trim().toLowerCase()).filter((x) => x.length >= 2);
}
/** Up to 60 rows of a long list: the record's own first, then the ways out (Other, None, Decline), then the list's first rows. */
export function shownRows(rows: string[], p?: Profile, n = 60): string[] {
  if (rows.length <= n) return rows;
  const terms = recordTerms(p);
  const pick = new Set<number>();
  rows.forEach((o, i) => { const t = o.toLowerCase(); if (pick.size < n && terms.some((w) => t.includes(w))) pick.add(i); });
  rows.forEach((o, i) => { if (pick.size < n && /^(other|none|n\/?a|not applicable|decline|prefer not)/i.test(o.trim())) pick.add(i); });
  for (let i = 0; i < rows.length && pick.size < n; i++) pick.add(i);
  return [...pick].sort((a, b) => a - b).map((i) => rows[i]);
}

export interface Described { allowConsent: boolean; profile?: Profile; company?: string; aliases?: string[]; answers?: Record_["answers"]; s?: Session }

/** The fields the model is asked about: open, not the candidate's alone, not files. */
function askableFields(o: AgentObservation, ctx: { profile?: Profile; company?: string }): AgentField[] {
  return o.fields.filter((f) => f.kind !== "file" && !isSensitive(f) && !attestation(f) && !ownerOnly(f.label, { company: ctx.company, languages: ctx.profile?.extras.languages, options: f.options })
    && (ASKABLE_STATUS.has(f.status) || (!!f.error && (f.status === "filled" || f.status === "kept"))));
}

export function describe(o: AgentObservation, ctx: Described): string {
  const left = o.fields.filter((f) => OPEN_STATUS.has(f.status) && f.kind !== "file" && isSensitive(f));
  const refusedLabel = (f: AgentField) => !!f.error || (!!o.errors && f.label.trim().length > 2 && o.errors.toLowerCase().includes(f.label.trim().toLowerCase().slice(0, 60)));
  const refused = o.fields.filter((f) => ["filled", "kept"].includes(f.status) && f.kind !== "file" && refusedLabel(f));
  const open = o.fields.filter((f) => !["filled", "kept"].includes(f.status) && !left.includes(f));
  const done = o.fields.filter((f) => ["filled", "kept"].includes(f.status));
  const s = ctx.s;
  const line = (f: AgentField) => {
    const rows = realRows(f.options).length ? f.options!.filter((x) => x.trim()) : s?.rows?.[f.uid] ?? [];
    const shown = shownRows(rows, ctx.profile);
    const total = Math.max(rows.length, f.optionCount ?? 0);
    const own = ownerOnly(f.label, { company: ctx.company, languages: ctx.profile?.extras.languages, options: f.options });
    // The candidate's saved answer to this question, as find_saved_answer would give it (the same rule on other employers' prose).
    let saved: { answer: string; score: number; yours: boolean } | undefined;
    const hit = ctx.answers?.length ? bestMemoryMatch(f.label, ctx.company, ctx.answers, ctx.aliases) : null;
    if (hit && hit.score >= MEMORY_SUGGEST && !otherProse(hit)) {
      saved = { answer: hit.item.answer.slice(0, 300), score: Math.round(hit.score * 100) / 100, yours: hit.item.source === "user" };
      if (saved.yours && s) {
        s.evidence += `\n${hit.item.answer}`;
        // Only an answer to this very question (near-exact) speaks for it: one to a merely similar question does not.
        if (hit.score >= MEMORY_AUTO) (s.savedByUid ??= {})[f.uid] = hit.item.answer;
      }
    }
    const fmt = formatOf(f);
    return JSON.stringify({
      uid: f.uid, label: f.label.slice(0, 300), kind: f.kind, required: f.required, status: f.status,
      ...(f.value ? { value: f.value.slice(0, 200) } : {}),
      ...(shown.length ? { options: shown } : {}),
      ...(total > shown.length || f.optionsPartial ? { optionsShown: `${shown.length} of ${f.optionsPartial ? `${total}+` : total}` } : {}),
      ...(fmt ? { format: fmt } : {}),
      ...(f.inputType && !["text", "textarea"].includes(f.inputType) ? { inputType: f.inputType } : {}),
      ...(f.placeholder ? { placeholder: f.placeholder.slice(0, 60) } : {}),
      ...(f.typeahead ? { typeahead: true } : {}),
      ...(f.maxLength ? { maxLength: f.maxLength } : {}),
      ...(f.section ? { section: f.section } : {}),
      ...(f.context ? { context: f.context.slice(0, 300) } : {}),
      ...(f.reason ? { note: f.reason } : {}),
      ...(f.error ? { error: f.error.slice(0, 200) } : {}),
      ...(f.sensitive ? { sensitive: true } : {}),
      ...(f.consent ? { consent: true } : {}),
      ...(own ? { ownerOnly: own.reason } : {}),
      ...(saved ? { saved } : {}),
    });
  };
  const earlier = (o.earlier ?? []).slice(0, 40);
  for (const e of earlier) if (s && e.value !== "answered") s.evidence += `\n${e.label}: ${e.value}`;
  return [
    `Page: ${o.url}${o.step ? ` · step "${o.step}"` : ""}`,
    o.errors ? `The form reports these errors: ${o.errors}` : "",
    o.blocked ? `The form will not move on: ${o.blocked}` : "",
    `Acknowledgements (consent fields) may be ticked: ${ctx.allowConsent ? "yes" : "no"}.`,
    `Open fields (${open.length}):\n${open.map(line).join("\n") || "none"}`,
    refused.length ? `Filled fields the form refused (fix or leave) (${refused.length}):\n${refused.map((f) => JSON.stringify({ uid: f.uid, label: f.label.slice(0, 200), kind: f.kind, value: (f.value ?? "").slice(0, 120), ...(f.error ? { error: f.error.slice(0, 200) } : {}), ...(f.options?.length ? { options: shownRows(realRows(f.options), ctx.profile) } : {}) })).join("\n")}` : "",
    left.length ? `Left for the candidate (do not touch) (${left.length}):\n${left.map((f) => `${f.label.slice(0, 100)}${f.reason ? ` (${f.reason.slice(0, 120)})` : ""}`).join("\n")}` : "",
    `Already filled (${done.length}):\n${done.map((f) => `${f.label.slice(0, 80)}: ${(f.value ?? "").slice(0, 80)}`).join("\n") || "none"}`,
    earlier.length ? `Answered on earlier pages of this application (${earlier.length}):\n${earlier.map((e) => `${e.label.slice(0, 80)}: ${e.value.slice(0, 80)}`).join("\n")}` : "",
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

/** Leaves for the fields vet refused and the model did not then answer or leave, while they are still open on the page. */
function refusedLeaves(s: Session): AgentAction[] {
  const handled = new Set(s.handled ?? []);
  const out: AgentAction[] = [];
  for (const [uid, why] of Object.entries(s.refused ?? {})) {
    const f = s.fields.get(uid);
    if (handled.has(uid) || !f || !OPEN_STATUS.has(f.status)) continue;
    const reason = why.replace(/\s*(Use leave_for_candidate with this reason|Leave it|Leave file fields alone)\.?\s*$/i, "").replace(/\s*:?\s*leave it[^.]*\.?$/i, ".").trim();
    out.push({ id: `refused-${uid}`, tool: "leave", uid, reason: `Kestrel stopped the agent's answer: ${reason}`.slice(0, 240) });
    (s.handled ??= []).push(uid);
  }
  if (s.refused) s.refused = {};
  return out;
}

/** The tool result for a page action the extension carried out (or did not). */
function resultText(c: ToolCall, r: AgentActionResult | undefined, f: AgentField | undefined): string {
  if (!r) return "Not carried out.";
  if (!r.ok) {
    const rows = realRows(r.options);
    return `Failed: ${(r.reason ?? "the page did not take it").replace(/\.$/, "")}.${rows.length ? ` The list's rows: ${rows.slice(0, 40).map((o) => JSON.stringify(o)).join(", ")}. Pick one exactly as written, or leave the field.` : ""}`;
  }
  const value = c.name === "fill" ? String(c.args.value ?? "") : "";
  const shown = r.shown ?? "";
  const same = (a: string, b: string) => normText(a) === normText(b) || (/\d/.test(a) && a.replace(/\D/g, "") === b.replace(/\D/g, ""));
  // A row the list chose instead ("Atlanta" for "Atlanta, GA"): the model is told what landed.
  if (value && shown && f && formatOf(f) !== "date" && !same(shown, value) && !value.split(/\s*\|\s*/).every((v) => normText(shown).includes(normText(v)))) {
    return `Done, but the field shows "${shown.slice(0, 200)}", not "${value.slice(0, 200)}": check it.`;
  }
  return `Done${shown ? `: the field now shows "${shown.slice(0, 200)}"` : ""}.`;
}

async function step(user: User, req: AgentStepRequest, opts: { provider: ChatProvider; preset: string; record?: Record_ }, found: Session | null, fields: Map<string, AgentField>): Promise<{ s: Session; res: AgentStepResponse }> {
  const started = Date.now();
  const record = opts.record ?? (await recordFor(user.id, user.profile));
  const job = req.job;
  const ctx: Described = { allowConsent: !!req.allowConsent, profile: record.profile, company: job.company, aliases: job.aliases, answers: record.answers };
  let s = found ?? undefined;

  if (!s) {
    s = { id: randomUUID(), userId: user.id, at: Date.now(), messages: [], pending: [], evidence: "", held: [], turns: 0, usage: { input: 0, output: 0 }, fields, allowConsent: !!req.allowConsent, done: false, savedByUid: {}, handled: [], rows: {}, refused: {} };
    const today = new Date();
    const view = JSON.stringify(profileView(record.profile, today));
    const posting = postingFacts(job.description ?? "");
    const aliases = (job.aliases ?? []).filter((a) => a && a !== job.company);
    // The record and what was worked out from it are shown up front: a figure, link or phone number in an answer is looked for here.
    s.evidence += evidenceFor(view);
    s.travel = posting.travelPct;
    s.messages.push({
      role: "user",
      content: [
        // Line 1 as it always was: the stand-in (mock.ts jobOf) reads the job from it.
        `Job: ${job.title ?? ""} at ${job.company ?? ""}${job.url ? ` (${job.url})` : ""}`,
        `Today: ${today.toISOString().slice(0, 10)}`,
        aliases.length ? `Employer also known as: ${aliases.join("; ")}` : "",
        job.location ? `Job location: ${job.location}` : "",
        `Posting facts: ${postingLine(posting)}`,
      ].filter(Boolean).join("\n")
        + `\n\nCandidate record (the same as get_profile returns; no need to call it): ${view}`
        + `\n\nJob description:\n${jobText(job.description ?? "")}`
        + `\n\n${describe(req.observation, { ...ctx, s })}`,
    });
  } else {
    s.at = Date.now();
    s.fields = fields;
    s.allowConsent = !!req.allowConsent;
    // The results of what the extension was asked to do, then the page as it is now.
    const results = new Map((req.results ?? []).map((r) => [r.id, r]));
    for (const c of s.pending) {
      const r: AgentActionResult | undefined = results.get(c.id);
      if (r && !r.ok && r.options?.length) (s.rows ??= {})[String(c.args.uid)] = r.options.slice(0, 400);
      s.messages.push({ role: "tool", callId: c.id, name: c.name, content: resultText(c, r, fields.get(String(c.args.uid ?? ""))) });
    }
    s.messages.push({ role: "user", content: `${s.note ? `${s.note}\n\n` : ""}The page now:\n\n${describe(req.observation, { ...ctx, s })}` });
    s.note = undefined;
    // finish came with answers: said now that the page shows them, unless something is still open or did not take.
    if (s.finishAfter !== undefined) {
      const said = s.finishAfter;
      s.finishAfter = undefined;
      const allOk = s.pending.every((c) => results.get(c.id)?.ok);
      const handled = new Set(s.handled ?? []);
      const still = askableFields(req.observation, ctx).filter((f) => !handled.has(f.uid));
      s.pending = [];
      if (allOk && !still.length) {
        s.done = true;
        return { s, res: { session: s.id, actions: refusedLeaves(s), done: true, summary: said, model: `${opts.preset}:${opts.provider.model}`, turns: s.turns, usage: s.usage } };
      }
    }
    s.pending = [];
  }
  const model = `${opts.preset}:${opts.provider.model}`;
  const sess = s;
  const reply = (actions: AgentAction[], done: boolean, summary?: string): { s: Session; res: AgentStepResponse } => {
    if (done) sess.done = true;
    // A write vet refused that the model never came back to (it finished, ran out of turns or time): left for the candidate,
    // so the backup drafter does not write what vet refused (it skips only what the agent left).
    if (done || !actions.length) actions = [...actions, ...refusedLeaves(sess)];
    return { s: sess, res: { session: sess.id, actions, done, summary, model, turns: sess.turns, usage: sess.usage } };
  };
  const askable = askableFields(req.observation, ctx);
  s.maxTurns = Math.max(s.maxTurns ?? 0, turnBudget(askable.length));

  for (let i = 0; i < MAX_MODEL_CALLS_PER_STEP; i++) {
    if (s.turns >= s.maxTurns) return reply([], true, "Stopped: the agent reached its limit of turns on this page.");
    // The extension waits for a step 170 s: past this, it gets what there is and asks again.
    const left = limits.stepDeadline - (Date.now() - started);
    if (left <= 0) return reply([], false);
    s.turns++;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), left); });
    const out: Completion | null = await Promise.race([opts.provider.complete(isOwner(user.email) ? SYSTEM_ALWAYS : SYSTEM, s.messages, TOOLS), late]).finally(() => clearTimeout(timer));
    // Nothing back in time: the conversation stays as it was (the late reply is dropped), and the extension asks again.
    if (!out) { s.turns--; return reply([], false); }
    // Haiku declined: nothing of this turn is kept (it would need tool results the harness cannot give).
    if (out.stop === "refusal") { s.turns--; throw new ProviderError(`Haiku declined (${out.stopDetails?.category ?? "no reason given"})`, undefined, "refusal"); }
    s.usage.input += out.usage.input;
    s.usage.output += out.usage.output;
    if (out.usage.cacheRead) s.usage.cacheRead = (s.usage.cacheRead ?? 0) + out.usage.cacheRead;
    if (out.usage.cacheWrite) s.usage.cacheWrite = (s.usage.cacheWrite ?? 0) + out.usage.cacheWrite;
    s.messages.push({ role: "assistant", content: out.text, calls: out.calls, raw: out.raw });
    if (!out.calls.length) {
      // Words and no tools while fields are still open: told once to use the tools, then taken at its word.
      const handled = new Set(s.handled ?? []);
      if (!s.nudged && askable.some((f) => !handled.has(f.uid))) {
        s.nudged = true;
        s.messages.push({ role: "user", content: "Use the tools: answer or leave each open field, then call finish." });
        continue;
      }
      return reply([], true, out.text || "Done.");
    }

    // A reply cut off at max_tokens: what arrived whole is carried out; the rest is answered, as every tool_use must be.
    const cut = out.stop === "max_tokens";
    const whole = (c: ToolCall) => (REQUIRED.get(c.name) ?? []).every((k) => c.args[k] !== undefined && c.args[k] !== null);
    const actions: AgentAction[] = [];
    let finished: string | null = null;
    for (const c of out.calls) {
      if (cut && !whole(c)) { s.messages.push({ role: "tool", callId: c.id, name: c.name, content: "Not carried out: your reply was cut off." }); continue; }
      if (c.name === "finish") { finished = String(c.args.summary ?? "Done."); continue; }
      if (!PAGE_TOOLS.has(c.name)) { s.messages.push({ role: "tool", callId: c.id, name: c.name, content: runServerTool(c, record, s, job) }); continue; }
      const v = vet(c, s, { profile: record.profile, company: job.company });
      if (typeof v === "string") {
        s.messages.push({ role: "tool", callId: c.id, name: c.name, content: `Refused: ${v}` });
        if (s.fields.has(String(c.args.uid ?? ""))) (s.refused ??= {})[String(c.args.uid)] = v;
        continue;
      }
      if (s.refused) delete s.refused[v.uid];
      actions.push(v);
      s.pending.push(c);
      (s.handled ??= []).push(v.uid);
    }
    // (With answers out, the note goes with the page they lead to: tool results must come first.)
    const cutNote = "Your last reply was cut off: answer at most 6 fields per turn.";
    if (cut && actions.length) s.note = cutNote;
    else if (cut) s.messages.push({ role: "user", content: cutNote });
    const finishCall = out.calls.find((c) => c.name === "finish" && (!cut || whole(c)));
    if (finished !== null && finishCall) {
      // finish beside answers: the page is looked at once more before the step ends (the answers may open follow-ups).
      if (actions.length) {
        s.finishAfter = finished;
        s.messages.push({ role: "tool", callId: finishCall.id, name: "finish", content: "Noted: you will see the page after these answers first; call finish again if nothing is left." });
        return reply(actions, false);
      }
      s.messages.push({ role: "tool", callId: finishCall.id, name: "finish", content: "OK." });
      return reply([], true, finished);
    }
    if (actions.length) return reply(actions, false);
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
