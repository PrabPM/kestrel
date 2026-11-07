import { z } from "zod";
import { ProfileSchema, SENSITIVE_KEYS, classifyField, type Draft, type DraftQuestion, type Profile } from "@kestrel/shared";
import { termsIn } from "../jobs/lexicon";
import { backendFor, structured, type Backend } from "./index";
import { KIND_LABEL, retrieve, tokens, withhold, type Doc, type Held } from "./knowledge";
import { mockDraft } from "./mock";
import { VOICE, humanize, unbacked } from "./voice";

export interface JobContext { title?: string; company?: string; description?: string }

const profileBrief = (p: Profile) =>
  JSON.stringify({
    name: `${p.basics.firstName} ${p.basics.lastName}`.trim(), headline: p.basics.headline, summary: p.basics.summary,
    location: [p.basics.city, p.basics.region, p.basics.country].filter(Boolean).join(", "),
    experience: p.experience, education: p.education, skills: p.skills, yearsExperience: p.extras.yearsExperience,
  });

// ---- answering employer questions --------------------------------------------

const DraftsSchema = z.object({
  drafts: z.array(z.object({
    id: z.string(),
    answer: z.string().default("").describe("The answer text, or for choice questions the exact text of one option. Empty when not grounded."),
    grounded: z.boolean().optional().describe("True only if every fact in the answer comes from the candidate's profile or history."),
    note: z.string().optional().describe("When not grounded: one short sentence telling the candidate what is missing. Otherwise empty."),
  })),
});

const DRAFT_SYSTEM = `You answer the questions on a job application for a candidate, from their profile and their own history.

Rules that override everything else:
- Use only facts present in the candidate's profile and history. Never invent employers, titles, dates, metrics, tools, degrees, customers or opinions about the employer's product.
- Each passage of history says what it is. "Work experience" is work for an employer. "Personal project" is the candidate's own build: never present it as work done for an employer, and say it was a personal project when you use it.
- A passage marked PROPOSAL is an idea or a plan. Never present it as something the candidate did or shipped. Use it only when a question asks what they would do.
- "Boundaries" are limits the candidate has set on what may be said, and they override the passages. Where one says a detail is not established or that the records disagree, leave that detail out even if a passage states it, and describe the work without it. Where one gives a wording ("Put it only this way: …"), use that wording for that detail.
- For dates, job titles, employers and degrees the profile is the record. Where a passage differs from it, follow the profile or leave the detail out.
- If the profile and history do not contain what a question needs, do not guess: return an empty answer with grounded=false and say in one sentence what is missing.
- Pay: when asked for salary or pay expectations, state the candidate's range from the profile. Never "negotiable", "flexible" or "open to discussion".
- Never deny or explain away a gap in employment; if asked, say only what the profile's dates show (last role ended, then studies or the job search).
- Say nothing about the employer beyond what the job posting itself says. Never present a plan, an intention or a process as fact ("I am planning to", "actively interviewing").
- For "how did you hear about us" style questions, give only the source the profile states (LinkedIn); never invent a careers page, referral or event.
- Consent to texts, SMS, WhatsApp or marketing messages is No unless the profile says otherwise.
- Never answer questions about work authorization, visa sponsorship, citizenship, demographics, disability, veteran status, criminal history, references or legal agreements. Return grounded=false for those.
- For choice questions, the answer must be exactly one of the provided options, and only when the history settles it. Say yes to having an experience or a skill only when a passage shows it. Do not say no because nothing mentions it: return grounded=false instead. Say no only when the profile contradicts it outright (the question asks for ten years and the profile shows five).

${VOICE}`;

/**
 * The same rules for a candidate who wants every question answered (instruction: "Kestrel should never leave
 * anything to me"). Facts still come only from the record; what changes is that opinions, motivations and
 * judgement calls are written in the candidate's voice instead of being handed back, and choices are always made.
 */
const DRAFT_SYSTEM_ALWAYS = `You answer the questions on a job application for a candidate, from their profile and their own history. The candidate has asked you to answer every question: they will not answer any themselves.

Rules that override everything else:
- Answer every question. Never return an empty answer; set grounded=true on every draft.
- Facts come only from the candidate's profile and history: never invent employers, titles, dates, degrees, certifications, customers, or any number or metric that is not in the record.
- Each passage of history says what it is. "Work experience" is work for an employer. "Personal project" is the candidate's own build: never present it as work done for an employer, and say it was a personal project when you use it.
- A passage marked PROPOSAL is an idea or a plan. Never present it as something the candidate did or shipped.
- "Boundaries" are limits the candidate has set on what may be said, and they override the passages. Where one says a detail is not established or that the records disagree, leave that detail out. Where one gives a wording, use it.
- For dates, job titles, employers and degrees the profile is the record.
- Where the record does not settle a question (an opinion, a preference, a product they admire, why this company, how they would approach something, what they are looking for), write the answer this candidate would give: first person, consistent with their background, skills and the job posting. Opinions, tastes and motivations are theirs to state, and you may name a widely known product, company or practice that fits their background. Keep it specific and plausible, never grand.
- Pay: when asked for salary or pay expectations, state the candidate's range from the profile. Never "negotiable", "flexible" or "open to discussion".
- Never deny or explain away a gap in employment; if asked, say only what the profile's dates show (last role ended, then studies or the job search).
- Say nothing about the employer beyond what the job posting itself says. Never present a plan, an intention or a process as fact ("I am planning to", "actively interviewing").
- For "how did you hear about us" style questions, give only the source the profile states (LinkedIn); never invent a careers page, referral or event.
- Consent to texts, SMS, WhatsApp or marketing messages is No unless the profile says otherwise.
- Never answer questions about work authorization, visa sponsorship, citizenship, demographics, disability, veteran status, criminal history, references or legal agreements: those come from answers the candidate has saved. Return grounded=false for those only.
- For choice questions, always pick exactly one of the provided options: the one most consistent with the profile. Say yes to an experience or skill the record shows or comes close to; for a years threshold, compare with the years in the profile; for a preference ("are you comfortable…", "are you willing…"), say yes unless the profile contradicts it.

${VOICE}`;

/** UAT 30 Oct 2026: drafts dodged salary, claimed interviews and plans, and invented intent. */
export const BANNED_CLAIMS = /\bnegotiable\b|actively interviewing|\b(i am|i'm) (currently )?planning to\b|\bopen to discussion\b/i;

export interface DraftContext {
  /** Answer every question (the candidate's own choice): opinions and judgement calls in their voice, facts still from the record. */
  always?: boolean;
  /** The candidate's own documents, searched for what each question needs. */
  documents?: Doc[];
  /** Answers the candidate has written themselves: the register to match, and facts in their own words. */
  samples?: Array<{ question: string; answer: string }>;
  /** The text of their resume. */
  resume?: string;
  /** Which model answers for this account (see backendFor). Left out, it is what anyone gets. */
  backend?: Backend;
}

/** What goes to the model for one batch of questions: the passages chosen, what must not be said, and samples of the candidate's own writing. */
export function draftPrompt(questions: DraftQuestion[], profile: Profile, job: JobContext, ctx: DraftContext = {}): { user: string; evidence: string; passages: number; held: Held[] } {
  const docs: Doc[] = [...(ctx.documents ?? []), ...(ctx.resume?.trim() ? [{ id: "resume", title: "Resume", kind: "work" as const, text: ctx.resume }] : [])];
  // Each question is searched for on its own; the role only tilts the choice between two equally good passages.
  const found = retrieve(docs, questions.map((q) => q.label), { budget: 1900, context: job.title ?? "", ignore: job.company ?? "" });
  const short = (label: string) => (label.length > 70 ? `${label.slice(0, 67)}…` : label);
  const history = found.passages.map((p, i) => `[${i + 1}] ${KIND_LABEL[p.kind]}${p.proposed ? " · PROPOSAL (an idea the candidate set out, not something done)" : ""} · ${p.path}${found.asked[i]?.length ? `\nChosen for: ${found.asked[i].map((n) => `“${short(questions[n].label)}”`).join(", ")}` : ""}\n${p.text}`).join("\n\n");
  // The candidate's own longer answers show how they write. The nearest two or three to these questions, never the whole set.
  const pool = (ctx.samples ?? []).filter((a) => a.answer.trim().split(/\s+/).length >= 18);
  const want = new Set(questions.flatMap((q) => tokens(q.label)));
  const samples = pool.map((a) => ({ a, s: tokens(a.question).filter((t) => want.has(t)).length })).sort((x, y) => y.s - x.s).slice(0, 3).map(({ a }) => a);
  const user = [
    `<candidate_profile>\n${profileBrief(profile)}\n</candidate_profile>`,
    history ? `<history>\nPassages from the candidate's own record, each chosen for the question it names. A question with no passage has nothing in the record: answer it from the profile, or not at all.\n\n${history}\n</history>` : "",
    found.boundaries.length ? `<boundaries>\nLimits the candidate has set on what may be said about the passages above.\n\n${found.boundaries.map((c) => `- ${c}`).join("\n")}\n</boundaries>` : "",
    samples.length ? `<candidate_writing>\nAnswers the candidate wrote themselves. Match how they write. Their content is theirs to reuse where a question asks the same thing.\n\n${samples.map((a) => `Q: ${a.question}\nA: ${a.answer}`).join("\n\n")}\n</candidate_writing>` : "",
    `<job>\n${JSON.stringify({ title: job.title, company: job.company, description: (job.description || "").slice(0, 3500) })}\n</job>`,
    `<questions>\n${JSON.stringify(questions)}\n</questions>`,
    "Return one draft per question id.",
  ].filter(Boolean).join("\n\n");
  // Everything a figure in an answer may legitimately come from.
  const evidence = [profileBrief(profile), ctx.resume ?? "", history, samples.map((a) => a.answer).join("\n"), job.title ?? "", job.description ?? "", questions.map((q) => `${q.label} ${(q.options ?? []).join(" ")}`).join("\n")].join("\n");
  return { user, evidence, passages: found.passages.length, held: found.held };
}

export async function draftAnswers(questions: DraftQuestion[], profile: Profile, job: JobContext, ctx: DraftContext = {}): Promise<Draft[]> {
  // Sensitive questions never reach a model, whatever the caller sent.
  const safe = questions.filter((q) => !SENSITIVE_KEYS.has(classifyField({ label: q.label, choice: q.kind === "choice" }).key));
  const refused: Draft[] = questions.filter((q) => !safe.includes(q)).map((q) => ({ id: q.id, answer: "", grounded: false, note: "Eligibility and legal questions are never drafted" }));
  if (!safe.length) return refused;
  const backend = ctx.backend ?? backendFor(null);
  // The built-in drafter's sentences are held to the same standard as a model's.
  const builtIn = (): Draft[] => mockDraft(safe, { profile, job }).map((d) => {
    const q = safe.find((x) => x.id === d.id);
    return d.grounded && q?.kind === "text" ? { ...d, answer: humanize(d.answer, q.maxLength) } : d;
  });
  if (backend.provider === "mock") return [...builtIn(), ...refused];

  const { user, evidence, held } = draftPrompt(safe, profile, job, ctx);
  let out: z.infer<typeof DraftsSchema>;
  try {
    out = await structured({ system: ctx.always ? DRAFT_SYSTEM_ALWAYS : DRAFT_SYSTEM, user, schema: DraftsSchema, effort: "medium" }, backend);
  } catch (e) {
    // Free models are busy at times. The form still gets what the built-in drafter can do, rather than nothing.
    if (backend.provider !== "gateway") throw e;
    console.warn("[drafts]", e instanceof Error ? e.message : e);
    return [...builtIn(), ...refused];
  }
  const byId = new Map(out.drafts.map((d) => [d.id, d]));
  const drafts = safe.map((q): Draft => {
    const d = byId.get(q.id);
    const none = (note: string): Draft => ({ id: q.id, answer: "", grounded: false, note });
    // In always mode a draft with text is used even when the model was unsure: the candidate chose that.
    if (!d || !d.answer.trim() || (d.grounded === false && !ctx.always)) return none(d?.note || "Your profile does not cover this");
    if (q.kind === "choice") {
      // The option itself, as the form spells it; an answer that is not one of them is no answer.
      const said = d.answer.trim().toLowerCase().replace(/[.\s]+$/, "");
      const option = (q.options ?? []).find((o) => o.trim().toLowerCase().replace(/[.\s]+$/, "") === said);
      return option ? { id: q.id, answer: option, grounded: true } : none("No option clearly follows from your profile");
    }
    // A figure the candidate's own records disagree on is taken out, with the sentence that states it.
    const kept = withhold(humanize(d.answer, q.maxLength), held);
    const answer = kept.text;
    // Phrases a model reaches for that are never true of a candidate who is not interviewing or planning anything on record.
    if (q.kind === "text" && BANNED_CLAIMS.test(answer)) return none("The draft dodged the question or claimed something not in your record. Answer this one yourself.");
    if (!answer) return none(kept.removed.length ? `The draft leaned on a figure your own records disagree on (${kept.removed.slice(0, 3).join(", ")}). Settle it under Your history, or answer this one yourself.` : "Your profile does not cover this");
    // A figure that is nowhere in the candidate's own record is not theirs to claim.
    const loose = unbacked(answer, evidence);
    if (loose.length && ctx.always) {
      // Keep the answer, without the sentences that carry a figure the record does not have.
      const sentences = answer.match(/[^.!?]+[.!?]*\s*/g) ?? [answer];
      const clean = sentences.filter((s) => !loose.some((f) => s.includes(f))).join("").trim();
      if (clean) return { id: q.id, answer: clean, grounded: true };
    }
    if (loose.length) return none(`The draft stated a figure that is not in your history (${loose.slice(0, 3).join(", ")}), so it was dropped. Answer this one yourself.`);
    return { id: q.id, answer, grounded: true };
  });
  return [...drafts, ...refused];
}

// ---- resume → profile ---------------------------------------------------------

const ParsedSchema = z.object({
  firstName: z.string(), lastName: z.string(), email: z.string(), phone: z.string(),
  city: z.string(), region: z.string(), country: z.string(),
  linkedin: z.string(), github: z.string(), portfolio: z.string(),
  headline: z.string().describe("Current title and focus, under 80 characters"),
  summary: z.string(),
  experience: z.array(z.object({
    company: z.string(), title: z.string(), location: z.string(),
    startDate: z.string().describe("YYYY-MM, or YYYY, or empty"), endDate: z.string().describe("YYYY-MM, or YYYY, or empty if current"),
    current: z.boolean(), bullets: z.array(z.string()),
  })),
  education: z.array(z.object({ school: z.string(), degree: z.string(), field: z.string(), startDate: z.string(), endDate: z.string(), gpa: z.string() })),
  skills: z.array(z.string()),
  yearsExperience: z.number().describe("Whole years of professional experience; 0 if unclear"),
});

export async function parseResume(text: string, backend: Backend = backendFor(null)): Promise<{ profile: Partial<Profile>; via: "model" | "heuristic" }> {
  // A whole resume, contact details and all, is not something to hand a free endpoint: those may keep what they are sent.
  if (backend.provider !== "mock" && backend.provider !== "gateway" && text.trim().length > 80) {
    const r = await structured({
      system: "Extract a structured profile from the resume text. Copy facts exactly as written; use an empty string (or empty list) for anything the resume does not state. Do not infer work authorization, demographics or anything else that is not written down. Most recent experience first. Keep each bullet as written.",
      user: `<resume>\n${text.slice(0, 30000)}\n</resume>`,
      schema: ParsedSchema,
    }, backend);
    return { profile: toProfile(r), via: "model" };
  }
  return { profile: heuristicParse(text), via: "heuristic" };
}

function toProfile(r: z.infer<typeof ParsedSchema>): Partial<Profile> {
  const base = ProfileSchema.parse({});
  return {
    basics: { ...base.basics, firstName: r.firstName, lastName: r.lastName, email: r.email, phone: r.phone, city: r.city, region: r.region, country: r.country, linkedin: r.linkedin, github: r.github, portfolio: r.portfolio, headline: r.headline, summary: r.summary },
    experience: r.experience, education: r.education, skills: r.skills,
    extras: { ...base.extras, yearsExperience: r.yearsExperience || null },
  };
}

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
const DATE = "(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?\\s+)?((?:19|20)\\d{2})";
const RANGE = new RegExp(`${DATE}\\s*(?:-|–|—|to)\\s*(?:${DATE}|(present|current|now))`, "i");
const ym = (mon: string | undefined, year: string | undefined) => (year ? (mon ? `${year}-${MONTHS[mon.toLowerCase().slice(0, 3)]}` : year) : "");

/**
 * Rule-based resume reader used when no model is configured. It gets contact
 * details, links, dated roles, degrees and a skills line from conventionally
 * formatted resumes; the onboarding screen asks the candidate to check the result.
 */
export function heuristicParse(text: string): Partial<Profile> {
  const base = ProfileSchema.parse({});
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const all = lines.join("\n");
  const find = (re: RegExp) => re.exec(all)?.[0] ?? "";

  const nameLine = lines.find((l) => /^[A-Z][A-Za-z'’.-]+(?: [A-Z][A-Za-z'’.-]+){1,3}$/.test(l) && !/resume|curriculum|experience|education/i.test(l)) ?? "";
  const [firstName = "", ...rest] = nameLine.split(" ");
  const loc = /([A-Z][a-zA-Z .]+),\s*([A-Z]{2})\b(?!\d)/.exec(lines.slice(0, 8).join(" | "));

  const section = (name: RegExp) => {
    const start = lines.findIndex((l) => name.test(l) && l.length < 40);
    if (start < 0) return [] as string[];
    const endRel = lines.slice(start + 1).findIndex((l) => /^(experience|work experience|professional experience|employment|education|skills|projects|certifications|publications|awards|summary|interests)\b/i.test(l) && l.length < 40);
    return lines.slice(start + 1, endRel < 0 ? undefined : start + 1 + endRel);
  };
  const isBullet = (l: string) => /^[•\-–*·▪◦●]/.test(l);
  const stripBullet = (l: string) => l.replace(/^[•\-–*·▪◦●]\s*/, "");

  const experience: Profile["experience"] = [];
  const exp = section(/^(work |professional )?experience|^employment/i);
  for (let i = 0; i < exp.length; i++) {
    const m = RANGE.exec(exp[i]);
    if (!m) { if (isBullet(exp[i]) && experience.length) experience[experience.length - 1].bullets.push(stripBullet(exp[i])); continue; }
    // The role header is the dated line plus, typically, the undated line just above or below it.
    const head = exp[i].replace(RANGE, "").replace(/[|,·•\-–—\s]+$/, "").trim();
    const near = !isBullet(exp[i - 1] ?? "•") && !RANGE.test(exp[i - 1] ?? "") ? exp[i - 1] : !isBullet(exp[i + 1] ?? "•") && !RANGE.test(exp[i + 1] ?? "") ? exp[i + 1] : "";
    const parts = [head, near ?? ""].join(" | ").split(/\s*(?:\||·| — | – | - | at |,)\s*/).map((s) => s.trim()).filter(Boolean);
    const titleIdx = parts.findIndex((p) => /manager|engineer|director|lead|analyst|designer|scientist|founder|consultant|associate|intern|head|officer|strategist|architect|owner|specialist|president/i.test(p));
    const title = titleIdx >= 0 ? parts[titleIdx] : parts[0] ?? "";
    const company = parts.find((p, n) => n !== titleIdx && !/^[A-Z][a-z]+,?\s[A-Z]{2}$/.test(p)) ?? "";
    experience.push({ company, title, location: "", startDate: ym(m[1], m[2]), endDate: m[5] ? "" : ym(m[3], m[4]), current: !!m[5], bullets: [] });
  }

  const education: Profile["education"] = [];
  for (const l of section(/^education/i)) {
    if (!/universit|college|institute|school|academy/i.test(l)) {
      const d = /(ph\.?d\.?|m\.?b\.?a\.?|master[^,|]*|bachelor[^,|]*|\bb\.?s\.?c?\b[^,|]*|\bm\.?s\.?c?\b[^,|]*|\bb\.?a\.?\b[^,|]*|\bb\.?tech\b[^,|]*)/i.exec(l);
      if (d && education.length && !education[education.length - 1].degree) {
        const e = education[education.length - 1];
        e.degree = d[0].trim();
        e.field = /\bin ([A-Z][A-Za-z &]+)/.exec(l)?.[1]?.trim() ?? e.field;
      }
      continue;
    }
    const d = /(ph\.?d\.?|m\.?b\.?a\.?|master[^,|]*|bachelor[^,|]*|\bb\.?s\.?c?\b[^,|]*|\bm\.?s\.?c?\b[^,|]*|\bb\.?a\.?\b[^,|]*)/i.exec(l);
    const years = [...l.matchAll(/(?:19|20)\d{2}/g)].map((m) => m[0]);
    const school = /([A-Z][A-Za-z.&' -]*(?:University|College|Institute|School|Academy)[A-Za-z.&' -]*)/.exec(l)?.[1]?.replace(/[,\s-]+$/, "") ?? l;
    education.push({ school: school.trim(), degree: d?.[0].trim() ?? "", field: /\bin ([A-Z][A-Za-z &]+)/.exec(l)?.[1]?.trim() ?? "", startDate: years.length > 1 ? years[0] : "", endDate: years[years.length - 1] ?? "", gpa: /gpa:?\s*([0-4]\.\d{1,2})/i.exec(l)?.[1] ?? "" });
  }

  const skillLines = section(/^(technical |core )?skills/i).join(", ").replace(/^[A-Za-z &/]+:\s*/, "");
  const skills = skillLines ? skillLines.split(/[,;|•·]\s*/).map((s) => s.replace(/^[A-Za-z &/]+:\s*/, "").trim()).filter((s) => s && s.length < 40).slice(0, 40) : termsIn(all).slice(0, 20);
  const firstYear = Math.min(...experience.map((e) => Number(e.startDate.slice(0, 4))).filter((y) => y > 1970));

  return {
    basics: {
      ...base.basics, firstName, lastName: rest.join(" "),
      email: find(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/), phone: find(/(?:\+?\d{1,3}[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}/),
      city: loc?.[1]?.split("|").pop()?.trim() ?? "", region: loc?.[2] ?? "", country: loc ? "United States" : "",
      linkedin: find(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_%-]+/), github: find(/(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9_-]+/),
      headline: experience[0] ? `${experience[0].title}${experience[0].company ? `, ${experience[0].company}` : ""}`.slice(0, 80) : "",
    },
    experience, education, skills,
    extras: { ...base.extras, yearsExperience: Number.isFinite(firstYear) ? new Date().getFullYear() - firstYear : null },
  };
}

// ---- tailoring ------------------------------------------------------------------

const TailorSchema = z.object({
  summary: z.string().describe("Two-sentence professional summary aimed at this job, built only from profile facts"),
  experience: z.array(z.object({ index: z.number().describe("Index into the profile's experience array"), bullets: z.array(z.string()) })),
  skills: z.array(z.string()).describe("The profile's skills, most relevant first. No new skills."),
  coverNote: z.string().describe("A cover note of at most 120 words"),
});

export interface Tailored {
  summary: string;
  experience: Array<{ index: number; bullets: string[] }>;
  skills: string[];
  coverNote: string;
  covered: string[];
  missing: string[];
  /** Numbers that appear in tailored bullets but nowhere in the original role — shown to the candidate as "check this". */
  unverified: string[];
  via: "model" | "keywords";
}

const numbers = (s: string) => new Set((s.match(/\d+(?:[.,]\d+)?%?x?/g) ?? []).map((n) => n.replace(/,/g, "")));

export async function tailorResume(profile: Profile, job: JobContext, backend: Backend = backendFor(null)): Promise<Tailored> {
  const jd = `${job.title ?? ""}\n${job.description ?? ""}`;
  const wanted = termsIn(jd).filter((t) => t !== "MBA" && t !== "CS degree");
  const mine = new Set(termsIn([profile.basics.summary, profile.skills.join(", "), ...profile.experience.flatMap((e) => e.bullets)].join("\n")));
  const covered = wanted.filter((t) => mine.has(t));
  const missing = wanted.filter((t) => !mine.has(t));
  const rank = (s: string) => termsIn(s).filter((t) => wanted.includes(t)).length;

  if (backend.provider === "mock") {
    // Without a model nothing is rewritten: we only reorder what is already true toward what the posting asks for.
    const cur = profile.experience[0];
    return {
      summary: cur ? `${cur.title} with ${profile.extras.yearsExperience ?? "several"} years of experience${covered.length ? ` in ${covered.slice(0, 3).join(", ").toLowerCase()}` : ""}.` : "",
      experience: profile.experience.map((e, index) => ({ index, bullets: [...e.bullets].sort((a, b) => rank(b) - rank(a)) })),
      skills: [...profile.skills].sort((a, b) => rank(b) - rank(a)),
      coverNote: "", covered, missing, unverified: [], via: "keywords",
    };
  }

  const out = await structured({
    system: `You tailor a resume to one job posting.

Non-negotiable: you may reorder, tighten and re-emphasise, but every claim must already be in the profile. Do not add employers, titles, dates, tools, metrics or scope the candidate did not state. Do not add skills. If the posting wants something the profile lacks, leave it out — it will be listed separately as a gap.

Write bullets impact-first: outcome and number, then how. One line each, strong verb, no "responsible for". Keep the number of bullets per role the same or fewer.`,
    user: `<profile>\n${profileBrief(profile)}\n</profile>\n\n<job>\n${JSON.stringify({ title: job.title, company: job.company, description: (job.description || "").slice(0, 8000) })}\n</job>`,
    schema: TailorSchema,
    effort: "medium",
  }, backend);

  // Trust but verify: anything the model added that we can check mechanically is removed or flagged.
  const skillSet = new Set(profile.skills.map((s) => s.toLowerCase()));
  const unverified: string[] = [];
  const experience = out.experience
    .filter((e) => profile.experience[e.index])
    .map((e) => {
      const original = numbers(profile.experience[e.index].bullets.join(" "));
      for (const b of e.bullets) for (const n of numbers(b)) if (!original.has(n)) unverified.push(`${profile.experience[e.index].company}: “${n}” in “${b.slice(0, 80)}”`);
      return e;
    });
  return { summary: out.summary, experience, skills: out.skills.filter((s) => skillSet.has(s.toLowerCase())), coverNote: out.coverNote, covered, missing, unverified, via: "model" };
}
