import { classifyField, emptyProfile, questionCurrency, residenceAnswer, SENSITIVE_KEYS, workdayJobPlace, type AgentField, type Profile } from "@kestrel/shared";
import { estimateYears } from "../jobs/match";
import { termsIn } from "../jobs/lexicon";
import { mockDraft, yearsSubject } from "../llm/mock";
import type { ChatMessage, ChatProvider, ToolCall, ToolSpec } from "./providers";

/**
 * A stand-in for the agent's model (KESTREL_AGENT=mock), for when there is no API allowance. It plays the
 * model's part in the real loop: it reads the page the harness describes, calls get_profile and
 * find_saved_answer like a model would, then answers each open field with fill / check /
 * leave_for_candidate. The harness checks every answer as it would a model's, and the extension fills them.
 *
 * Where its answers come from, in order: the candidate's saved answer to a similar question; the built-in
 * drafter (fixed phrasing over profile facts, lib/llm/mock.ts); and, only when the prompt says the
 * candidate wants nothing left to them, "Yes" to a plain willingness question. Anything else is left for
 * the candidate. It never invents a fact.
 */

const OPEN = new Set(["unanswered", "suggested", "failed", "needs_you"]);
const norm = (s: string) => s.trim().toLowerCase().replace(/[\s.]+$/g, "").replace(/\s+/g, " ");
const tokens = (s: string) => Math.ceil(s.length / 4);

/** The fields of the latest page the harness described ("Open fields (n):" then one JSON line each). */
export function openFields(messages: ChatMessage[]): AgentField[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    const at = m.content.indexOf("Open fields (");
    if (at < 0) continue;
    const block = m.content.slice(at).split("\n\n")[0].split("\n").slice(1);
    const out: AgentField[] = [];
    for (const line of block) {
      try { out.push(JSON.parse(line) as AgentField); } catch { /* "none" */ }
    }
    return out;
  }
  return [];
}

/** What the latest page shows as already answered ("Already filled (n):" then "label: value" per line). */
function filledFields(messages: ChatMessage[]): Array<{ label: string; value: string }> {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    const at = m.content.indexOf("Already filled (");
    if (at < 0) continue;
    return m.content.slice(at).split("\n\n")[0].split("\n").slice(1).flatMap((line) => {
      const k = line.lastIndexOf(": ");
      return k > 0 ? [{ label: line.slice(0, k), value: line.slice(k + 2) }] : [];
    });
  }
  return [];
}

function jobOf(messages: ChatMessage[]): { title?: string; company?: string; description?: string; url?: string } {
  const first = messages.find((m) => m.role === "user");
  const head = first && first.role === "user" ? first.content : "";
  const m = /^Job: (.*?) at (.*?)(?: \((http[^)]*)\))?\n/.exec(head);
  const description = /Job description:\n([\s\S]*?)\n\n(?:Page:|$)/.exec(head)?.[1];
  return { title: m?.[1] || undefined, company: m?.[2] || undefined, description, url: m?.[3] || undefined };
}

/** What a tool told the model, by call id. */
function results(messages: ChatMessage[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of messages) if (m.role === "tool") out.set(m.callId, m.content);
  return out;
}

function profileFrom(messages: ChatMessage[]): Profile | null {
  const told = results(messages);
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const c of m.calls) {
      if (c.name !== "get_profile") continue;
      try {
        const v = JSON.parse(told.get(c.id) ?? "") as Record<string, Record<string, unknown> | unknown[]>;
        const base = emptyProfile();
        return {
          ...base,
          basics: { ...base.basics, ...(v.basics as object) },
          experience: (v.experience as Profile["experience"]) ?? [],
          education: (v.education as Profile["education"]) ?? [],
          skills: (v.skills as string[]) ?? [],
          preferences: { ...base.preferences, ...(v.preferences as object) },
          eligibility: { ...base.eligibility, ...(v.eligibility as object) },
          standing: { ...base.standing, ...(v.standingAnswers as object) },
          extras: { ...base.extras, ...(v.extras as object) },
        } as Profile;
      } catch { return null; }
    }
  }
  return null;
}

/** The saved answer find_saved_answer returned for a field, with the employer it was written for. */
function savedFor(messages: ChatMessage[], uid: string): { answer: string; otherEmployer?: string } | null {
  const told = results(messages);
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const c of m.calls) {
      if (c.name !== "find_saved_answer" || c.args.__uid !== uid) continue;
      const r = /^Saved answer \(similarity [\d.]+\) to "[\s\S]*?":\n([\s\S]*?)(?: It was written for (.+?): adapt it, do not name that employer\.)?$/.exec(told.get(c.id) ?? "");
      if (r) return { answer: r[1].trim(), otherEmployer: r[2] };
    }
  }
  return null;
}

/** The uids this model has already acted on (filled, checked or left) in this session. */
function handled(messages: ChatMessage[]): Set<string> {
  const out = new Set<string>();
  for (const m of messages) if (m.role === "assistant") for (const c of m.calls) if (c.name !== "find_saved_answer" && typeof c.args.uid === "string") out.add(c.args.uid);
  return out;
}
const looked = (messages: ChatMessage[]) => new Set(messages.flatMap((m) => (m.role === "assistant" ? m.calls.filter((c) => c.name === "find_saved_answer").map((c) => String(c.args.__uid)) : [])));

/** What the label calls an acknowledgement is decided by the consent rule, as the harness does. */
const ackLike = (f: AgentField) => !!f.consent || classifyField({ label: f.label, choice: !!f.options?.length }).key === "acknowledgement";
const sensitive = (f: AgentField) => !ackLike(f) && (!!f.sensitive || SENSITIVE_KEYS.has(classifyField({ label: f.label, choice: !!f.options?.length }).key));

/** An option that says what the answer says: the same words, or one that starts the other ("Yes" and "Yes, I am…"). */
function optionFor(options: string[], answer: string): string | undefined {
  const a = norm(answer);
  if (!a) return undefined;
  return options.find((o) => norm(o) === a)
    ?? options.find((o) => norm(o).startsWith(`${a} `) || norm(o).startsWith(`${a},`))
    ?? options.find((o) => a.startsWith(`${norm(o)} `) || a.startsWith(`${norm(o)},`) || a.startsWith(`${norm(o)}.`));
}

/** A plain question about willingness or comfort ("Are you willing to travel up to 25%?"), not about a fact. */
const WILLING = /\b(willing|comfortable|open to|able to (work|commute|travel|relocate|come|meet (this|the|these) requirements?)|agree(able)? to (work|travel|relocate)|can you (work|commute|travel|relocate|come)|interested in (working|relocating))\b/i;
const FACTUAL = /\b(have you (ever )?(been|worked|held|had|received|applied)|do you (currently )?(hold|have|possess)|are you (currently )?(employed|a (current|former))|years|how many|which|what)\b/i;

/** The words of a work-arrangement option, by the profile's work mode. */
const MODE: Record<string, RegExp> = {
  any: /\bno preference\b|\bany\b|\bflexible\b|open to (all|any|either)|\bno strong preference\b/i,
  remote: /\bremote\b|work from home|\bwfh\b/i,
  hybrid: /\bhybrid\b/i,
  onsite: /\bin[- ]office\b|\bon-?site\b|\bin[- ]person\b|office full[- ]time/i,
};

/** The pay range a posting states ("$150,000 – $190,000", "$150K-$190K"), per year; null when it states none. */
export function postedRange(description: string): [number, number] | null {
  const m = /\$\s?(\d{2,3}(?:,\d{3})+|\d{2,3}(?:\.\d)?\s?[kK])\s*(?:-|–|—|to)\s*\$?\s?(\d{2,3}(?:,\d{3})+|\d{2,3}(?:\.\d)?\s?[kK])/.exec(description);
  if (!m) return null;
  const n = (x: string) => (/k$/i.test(x.trim()) ? parseFloat(x) * 1000 : Number(x.replace(/,/g, "")));
  const [a, b] = [n(m[1]), n(m[2])];
  return a >= 20000 && b >= a ? [a, b] : null;
}

/**
 * Does the record clearly meet what the posting asks for? Needs the posting to state its years (the highest figure
 * given for experience is taken) and, if it names a degree, a degree at least that level in the record.
 */
export function meetsMinimums(p: Profile, description: string): boolean {
  const d = description.replace(/\s+/g, " ");
  const asked = [...d.matchAll(/(\d{1,2})\s*\+?\s*(?:or more |plus )?years?(?: of)?[^.;]{0,80}?experience/gi)].map((m) => Number(m[1])).filter((n) => n > 0 && n < 30);
  if (!asked.length) return false;
  const have = p.extras?.yearsExperience ?? estimateYears(p);
  if (!have || have < Math.max(...asked)) return false;
  const degrees = (p.education ?? []).map((e) => `${e.degree} ${e.field ?? ""}`).join(" | ");
  const master = /\bmaster|\bm\.?s\.?c?\b|\bmba\b|\bm\.?tech|\bph\.?d|doctor/i.test(degrees);
  const bachelor = master || /\bbachelor|\bb\.?s\.?c?\b|\bb\.?a\b|\bb\.?tech|\bb\.?e\b|undergraduate degree/i.test(degrees);
  if (/\bph\.?d|doctorate/i.test(d) && /(ph\.?d|doctorate)[^.;]{0,40}\brequired|required[^.;]{0,40}(ph\.?d|doctorate)/i.test(d)) return false;
  if (/master'?s?|\bmba\b/i.test(d) && /(master'?s?|mba)[^.;]{0,40}\brequired|required[^.;]{0,40}(master'?s?|mba)/i.test(d) && !master) return false;
  if (/bachelor'?s?|\bdegree\b/i.test(d) && !bachelor) return false;
  return true;
}

// A resume bullet's clauses ("…for 180 agents; reduced handling time…") joined as one sentence: the voice pass makes a
// ";" a full stop, which would leave the second clause without its "I".
const sentence = (s: string) => s.trim().replace(/[.;,\s]+$/, "").replace(/;\s+/g, ", and ");
const listOf = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0] ?? "");
const lower1 = (s: string) => (s ? s[0].toLowerCase() + s.slice(1) : s);
/** Programming languages, frameworks and developer tools, as a skills list names them. */
const CODE = /^(sql|python|java|javascript|typescript|go|golang|rust|c|c\+\+|c#|ruby|php|scala|kotlin|swift|r|bash|html|css|react|react native|node(\.js)?|angular|vue(\.js)?|next\.js|fastapi|django|flask|spring( boot)?|\.net|langchain|llamaindex|pandas|numpy|pytorch|tensorflow|scikit-learn|spark|pyspark|docker|kubernetes|git|graphql)$/i;
/** Industries and problem domains, as a skills list names them. */
const DOMAIN = /^(fintech|payments?|payment infrastructure|banking|insurance|insurtech|lending|wealth( management)?|capital markets|healthcare|health ?tech|digital health|e-?commerce|retail|saas|b2b( saas)?|b2c|edtech|education|logistics|supply chain|telecom\w*|media|gaming|ad ?tech|advertising|marketplaces?|crypto|blockchain|real estate|travel|hospitality|energy|automotive|cybersecurity|ai|artificial intelligence|machine learning|generative ai|data|analytics)$/i;
/** AI tools and building blocks named in a record. */
const AI_TOOL = /\b(chat ?gpt|gpt-?\d[\w.]*|openai|claude|gemini|copilot|cursor|llama ?\d*|mistral|deepseek(?: v\d)?|langchain|llamaindex|hugging ?face|mcp|n8n|zapier|rag(?: pipelines?)?|vertex ai|bedrock|sagemaker|pytorch|tensorflow|scikit-learn|xgboost|midjourney|perplexity)\b/gi;
const AI_WORK = /\b(ai|llms?|gpt|gen ?ai|generative|deepseek|langchain|rag|machine learning|ml|mcp|copilot|chatbot|assistant)\b/i;

/** "Why are you the ideal candidate?": the record's years and current role, its strongest result, and where it meets the posting. */
function fitAnswer(p: Profile, job: { title?: string; description?: string }): string | null {
  const roles = p.experience ?? [];
  const cur = roles.find((e) => e.current) ?? roles[0];
  if (!cur) return null;
  const years = p.extras?.yearsExperience;
  const best = roles.flatMap((e) => e.bullets.map((b) => ({ e, b }))).find(({ b }) => /\d/.test(b) && /^(owned|led|shipped|built|launched|grew|drove|scaled|delivered|designed)\b/i.test(b.trim()));
  const mine = termsIn([p.skills.join(", "), ...roles.flatMap((e) => e.bullets)].join("\n"));
  const overlap = job.description ? termsIn(job.description).filter((t) => mine.includes(t)) : [];
  const degrees = (p.education ?? []).filter((e) => e.degree?.trim()).map((e) => `${e.degree}${e.field ? ` in ${e.field}` : ""}`);
  return [
    years ? `I have ${years} years of experience, and I am currently ${cur.title} at ${cur.company}.` : `I am currently ${cur.title} at ${cur.company}.`,
    best ? `At ${best.e.company} I ${lower1(sentence(best.b))}.` : "",
    overlap.length ? `That is the work this role describes: ${overlap.slice(0, 3).join(", ").toLowerCase()}.` : "",
    degrees.length ? `I also hold a ${degrees.slice(0, 2).join(" and a ")}, so I work comfortably with both engineering and the business.` : "",
  ].filter(Boolean).join(" ");
}

/** A degree's level: 3 doctorate, 2 master's, 1 bachelor's, 0 anything else. */
const degreeLevel = (s: string) => (/doctor|ph\.?\s?d/i.test(s) ? 3 : /master|\bm\.?s\.?c?\b|\bmba\b|\bm\.?tech\b|\bm\.?eng\b|\bm\.?a\.?\b/i.test(s) ? 2 : /bachelor|\bb\.?s\.?c?\b|\bb\.?a\.?\b|\bb\.?tech\b|\bb\.?e\.?\b|undergraduate/i.test(s) ? 1 : 0);

/**
 * "Do you have a Bachelor's of Science degree or higher from an accredited course of study in data science, machine
 * learning, applied statistics, mathematics, computer science or engineering?" (Boeing, 8 Nov 2026): true when a degree on
 * record, completed, is at that level (or above, where the question allows it) and in one of the fields it names. Only a
 * yes is read off the record; false means the record does not show one, which is the candidate's to answer.
 */
export function holdsDegree(question: string, p: Profile, now = new Date()): boolean {
  const q = question.replace(/[’‘]/g, "'").replace(/\s+/g, " ");
  if (!/^\s*(do you (have|hold|possess)|have you (earned|completed|obtained|received|been awarded))\b/i.test(q) || !/\bdegree\b/i.test(q)) return false;
  const asked = degreeLevel(q.split(/\bdegree\b/i)[0]);
  if (!asked) return false;
  const higher = /\bor (higher|above|greater|more advanced)\b|\bat least\b|\bminimum\b/i.test(q);
  const science = /\bof science\b|\bscience degree\b/i.test(q.split(/\bdegree\b/i)[0]);
  const tail = /\bin ((?:(?!\bin\b)[^?])+)\??\s*$/i.exec(q)?.[1] ?? "";
  const fields = tail.split(/\s*,\s*(?:or |and )?|\s+or\s+|\s+and\s+/).map((x) => x.trim().toLowerCase()).filter((x) => x && !/related|equivalent|similar|other/.test(x));
  const ym = (s: string) => /^(\d{4})(?:-(\d{1,2}))?/.exec(s.trim());
  return (p.education ?? []).some((e) => {
    const lv = degreeLevel(e.degree ?? "");
    if (!lv || lv < asked || (lv > asked && !higher)) return false;
    if (science && lv === asked && !/science|\bb\.?s\.?c?\b|\bm\.?s\.?c?\b/i.test(e.degree)) return false;
    const end = ym(e.endDate ?? "");
    if (!end || new Date(Number(end[1]), Number(end[2] ?? 12) - 1, 1) > now) return false;
    const of = `${e.degree} ${e.field ?? ""}`.toLowerCase();
    return !fields.length || fields.some((x) => of.includes(x));
  });
}

/** Kinds of work a question can ask about, and what in a record shows each (skills, or a role's own words). */
const WORK_KINDS: Array<[RegExp, RegExp]> = [
  [/\b(analy[sz](e|es|ed|ing|is)|analytics)\b.{0,15}\bdata\b|\bdata analy(sis|tics)\b/i, /\bdata analysis\b|\banaly[sz]\w*\b.{0,40}\b(data|sql)\b|\bsql\b|\banalytics\b/i],
  [/\b(metrics?|kpis?|dashboards?)\b.{0,15}\b(reports?|reporting|dashboards?)\b|\b(generat|build|creat|produc)\w* (\w+ )?reports?\b/i, /\bdashboards?\b|\bmis\b|\breport(s|ing)\b|\bkpis?\b/i],
];
/**
 * "Do you have experience with analyzing data and generating metrics reports?" (Boeing, 8 Nov 2026): yes when the record
 * shows every kind of work it names; a part Kestrel cannot place, or one the record does not show, leaves it to the candidate.
 */
export function hasExperienceWith(question: string, p: Profile): boolean {
  const subject = /^\s*do you have (any |prior |previous |hands-on |professional |demonstrated |proven )?experience (with|in|of) (.+?)\??\s*$/i.exec(question.replace(/\s+/g, " "))?.[3];
  if (!subject) return false;
  const parts = subject.split(/\s*,\s*(?:and |or )?|\s+and\s+/).filter(Boolean);
  const record = [...(p.skills ?? []), ...(p.experience ?? []).flatMap((e) => e.bullets)].join("\n");
  return parts.length > 0 && parts.every((part) => WORK_KINDS.some(([asks, shows]) => asks.test(part) && shows.test(record)));
}

/**
 * Questions the record settles that the built-in drafter does not phrase: what a model would read straight off
 * the profile. Returns the value to fill, or null.
 */
/** The name, when it is this employer's own (the posting's company or one of its other names); otherwise undefined. */
function thisEmployer(name: string | undefined, job: { company?: string; aliases?: string[] }): string | undefined {
  const key = (s: string) => s.toLowerCase().replace(/\b(inc|llc|ltd|corp|corporation|co|company|bank|group|holdings)\b\.?/g, "").replace(/[^a-z0-9]/g, "");
  const n = name ? key(name) : "";
  if (n.length < 2) return undefined;
  return [job.company, ...(job.aliases ?? [])].some((c) => { const k = c ? key(c) : ""; return !!k && (k === n || (Math.min(k.length, n.length) >= 3 && (k.startsWith(n) || n.startsWith(k)))); }) ? name : undefined;
}

function recordAnswer(f: AgentField, p: Profile, job: { title?: string; company?: string; aliases?: string[]; description?: string; url?: string }, filled: Array<{ label: string; value: string }> = []): string | null {
  const options = (f.options ?? []).filter((o) => o.trim());
  const l = f.label;
  const b0 = p.basics;
  // Languages the candidate speaks (owner, 8 Nov 2026: "only know english, hindi"). How well is not in the record: a
  // proficiency question stays theirs (ownersOwn).
  const langs = (p.extras?.languages ?? []).map((x) => x.trim()).filter(Boolean);
  if (langs.length && !/\bproficien|\blevel\b|\brate\b|\brating\b|\bhow (well|fluent)/i.test(l)) {
    const yesNo = (yes: boolean) => (options.length ? optionFor(options, yes ? "Yes" : "No") ?? null : yes ? "Yes" : "No");
    // Baldwin: "Do you speak any other languages besides English?"
    const other = /\b(speak|read|write|know|fluent in)\b.{0,40}\b(other|additional|another|more than one)\b.{0,20}\blanguages?\b(?:.{0,30}?\b(?:besides|other than|apart from|except|in addition to)\s+([a-z]+))?/i.exec(l);
    if (other) {
      const base = (other[3] ?? "english").toLowerCase();
      const rest = langs.filter((x) => x.toLowerCase() !== base);
      if (options.length) return yesNo(rest.length > 0);
      return rest.length ? rest.join(", ") : "No";
    }
    // H&R Block: "Language 1", "Language 2".
    const nth = /^\s*language\s*(\d)\s*\*?\s*$/i.exec(l);
    if (nth) {
      const name = langs[Number(nth[1]) - 1];
      if (name) return options.length ? optionFor(options, name) ?? null : name;
    }
    // "Which languages do you speak?", "Languages spoken"
    if (/\b(which|what|list|all)\b.{0,30}\blanguages?\b|^\s*languages?( spoken| you speak)?\s*\*?:?\s*$/i.test(l)) {
      if (!options.length) return langs.join(", ");
      const rows = langs.map((x) => optionFor(options, x)).filter((x): x is string => !!x);
      if (rows.length && (f.kind === "checkbox_group" || f.kind === "multiselect")) return rows.join(" | ");
      if (rows.length === 1) return rows[0];
    }
    // "Do you speak Spanish?" as Yes / No.
    const one = /\b(?:speak|fluent in|read and write|communicate in)\s+(english|hindi|spanish|french|german|mandarin|chinese|cantonese|japanese|portuguese|arabic|korean|italian|russian|punjabi|urdu|bengali|tamil|telugu|marathi|gujarati|vietnamese|tagalog|dutch|polish|turkish|hebrew)\b/i.exec(l);
    if (one) {
      const r = yesNo(langs.some((x) => x.toLowerCase() === one[1].toLowerCase()));
      if (r) return r;
    }
  }
  // "Salary Currency" as a list of currencies (NCR, Workday, 8 Nov 2026): the one the candidate's pay expectation is in.
  if (options.length >= 2 && /\bcurrency\b/i.test(l) && !/\b(current|previous|last|prior|most recent)\b/i.test(l)) {
    const want = (p.extras?.salaryCurrency || "USD").toUpperCase().replace(/[^A-Z]/g, "") || "USD";
    const coded = options.filter((o) => new RegExp(`\\b${want}\\b`, "i").test(o));
    const rows = coded.length ? coded : options.filter((o) => questionCurrency(o) === want);
    // "Hong Kong Dollar" is dollars too: the US one says so.
    const one = want === "USD" && rows.length > 1 ? rows.filter((o) => /\bu\.?s\.?\b|united states|american/i.test(o)) : rows;
    if (one.length === 1) return one[0];
  }
  // "Please confirm your 10-digit mobile phone number (without the country code) using numeric values only" (Walmart,
  // 8 Nov 2026): the profile's number, digits only. Too long a label for the filler's phone rule.
  if (!options.length && /\byour\b.{0,40}\b(mobile|cell(ular)?|phone|telephone)( phone)? number\b/i.test(l) && /\b(confirm|re-?enter|verify|enter|provide)\b/i.test(l) && !/\b(reference|referee|referr\w*|manager|supervisor|emergency|recruiter|their|his|her)\b/i.test(l) && /\d/.test(b0?.phone ?? "")) {
    const digits = b0.phone.replace(/\D/g, "");
    return /\b10[- ]digit|without (the )?country code/i.test(l) && digits.length > 10 && /^(united states|usa?|u\.s\.a?\.?)$/i.test(b0.country.trim()) ? digits.slice(-10) : digits;
  }
  // "Please include the amount." under a pay-period list already answered "Annual Salary" (Sysco, 8 Nov 2026): the
  // yearly figure, as the salary rule below gives it. An hourly period is not one the record holds.
  if (!options.length && /\bamount\b/i.test(l) && !/\b(loan|debt|bonus|equity|stock|relocation|sign[- ]on|commission|current|previous|last|prior)\b/i.test(l) && p.extras?.salaryMin
    // NCR's period list says "Annual Gross Salary" (8 Nov 2026).
    && filled.some((x) => /^(annual|yearly|per year|annually|annual (gross )?(salary|pay|base( salary)?)|annual gross|salary|salaried)$/i.test(x.value.trim()) && !/\b(current|previous|last|most recent|prior)\b/i.test(x.label))) return String(p.extras.salaryMin);
  // "Please mention your relevant years of experience." as "1 Year … 8 Years" (Synechron, 8 Nov 2026): the record's years.
  const yrs0 = p.extras?.yearsExperience;
  if (options.length >= 3 && yrs0 && /\byears?\b.{0,30}\bexperience\b|\bexperience\b.{0,30}\byears?\b/i.test(l) && !yearsSubject(l)) {
    const n = Math.floor(yrs0);
    const row = options.find((o) => {
      const t = o.trim();
      let m = /^(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*(?:years?|yrs?)?$/i.exec(t);
      if (m) return n >= Number(m[1]) && n <= Number(m[2]);
      m = /^(\d{1,2})\s*\+\s*(?:years?|yrs?)?$|^(\d{1,2})\s*(?:years?|yrs?)?\s*(?:or more|and above|or above)$/i.exec(t);
      if (m) return n >= Number(m[1] ?? m[2]);
      m = /^(\d{1,2})\s*(?:years?|yrs?)$/i.exec(t);
      return !!m && Number(m[1]) === n;
    });
    if (row) return row;
  }
  // "Please mention your Top 5 programming skills." (Synechron, 8 Nov 2026): the languages and frameworks the skills list names.
  if (!options.length && /\b(programming|coding)\b.{0,20}\b(skills?|languages?)\b/i.test(l)) {
    const have = (p.skills ?? []).filter((s) => CODE.test(s.trim()));
    if (have.length) return have.slice(0, Number(/\btop (\d{1,2})\b/i.exec(l)?.[1] ?? 5)).join(", ");
  }
  // "What are your Industry and Domain Experience?" (Synechron, 8 Nov 2026): the domains in the skills list, and where.
  if (!options.length && /\b(industr(y|ies)|domains?)\b.{0,30}\b(experience|expertise|background)\b|\b(experience|expertise)\b.{0,20}\b(industr(y|ies)|domains?)\b/i.test(l)) {
    const domains = (p.skills ?? []).filter((s) => DOMAIN.test(s.trim()));
    const at = [...new Set((p.experience ?? []).map((e) => e.company).filter(Boolean))].slice(0, 3);
    if (domains.length && at.length) return `${listOf(domains)}, in roles at ${listOf(at)}.`;
  }
  // "Which AI tools have you used in your work, education, or personal projects?" (CSI, 8 Nov 2026): the ones the record names.
  if (!options.length && /\b(which|what)\b.{0,40}\b(ai|artificial intelligence|gen ?ai|llms?)\b.{0,30}\b(tools?|platforms?|products?|models?)\b/i.test(l)) {
    const hay = [...(p.skills ?? []), ...(p.experience ?? []).flatMap((e) => e.bullets)].join("\n");
    const seen = new Map<string, string>();
    for (const m of hay.matchAll(AI_TOOL)) { const k = m[1].toLowerCase().replace(/ pipelines?$/, ""); if (!seen.has(k)) seen.set(k, m[1]); }
    if (seen.size) return `I have used ${listOf([...seen.values()])}.`;
  }
  // "Describe a specific example of how you used AI to help complete a task…" (CSI, 8 Nov 2026): the record's own AI work.
  if (!options.length && /\b(example|time|instance)\b.{0,60}\b(used?|using|applied|leveraged)\b.{0,20}\b(ai|artificial intelligence|gen ?ai|llms?|machine learning)\b/i.test(l)) {
    const hit = (p.experience ?? []).flatMap((e) => e.bullets.map((b) => ({ e, b }))).find(({ b }) => AI_WORK.test(b));
    if (hit) return `At ${hit.e.company}, as ${hit.e.title}, I ${lower1(sentence(hit.b))}.`;
  }
  // "Explain why you believe you are the ideal candidate for this position" (Guidewire, 8 Nov 2026).
  if (!options.length && /\b(ideal|right|best|strong(est)?|good|great) (candidate|fit)\b|why should we (hire|choose|select) you|what makes you (qualified|a (good|great|strong) fit|the (right|best|ideal))/i.test(l)) {
    const fit = fitAnswer(p, job);
    if (fit) return fit;
  }
  // "Do you have a High School Diploma or equivalent?" (Frost Bank, 8 Nov 2026): yes for anyone with a degree on record.
  if (/\b(high school (diploma|education)|\bged\b|secondary school (diploma|certificate))/i.test(l) && /\b(do you have|have you (completed|earned|obtained|received|graduated))\b/i.test(l) && (p.education ?? []).some((e) => e.degree?.trim())) {
    if (!options.length) return "Yes";
    const yes = options.find((o) => /^yes\b/i.test(o.trim()));
    if (yes) return yes;
  }
  // Age asked the other way round ("Are you younger than 18 years old?", GE HealthCare, 8 Nov 2026): no, for an adult.
  if (/\b(younger than|under( the age of)?|below( the age of)?|less than) (18|eighteen)\b/i.test(l) && p.eligibility?.over18 === "yes") {
    if (!options.length) return "No";
    const no = options.find((o) => /^no\b/i.test(o.trim()));
    if (no) return no;
  }
  // "Do you meet the minimum education and years of experience required for this position?" (Chamberlain, 8 Nov 2026):
  // the posting's own minimums against the record. Only a clear yes is read off it; anything less is the candidate's.
  if (options.length && /\bmeet (all )?(of )?the (minimum|basic|required)\b|\bminimum (education|qualifications|requirements)\b.*\b(meet|have|possess)\b/i.test(l)) {
    const yes = options.find((o) => /^yes\b/i.test(o.trim()));
    if (yes && meetsMinimums(p, job.description ?? "")) return yes;
  }
  const b = p.basics;
  const yesRow = () => options.find((o) => /^yes\b/i.test(o.trim()));
  const noRow = () => options.find((o) => /^no\b/i.test(o.trim()));
  // Boeing's degree and experience questions (8 Nov 2026): yes when the record shows it, never a no read off its silence.
  if (holdsDegree(l, p) || hasExperienceWith(l, p)) {
    if (!options.length) return "Yes";
    const yes = yesRow();
    if (yes) return yes;
  }
  // "Is the position you are applying to within the state of Maryland?" (F.N.B., 8 Nov 2026) asks about the posting, which
  // its Workday address places ("/job/Pittsburgh-PA/…"). Nothing about the candidate.
  if (options.length && /\b(position|role|job|opening)\b.{0,50}\b(in|within|located|based)\b/i.test(l) && !/\byou (live|reside|are (located|based))\b/i.test(l)) {
    const place = workdayJobPlace(job.url ?? "");
    const said = place ? residenceAnswer(l, p, place) : null;
    const row = said === "yes" ? yesRow() : said === "no" ? noRow() : undefined;
    if (row) return row;
  }
  // iCIMS asks the "Type" of the address it has just been given (Home / Other: IDEMIA, 8 Nov 2026). The address the filler
  // gives is the record's own, where the candidate lives (this view of the record holds its town, not its street). A phone's
  // Type, with Mobile among its rows, is the filler's.
  if (/^(address )?type$/i.test(l.trim()) && (b?.address || b?.city) && !options.some((o) => /mobile|cell|phone/i.test(o))) {
    const home = options.find((o) => /^home\b/i.test(o.trim()));
    if (home) return home;
  }
  // "Did a current X refer you to this position and, if so, who?" with no referrer on the record (referredBy "NA").
  if (/\b(refer(red)? you|referral|who referred)\b/i.test(l) && /^(n\/?a|none|no)?$/i.test((p.standing?.referredBy ?? "").trim())) {
    if (options.length) { const no = noRow(); if (no) return no; } else return "No";
  }
  // "Did you meet with or see X while attending an event or conference?": the record says how the posting was found (its site).
  if (options.length && /\b(meet|met|see|saw|speak|spoke) (with )?.{0,40}\b(event|conference|career fair|meetup|booth)\b/i.test(l)) { const no = noRow(); if (no) return no; }
  // "This remote role requires being located in the US… share the location you would be working from" (Clasp, RevenueCat).
  if (/location (you|that you)?\s*(would|will|plan to|intend to|'ll)? ?(be )?work(ing)? from|where (will|would|do) you (plan to )?(be )?work(ing)? from|what location do you plan to work from|(what|which) (city|metro|city\/metro|metro area|city or metro)( area)? do you (reside|live)|where do you (currently )?(reside|live)\b|where you are (currently )?(based|located)\b|^(what is |what's )?your (current )?work location\??$/i.test(l) && b?.city) {
    const place = [b.city, b.region, b.country].filter(Boolean).join(", ");
    if (!options.length) return place;
    const hit = options.find((o) => o.toLowerCase().includes(b.city.toLowerCase())) ?? options.find((o) => !!b.region && o.toLowerCase().includes(b.region.toLowerCase()));
    if (hit) return hit;
  }
  // "Are your salary expectations aligned with the posted range?": the candidate's range against the posting's.
  if (options.length && /salary|compensation|pay\b/i.test(l) && /\b(align\w*|within|match\w*|fit|comfortable|okay|ok)\b/i.test(l)) {
    const lo = p.extras?.salaryMin ?? null, hi = p.extras?.salaryMax ?? lo;
    const posted = postedRange(job.description ?? "");
    const fits = lo === null ? null : posted ? lo <= posted[1] && (hi ?? lo) >= posted[0] : true;
    const row = fits === null ? undefined : fits ? yesRow() : noRow();
    if (row) return row;
  }
  // "Do you have more than 4 years working directly as a Product Manager?" (Kraken): the record's years, for the candidate's own trade.
  const yrs = /\b(?:more than|over|at least|minimum of)\s+(\d{1,2})\+?\s+years?|(\d{1,2})\+\s*years?/i.exec(l);
  if (options.length && yrs && /\b(as an? |in )?(product (manager|management|owner)|pm)\b/i.test(l) && !/\b(and|with|in) [a-z]+ (systems|industry|domain|space)\b/i.test(l.replace(/product management/i, ""))) {
    const need = Number(yrs[1] ?? yrs[2]) + (/more than|over/i.test(yrs[0]) ? 0.01 : 0);
    const have = p.extras?.yearsExperience ?? 0;
    if (have) { const row = have >= need ? yesRow() : noRow(); if (row) return row; }
  }
  // "I have never worked at InterSystems" among the rows (InterSystems): true when the work history does not name them.
  const never = options.find((o) => /^i have never (worked|been employed) (at|for|by) /i.test(o.trim()));
  if (never) {
    const who = never.trim().replace(/^i have never (worked|been employed) (at|for|by) /i, "").replace(/[.\s]+$/, "");
    const k = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (k(who).length >= 2 && !(p.experience ?? []).some((e) => { const c = k(e.company || ""); return !!c && (c.includes(k(who)) || k(who).includes(c)); })) return never;
  }
  // "Job Location": able to work there / able to relocate / unable (InterSystems). Remote, or the candidate's own city: the first;
  // elsewhere (Boston, for a candidate in Atlanta) relocating, unless the record says they would not.
  if (options.length && options.some((o) => /able to relocate/i.test(o)) && options.some((o) => /able to work at/i.test(o))) {
    const here = /\bremote\b/i.test(job.description ?? "") || (!!b?.city && (job.description ?? "").includes(b.city));
    const row = here ? options.find((o) => /^able to work at/i.test(o.trim())) : p.extras?.willingToRelocate !== "no" ? options.find((o) => /^able to relocate/i.test(o.trim())) : undefined;
    if (row) return row;
  }
  // "What is your salary requirement…? (Number only please)": the low end of the candidate's range.
  if (!options.length && /\b(salary|compensation|pay)\b/i.test(l) && /\b(requirement|expectation|desired|expected|looking for|target)\w*/i.test(l) && p.extras?.salaryMin) {
    // One figure unless a range is asked for: Workday's pay boxes take a number only, and a range read as one number was
    // "too large" (Nabancard, Belron, 8 Nov 2026).
    return /\brange\b/i.test(l) && !/number only|numbers only|numeric|digits only|single (number|figure|amount)/i.test(l) ? `${p.extras.salaryMin}-${p.extras.salaryMax ?? p.extras.salaryMin}` : String(p.extras.salaryMin);
  }
  // Social profiles the record does not hold, required anyway (Mirantis: "Facebook", "X (fka Twitter)").
  // Only where required: Workday checks these are links, and refused "N/A" in optional ones (Q2, 8 Nov 2026).
  // Facebook and X: the network's own address, which passes a link check (owner, 9 Nov 2026; the extension does the same).
  const social = /^\s*(facebook|instagram|tiktok|x( \(fka twitter\))?|twitter|threads|mastodon|bluesky)( (profile|url|handle|link))?\s*:?\s*$/i.exec(l);
  if (f.required && !options.length && social) return /^facebook$/i.test(social[1]) ? "facebook.com" : /^(x|twitter)\b/i.test(social[1]) ? "x.com" : "N/A";
  // "How did you hear about us?" with nothing saved that fits (McKesson, 8 Nov 2026): Kestrel found the posting on the
  // employer's own careers site, so that option; else a job board. The prompt asks a model for the same.
  if (options.length && /how did you (hear|learn|find out)|where did you (hear|find|learn|see)|(application|referral|candidate) source|source of (your )?(application|referral)/i.test(l)) {
    const site = options.find((o) => /career(s)? (site|page|website|portal)|company (web)?site|(our|corporate|employer'?s?) (web)?site|\bwebsite\b/i.test(o) && !/agency|recruiter|referr/i.test(o));
    const board = options.find((o) => /job (board|site|posting)s?|online job|internet( job)?|\blinkedin\b|\bindeed\b/i.test(o));
    if (site || board) return (site ?? board)!;
  }
    // "Which of the following work arrangement options would you prefer?" (Aderant, 8 Nov 2026): the profile's work mode.
  // "What type of role are you seeking?" with Remote / On Site / Hybrid as its rows (Baldwin, 8 Nov 2026).
  const modeRows = options.filter((o) => MODE.remote.test(o) || MODE.hybrid.test(o) || MODE.onsite.test(o) || /^on ?site$/i.test(o.trim())).length;
  if (options.length && (/work(ing)? (arrangement|model|setting|style|location preference|environment)|prefer (to work )?(remote|hybrid|on-?site|in[- ]office)|(remote|hybrid|on-?site)[^?]{0,40}(prefer|preference)/i.test(l) || (modeRows >= 2 && /\b(type of (role|position|job|work)|seeking|looking for|prefer\w*)\b/i.test(l)))) {
    const mode = p.preferences?.workMode || "any";
    const hit = options.find((o) => MODE[mode]?.test(o));
    if (hit) return hit;
    // Open to any of them (owner, 24 Oct 2026): the one the posting itself offers, when it names just one.
    if (mode === "any") {
      const d = `${job.title ?? ""} ${job.description ?? ""}`;
      const posted = /\bhybrid\b/i.test(d) ? "hybrid" : /\bremote\b/i.test(d) ? "remote" : MODE.onsite.test(d) ? "onsite" : null;
      const row = posted ? options.find((o) => MODE[posted].test(o) || (posted === "onsite" && /^on ?site$/i.test(o.trim()))) : undefined;
      if (row) return row;
    }
  }
  // "If you were previously employed at BRG, please provide your work email…" with Yes / No (BRG, 8 Nov 2026):
  // the work history says whether they were. Only a "no" is read off it; a "yes" needs details the record may not hold.
  // "Have you worked for any Axos company, including…" (Axos, 8 Nov 2026) names its employer the same way.
  const named = /\b(?:(?:previously|formerly|ever(?: been)?|currently or previously) (?:employed|worked|been employed)|(?:[Hh]ave|[Dd]id) you (?:ever |previously )?(?:worked|been employed)) (?:at|by|for|with) (?:any |an? |the )?([A-Z0-9][\w&.'’ -]{0,40}?)(?:\s+(?:company|companies|entity|entities|affiliate|subsidiary))?(?=[,?.;:(]|\s+(?:please|if|or|and|as|in|including)\b|$)/.exec(l)?.[1]?.trim()
    // "Are you a current contractor for Lucid, or any of its entities?" (Lucid, 8 Nov 2026): the work history names no such role.
    // "Are you, or have you ever been, a contractor for the Federal Reserve System…?" (RB, 8 Nov 2026).
    ?? /\b(?:[Aa]re you|[Hh]ave you been)(?:,? or have you (?:ever )?been,?)? (?:a |an )?(?:current |former )?(?:contractor|consultant|employee|intern|vendor) (?:for|of|at|with) (?:the )?([A-Z0-9][\w&.'’ -]{0,40}?)(?=[,?.;:(]|\s+(?:or|and|including)\b|$)/.exec(l)?.[1]?.trim()
    // "…, are you an existing HP employee?" (HP, 8 Nov 2026): the employer's name before the word.
    ?? /\b[Aa]re you (?:an? )?(?:existing|current) ([A-Z][\w&.'’-]{0,30}(?: [A-Z][\w&.'’-]{0,30}){0,3}) (?:employee|contractor|worker|team member|associate)\b/.exec(l)?.[1]?.trim()
    // "Are you currently engaged as a temp or contractor in any capacity at Cambium Learning Group, Inc.?" (8 Nov 2026).
    // "Are you currently an active UMB employee?", "Are you currently a Ryder employee?" (UMB, Ryder, 9 Nov 2026). Only when the
    // name is this employer's: "an H-1B employee", "a Federal employee", "a W2 employee" are not employers.
    ?? thisEmployer(/\b[Aa]re you (?:currently|presently) (?:an? )?(?:(?:existing|current|active) )*([A-Z][\w&.'’-]{0,30}(?: [A-Z][\w&.'’-]{0,30}){0,3}) (?:employee|contractor|worker|team member|associate)\b/.exec(l)?.[1]?.trim(), job)
    ?? /\b(?:[Aa]re you|[Hh]ave you (?:ever )?been) (?:currently |previously |ever )?engaged as (?:a |an )?(?:temp|temporary|contractor|consultant|contingent worker|freelancer)(?: or (?:a |an )?(?:temp|temporary|contractor|consultant|contingent worker|freelancer))?(?: in any capacity)? (?:at|for|with|by) (?:the )?([A-Z0-9][\w&.'’ -]{0,40}?)(?=[,?.;:(]|\s+(?:or|and|including)\b|$)/.exec(l)?.[1]?.trim()
    // "Have you ever performed services for Northrop Grumman as a contractor/contingent worker…?" (NGC, 8 Nov 2026).
    ?? /\b[Hh]ave you (?:ever )?(?:performed|provided) (?:services|work) (?:for|to) (?:the )?([A-Z0-9][\w&.'’ -]{0,40}?)(?=[,?.;:(/]|\s+(?:as|or|and|including)\b|$)/.exec(l)?.[1]?.trim()
    // "If you were a previous employee or contractor of the Federal Reserve System…, do…" (RB, 8 Nov 2026).
    ?? /\b[Ii]f you (?:were|are|have been) (?:a |an )?(?:previous |former |current )?(?:employee|contractor|consultant|intern)(?: or (?:an? )?(?:employee|contractor|consultant|intern))? (?:of|at|for|with) (?:the )?([A-Z0-9][\w&.'’ -]{0,40}?)(?=[,?.;:(]|\s+(?:or|and|including)\b|$)/.exec(l)?.[1]?.trim()
  // "Have you previously been issued a Boeing Employee Number (BEMSID)?" (Boeing, 8 Nov 2026): only an employee was.
    ?? /\b(?:issued|assigned|given|had) (?:an? |the )?([A-Z][\w&.'’-]{1,30}) (?:[Ee]mployee|[Ww]orker|[Ss]taff|[Bb]adge) (?:[Nn]umber|I[Dd]|id|[Ii]dentification)\b/.exec(l)?.[1]
    ?? (/\b(?:previously|formerly|ever) (?:employed|worked) (?:here|with us|for us|for this company)\b/i.test(l) ? job.company : undefined);
  if (named) {
    const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const n = key(named);
    const worked = n.length >= 2 && (p.experience ?? []).some((e) => { const c = key(e.company || ""); return !!c && (c.includes(n) || n.includes(c)); });
    if (!worked) {
      // A follow-up for former staff ("If you were a previous employee…, do…?") offers N/A for everyone else (RB, 8 Nov 2026).
      const na = /^\s*if\b/i.test(l) ? options.find((o) => /^(n\/?a|not applicable)\b/i.test(o.trim())) : undefined;
      if (na) return na;
      const no = options.find((o) => /^no\b/i.test(o.trim()));
      if (no) return no;
      if (!options.length && /^\s*if\b/i.test(l)) return "N/A";
    }
  }
  return null;
}

/**
 * Questions only the candidate can answer, and why: said plainly when they are left, so the run stops with a reason the
 * candidate can act on rather than "answer this one yourself" (8 Nov 2026). Null for anything else.
 */
function ownersOwn(f: AgentField, p: Profile, job: { company?: string }): string | null {
  const l = f.label;
  const options = (f.options ?? []).filter((o) => o.trim());
  // CSI: "If you worked in the last 6 months for an organization who is a customer of CSI, you may need to obtain a waiver…"
  if (/\b(worked|employed|work)\b.{0,80}\b(customer|client|partner)s? of\b|\b(organi[sz]ation|company|employer|business|bank|institution|firm)s? (who|that|which) (is|are|was|were) (an? )?(current )?(customer|client|partner)s?\b/i.test(l)) return `Whether one of your employers is a customer or client of ${job.company || "this employer"} is not in your record: answer it yourself.`;
  // Hitachi: "Are you able to perform the essential functions of the job … with or without reasonable accommodation?"
  if (/essential functions|reasonable accommodation/i.test(l)) return "Whether you can perform the job's essential functions, with or without accommodation, is yours to answer: Kestrel does not answer disability-related questions.";
  // H&R Block: "Language 1", "Level of Proficiency 1".
  if (/^\s*(language|languages spoken|level of proficiency|proficiency( level)?|fluency)\b/i.test(l)) {
    const langs = (p.extras?.languages ?? []).map((x) => x.trim()).filter(Boolean);
    return langs.length ? `Your record lists your languages (${langs.join(", ")}) but not how well you speak each: choose the level yourself.` : "Your record lists no languages or proficiency levels: choose them yourself, and add them to your profile.";
  }
  // Westlake: a how-heard list with no row for LinkedIn, a job board or the careers site.
  if (options.length && /how did you (hear|learn|find out)|where did you (hear|find|learn|see)|(application|referral|candidate) source|source of (your )?(application|referral)/i.test(l)) return `None of these sources is where you found the posting (${p.extras?.howHeard || "a job board"}), a job board or the employer's site: choose the closest yourself.`;
  if (/\bcover letter\b/i.test(l)) return "A cover letter for this employer is yours to write or attach.";
  // The rest of the Workday runs that stopped on 8 Nov 2026: facts about the candidate that no record field holds.
  const who = job.company || "this employer";
  // Caris: "Have you ever been issued an offer by Caris Life Sciences?"
  if (/\b(issued|given|extended|made|received|offered)\b.{0,25}\boffer\b.{0,10}\b(by|from)\b|\b(previous|prior|past) (job |employment )?offer\b/i.test(l)) return `Whether ${who} has made you an offer before is not in your record: answer it yourself.`;
  // Caris: "Please disclose any current work engagements, … that you currently have and intend to maintain while working for…"
  if (/\b(current|other|outside)\b.{0,20}\b(engagements?|jobs?|commitments?|business activit\w+|employment)\b.{0,160}\b(maintain|continue|keep)\b/i.test(l)) return "Which of your current work commitments you would keep while working there is yours to say.";
  // Caris: "Please disclose current ownership in a company in the same industry as Caris."
  if (/\bownership (interest |stake )?in\b|\bown (any )?(shares|stock|equity|interest) in\b/i.test(l)) return "Any ownership you hold in a company in the same industry is not in your record: answer it yourself.";
  // Frost Bank: "Have you ever been refused a bond by a previous employer?"
  if (/\brefused a bond\b|\bbond(ed|ing)?\b.{0,40}\b(refused|denied|declined|revoked)\b/i.test(l)) return "Whether you have ever been refused a bond is not in your record: answer it yourself.";
  // Frost Bank: "What is your most recent salary? (Base, Commission, and/or other wages)"
  if (/\b(most recent|current|previous|last|prior|past|present) (base |annual )?(salary|pay|compensation|wages?)\b|\bsalary history\b/i.test(l)) return "Your current or past pay is not in your record (it holds the pay you are after): answer it yourself.";
  // Baldwin: "Do you speak any other languages besides English?"; J&J: "Indicate your proficiency of the English language:"
  if (/\b(speak|read|write)\b.{0,30}\blanguages?\b|\bproficiency (of|in|with) (the )?[a-z]+ language\b|\b(english|spanish|french|german|mandarin|chinese|hindi|japanese|portuguese|arabic|korean|italian|language) (language )?proficiency\b/i.test(l)) {
    const langs = (p.extras?.languages ?? []).map((x) => x.trim()).filter(Boolean);
    return langs.length ? `Your record lists your languages (${langs.join(", ")}) but not how well you speak each: choose the level yourself.` : "Your record lists no languages or proficiency levels: choose them yourself, and add them to your profile.";
  }
  // Abbott and J&J: Open Payments reporting asks whether the candidate is a licensed health care professional.
  if (/\bhealth ?care professionals?\b|\bhcps?\b|\bopen payments\b|centers for medicare/i.test(l)) return "Whether you are a licensed health care professional (for Open Payments reporting) is not in your record: answer it yourself.";
  // NGC: "Have you been suspended or debarred…", "…found liable for a violation of the civil False Claims Act?"
  if (/\b(suspended|debarred|debarment)\b.{0,80}\b(government\w*|federal|state|contract\w*|business)\b|\bfalse claims act\b/i.test(l)) return "Debarment and False Claims Act history is yours to state: Kestrel does not answer legal history.";
  // Chamberlain: "Do you meet the minimum education and years of experience required for the position?" (when the record
  // could not be read against the posting's minimums, above).
  if (/\bmeet (all )?(of )?the (minimum|basic|required)\b|\bminimum (education|qualifications|requirements)\b/i.test(l)) return "Whether you meet this posting's minimum education and years is yours to confirm: its minimums were not there to check against your record.";
  // Years with one thing ("…in Information Technology?", Envista; "…with dashboards, reports, and KPIs?", Boeing), asked as a list.
  const subject = /\bhow many years\b|\byears of\b/i.test(l) ? yearsSubject(l) : "";
  if (subject) return `Your profile does not say how many years you have with ${subject}: answer it yourself, and Kestrel will remember it.`;
  // Commerce Bank: "Please list the companies where you have worked in the last 10 years and your Reason for Leaving each one."
  if (/\breasons? for leaving\b/i.test(l)) return "Your record lists your employers but not why you left each: write the reasons yourself.";
  return null;
}

/** A question that asks the candidate to accept something: a notice, a policy, monitoring, a check, terms. */
const CONSENTISH = /\b(consent|acknowledg\w*|i agree|agree to|privacy (statement|notice|policy)|disclosure|terms|are you (okay|ok|comfortable) with (this|that|the)|dogfood\w*|get started today)\b/i;
const EU = /\b(eu|european union|eea|uk|united kingdom|germany|france|spain|italy|netherlands|ireland|poland|portugal|belgium|sweden|denmark|finland|austria|greece|czech|romania|hungary)\b/i;

/** The affirmative rows of a consent question; for "I am located / I am not" (in the EU, for GDPR), the true one. */
function consentRows(f: AgentField, p: Profile): string[] {
  const options = f.options ?? [];
  if (options.some((o) => /^i am located\b/i.test(o.trim())) && options.some((o) => /^i am not\b/i.test(o.trim()))) {
    const inEu = EU.test(`${p.basics?.country ?? ""} ${p.basics?.region ?? ""}`);
    return options.filter((o) => (inEu ? /^i am located\b/i : /^i am not\b/i).test(o.trim()));
  }
  const yes = options.filter((o) => /^(yes|i (agree|acknowledge|consent|accept|understand|have read|confirm)|by (clicking|checking|submitting|selecting)|agree|accept|acknowledged?|consent)\b/i.test(o.trim()) && !/^(no|i (do not|don'?t)|not)\b/i.test(o.trim()));
  if (f.kind === "checkbox_group" || f.kind === "multiselect") return yes.filter((o) => /consent|agree|acknowledg|accept/i.test(o));
  return yes.slice(0, 1);
}

function answer(f: AgentField, ctx: { profile: Profile; job: ReturnType<typeof jobOf>; always: boolean; consentOk: boolean; messages: ChatMessage[]; filled: Array<{ label: string; value: string }> }, id: () => string): ToolCall {
  const leave = (reason: string): ToolCall => ({ id: id(), name: "leave_for_candidate", args: { uid: f.uid, reason } });
  // The candidate consents to whatever a form asks them to accept (owner, 8 Nov 2026: "i consent to everything").
  if (!f.consent && ctx.consentOk && CONSENTISH.test(`${f.label} ${(f.options ?? []).join(" ")}`)) {
    const yes = consentRows(f, ctx.profile);
    if (yes.length) return { id: id(), name: "fill", args: { uid: f.uid, value: f.kind === "checkbox_group" || f.kind === "multiselect" ? yes.join(" | ") : yes[0] } };
  }
  if (f.consent) {
    if (f.kind === "checkbox") return { id: id(), name: "check", args: { uid: f.uid, checked: true } };
    // The same rows as above, so "I am located / I am not" (GDPR notice) gets the true one (RevenueCat, 8 Nov 2026).
    const yes = consentRows(f, ctx.profile)[0];
    return yes ? { id: id(), name: "fill", args: { uid: f.uid, value: yes } } : leave("None of the options is a plain acknowledgement.");
  }
  // A type-ahead lists blank rows until something is typed (Mirantis "City"): that is no options at all.
  const options = (f.options ?? []).filter((o) => o.trim());

  const saved = savedFor(ctx.messages, f.uid);
  if (saved && !(saved.otherEmployer && saved.answer.toLowerCase().includes(saved.otherEmployer.toLowerCase()))) {
    if (!options.length) return { id: id(), name: "fill", args: { uid: f.uid, value: saved.answer } };
    const hit = optionFor(options, saved.answer);
    if (hit) return { id: id(), name: "fill", args: { uid: f.uid, value: hit } };
    // "Select all that apply" is saved as its rows joined with " | " (Wonderschool, 8 Nov 2026).
    if (f.kind === "checkbox_group" || f.kind === "multiselect") {
      const rows = saved.answer.split(" | ").map((a) => optionFor(options, a));
      if (rows.length && rows.every(Boolean)) return { id: id(), name: "fill", args: { uid: f.uid, value: rows.join(" | ") } };
    }
  }

  const fromRecord = recordAnswer(f, ctx.profile, ctx.job, ctx.filled);
  if (fromRecord) return { id: id(), name: "fill", args: { uid: f.uid, value: fromRecord } };

  const [d] = mockDraft([{ id: f.uid, label: f.label, kind: options.length ? "choice" : "text", options: options.length ? options : undefined, maxLength: f.maxLength ?? undefined }], { profile: ctx.profile, job: ctx.job });
  if (d?.grounded && d.answer) {
    if (!options.length) return { id: id(), name: "fill", args: { uid: f.uid, value: d.answer } };
    const hit = optionFor(options, d.answer);
    if (hit) return { id: id(), name: "fill", args: { uid: f.uid, value: hit } };
  }

  // The candidate's own rule: nothing left to them. Preferences are theirs to state, as they would (Sysco, 8 Nov 2026):
  // a full-time role (every job on the record is one), and any time to be contacted.
  if (ctx.always && options.length) {
    const pick = (re: RegExp) => options.find((o) => re.test(o.trim()));
    if (/type of (employment|position|job|work)|employment type|(full|part)[- ]time or/i.test(f.label)) { const ft = pick(/^full[- ]?time\b/i); if (ft) return { id: id(), name: "fill", args: { uid: f.uid, value: ft } }; }
    // "How comfortable are you working on highly technical product areas?" A scale: the level below the top, as the prompt asks.
    if (/^how (comfortable|confident|familiar|experienced|proficient)\b/i.test(f.label.trim()) && options.length >= 3) {
      const scale = options.filter((o) => !/not applicable|^n\/?a$|prefer not/i.test(o));
      if (scale.length >= 3) return { id: id(), name: "fill", args: { uid: f.uid, value: scale[1] } };
    }
    // "What percentage are you willing to travel?" as a list of percentages (CDK, Caris, 8 Nov 2026): what the posting
    // asks for when it says, else up to a quarter of the time, a plain answer for a product role. A saved answer comes first.
    if (/\btravel\b/i.test(f.label) && /percent|%/i.test(`${f.label} ${options.join(" ")}`) && options.every((o) => /\d\s*%|^(none|no travel|not applicable|n\/a)$/i.test(o.trim()))) {
      const posted = /(\d{1,3})\s*%[^.]{0,40}\btravel|\btravel\w*[^.]{0,60}?(\d{1,3})\s*%/i.exec(ctx.job.description ?? "");
      const want = posted ? Number(posted[1] ?? posted[2]) : 25;
      const row = options.find((o) => {
        const n = [...o.matchAll(/(\d{1,3})\s*%/g)].map((m) => Number(m[1]));
        if (!n.length) return false;
        if (n.length >= 2) return want >= n[0] && want <= n[1];
        return /\bup to|less than|under|</i.test(o) ? want <= n[0] : /\+|or more|above|over/i.test(o) ? want >= n[0] : want === n[0];
      });
      if (row) return { id: id(), name: "fill", args: { uid: f.uid, value: row } };
    }
    if (/best (time|times|day|days) (to|for) (contact|reach|call)|when (can|may|should) we (contact|reach|call)/i.test(f.label)) { const any = pick(/^any ?time\b|^any\b|no preference/i); if (any) return { id: id(), name: "fill", args: { uid: f.uid, value: any } }; }
  }
  // The candidate's own rule: nothing left to them. A plain "are you willing…" is answered yes, as the prompt says.
  // Judged on the sentence that asks it: Kira's "Are you comfortable coming into the office 4 days per week? The days are…, which…".
  const asking = f.label.split(/(?<=[?.!])\s+/).find((x) => WILLING.test(x)) ?? "";
  if (ctx.always && options.length && asking && !FACTUAL.test(asking)) {
    const yes = options.find((o) => /^yes\b/i.test(o.trim()));
    if (yes) return { id: id(), name: "fill", args: { uid: f.uid, value: yes } };
  }
  return leave(ownersOwn(f, ctx.profile, ctx.job) ?? (d?.note || "The record does not settle this one."));
}

export function mockModel(opts: { model?: string } = {}): ChatProvider {
  let n = 0;
  const id = () => `mock_${Date.now().toString(36)}_${++n}`;
  return {
    name: "mock",
    model: opts.model || "claude-haiku-5-5",
    async complete(system: string, messages: ChatMessage[], _tools: ToolSpec[]) {
      const input = tokens(system) + messages.reduce((t, m) => t + tokens(m.content), 0);
      const done = (calls: ToolCall[], text = "") => ({ text, calls, raw: undefined, usage: { input, output: tokens(JSON.stringify(calls)) + tokens(text) }, stop: calls.length ? "tool_use" : "end_turn" });

      const consentOk = /Acknowledgements \(consent fields\) may be ticked: yes/.test(messages.filter((m) => m.role === "user").at(-1)?.content ?? "");
      // Fields it never touches are passed over, not "left": the filler's own note on them stays as it is.
      const mine = (f: AgentField) => f.kind !== "file" && (ackLike(f) ? consentOk && !f.sensitive : !sensitive(f) && f.kind !== "checkbox");
      const fields = openFields(messages).filter((f) => OPEN.has(f.status) && mine(f));
      const acted = handled(messages);
      const todo = fields.filter((f) => !acted.has(f.uid));
      const hasProfile = messages.some((m) => m.role === "assistant" && m.calls.some((c) => c.name === "get_profile"));
      const seen = looked(messages);

      // First the lookups a model would make: the profile once, then a saved answer for each new question.
      const lookups: ToolCall[] = [];
      if (!hasProfile) lookups.push({ id: id(), name: "get_profile", args: {} });
      for (const f of todo) {
        if (seen.has(f.uid) || ackLike(f)) continue;
        lookups.push({ id: id(), name: "find_saved_answer", args: { question: f.label.slice(0, 300), __uid: f.uid } });
      }
      if (lookups.length) return done(lookups);

      if (!todo.length) {
        const filled = messages.filter((m) => m.role === "tool" && /^Done/.test(m.content) && /^(fill|check)$/.test(m.name)).length;
        return done([{ id: id(), name: "finish", args: { summary: `Stand-in model (no API credits): answered ${filled} field${filled === 1 ? "" : "s"} from the record.` } }]);
      }
      const profile = profileFrom(messages) ?? emptyProfile();
      const ctx = { profile, job: jobOf(messages), always: /nothing be left to them/.test(system), consentOk, messages, filled: filledFields(messages) };
      return done(todo.map((f) => answer(f, ctx, id)));
    },
  };
}
