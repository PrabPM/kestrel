import { z } from "zod";
import { ProfileSchema, SENSITIVE_KEYS, classifyField, type Draft, type DraftQuestion, type Profile } from "@kestrel/shared";
import { termsIn } from "../jobs/lexicon";
import { provider, structured } from "./index";
import { mockDraft } from "./mock";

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
    answer: z.string().describe("The answer text, or for choice questions the exact text of one option. Empty when not grounded."),
    grounded: z.boolean().describe("True only if every fact in the answer comes from the candidate profile."),
    note: z.string().describe("When not grounded: one short sentence telling the candidate what is missing. Otherwise empty."),
  })),
});

const DRAFT_SYSTEM = `You draft answers to employer application questions for a job candidate, using their profile and the posting.

Rules that override everything else:
- Use only facts present in the candidate profile. Never invent employers, titles, dates, metrics, tools, degrees or opinions about the employer's product.
- If the profile does not contain what a question needs, do not guess: return an empty answer with grounded=false and say what is missing.
- Never answer questions about work authorization, visa sponsorship, citizenship, demographics, disability, veteran status, criminal history, references or legal agreements. Return grounded=false for those.
- For choice questions, the answer must be exactly one of the provided options, and only when the profile settles it.

Style: first person, specific, plain. Lead with the outcome and the number when the profile has one. No flattery of the employer, no filler openings, no buzzwords. Two to five sentences unless a length limit says otherwise; respect maxLength in characters.`;

export async function draftAnswers(questions: DraftQuestion[], profile: Profile, job: JobContext): Promise<Draft[]> {
  // Sensitive questions never reach a model, whatever the caller sent.
  const safe = questions.filter((q) => !SENSITIVE_KEYS.has(classifyField({ label: q.label, choice: q.kind === "choice" }).key));
  const refused: Draft[] = questions.filter((q) => !safe.includes(q)).map((q) => ({ id: q.id, answer: "", grounded: false, note: "Eligibility and legal questions are never drafted" }));
  if (!safe.length) return refused;
  if (provider() === "mock") return [...mockDraft(safe, { profile, job }), ...refused];

  const out = await structured({
    system: DRAFT_SYSTEM,
    user: `<candidate_profile>\n${profileBrief(profile)}\n</candidate_profile>\n\n<job>\n${JSON.stringify({ title: job.title, company: job.company, description: (job.description || "").slice(0, 6000) })}\n</job>\n\n<questions>\n${JSON.stringify(safe)}\n</questions>\n\nReturn one draft per question id.`,
    schema: DraftsSchema,
    effort: "medium",
  });
  const byId = new Map(out.drafts.map((d) => [d.id, d]));
  const drafts = safe.map((q): Draft => {
    const d = byId.get(q.id);
    if (!d || !d.grounded || !d.answer.trim()) return { id: q.id, answer: "", grounded: false, note: d?.note || "Your profile does not cover this" };
    // A choice answer that is not literally one of the options is treated as no answer.
    if (q.kind === "choice" && !(q.options ?? []).includes(d.answer)) return { id: q.id, answer: "", grounded: false, note: "No option clearly follows from your profile" };
    return { id: q.id, answer: q.maxLength ? d.answer.slice(0, q.maxLength) : d.answer, grounded: true };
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

export async function parseResume(text: string): Promise<{ profile: Partial<Profile>; via: "model" | "heuristic" }> {
  if (provider() !== "mock" && text.trim().length > 80) {
    const r = await structured({
      system: "Extract a structured profile from the resume text. Copy facts exactly as written; use an empty string (or empty list) for anything the resume does not state. Do not infer work authorization, demographics or anything else that is not written down. Most recent experience first. Keep each bullet as written.",
      user: `<resume>\n${text.slice(0, 30000)}\n</resume>`,
      schema: ParsedSchema,
    });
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

export async function tailorResume(profile: Profile, job: JobContext): Promise<Tailored> {
  const jd = `${job.title ?? ""}\n${job.description ?? ""}`;
  const wanted = termsIn(jd).filter((t) => t !== "MBA" && t !== "CS degree");
  const mine = new Set(termsIn([profile.basics.summary, profile.skills.join(", "), ...profile.experience.flatMap((e) => e.bullets)].join("\n")));
  const covered = wanted.filter((t) => mine.has(t));
  const missing = wanted.filter((t) => !mine.has(t));
  const rank = (s: string) => termsIn(s).filter((t) => wanted.includes(t)).length;

  if (provider() === "mock") {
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
  });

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
