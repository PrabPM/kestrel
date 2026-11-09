import { classifyField, SENSITIVE_KEYS, type Draft, type DraftQuestion, type Profile } from "@kestrel/shared";
import { termsIn } from "../jobs/lexicon";
import { estimateYears } from "../jobs/match";

/**
 * The stand-in drafter. It recognises the handful of question shapes that make
 * up most employer forms and answers them from profile facts with fixed
 * phrasing. It never invents a fact: when the profile cannot support an answer
 * it says so and the question goes back to the candidate.
 *
 * It exists so the whole product works with no model configured; real drafting
 * is the job of the Claude back-ends in index.ts.
 */

interface Ctx { profile: Profile; job: { title?: string; company?: string; description?: string } }

const sentence = (s: string) => s.trim().replace(/[.;,\s]+$/, "");
const lower1 = (s: string) => (s ? s[0].toLowerCase() + s.slice(1) : s);

function facts({ profile, job }: Ctx) {
  const cur = profile.experience.find((e) => e.current) ?? profile.experience[0];
  const prev = profile.experience.find((e) => e !== cur);
  const years = profile.extras.yearsExperience ?? estimateYears(profile);
  const overlap = job.description ? termsIn(job.description).filter((t) => termsIn([profile.skills.join(", "), ...profile.experience.flatMap((e) => e.bullets)].join("\n")).includes(t)) : [];
  const degrees = profile.education.map((e) => [e.degree, e.field && !e.degree.toLowerCase().includes(e.field.toLowerCase()) ? `in ${e.field}` : "", e.school ? `(${e.school})` : ""].filter(Boolean).join(" ")).filter(Boolean);
  return { cur, prev, years, overlap, degrees, company: job.company || "your company", role: job.title || "this role" };
}

/**
 * What a years-of-experience question is about, when it names something: "…experience with Snowflake" is about
 * Snowflake, "years of product management experience" about product management. Empty when it asks about experience at large.
 */
export function yearsSubject(label: string): string {
  const l = label.toLowerCase();
  // "…have you worked with Kafka?" names Kafka as surely as "…experience with Kafka?" does.
  const after = /(?:experience|worked|been working|used)\s+(?:do you have\s+|have you had\s+)?(?:with|in|using|on|as an?|as|doing|managing|building|leading|working (?:with|in|on|as))\s+([^?.,;(]+)/.exec(l)?.[1];
  const before = /years?\s+of\s+(?:hands[- ]on\s+|direct\s+|proven\s+)?([a-z][^?.,;(]*?)\s+experience/.exec(l)?.[1];
  const general = /^(professional|relevant|work|working|total|overall|full[- ]time|industry|related|prior|post[- ]graduate|paid|combined)$/;
  // "…in roles or projects that closely align with the responsibilities outlined in the job description?" (J&J, 8 Nov 2026)
  // asks for relevant experience at large, as "relevant years of experience" does: no one subject.
  if (after && /^(roles?|positions?|projects?|jobs?|work)( or (roles?|positions?|projects?|jobs?|work))? (that |which )?(closely |directly )?(align|match|relate|are (relevant|similar|related))\w*\b.{0,80}\b(job|role|position|posting|responsibilit\w*|description)\b/.test(after.trim())) return "";
  // "…relevant experience do you have in the related field?" (BDX, 8 Nov 2026) names no field: it asks for the candidate's own.
  const vague = /^(?:the|this|a|an|your|our)?\s*(?:related|relevant|same|similar)\s+(?:field|area|industry|domain|discipline|space)s?$/;
  const named = after && !vague.test(after.trim()) ? after : undefined;
  return (named ?? (before && !general.test(before.trim()) ? before : "") ?? "").trim();
}

/** Is that subject the candidate's own line of work, going by the titles they have held? Only then do total years answer it. */
export function ownField(subject: string, { profile }: { profile: Profile }): boolean {
  const filler = new Set("a an the this that similar related role roles field position capacity environment setting or and of in".split(" "));
  const titles = [profile.basics.headline, ...profile.experience.map((e) => e.title)].join(" ").toLowerCase().split(/[^a-z0-9+#]+/).filter(Boolean);
  // "management" and "manager", "analytics" and "analyst": the same trade.
  const held = (w: string) => titles.some((t) => t === w || (w.length >= 5 && t.length >= 5 && t.slice(0, 5) === w.slice(0, 5)));
  // "product or program management" asks for either: "product management" will do. The last word is shared by both.
  const options = subject.split(/\s+or\s+|\s*\/\s*/).map((o) => o.split(/[^a-z0-9+#]+/).filter((w) => w && !filler.has(w))).filter((o) => o.length);
  const tail = options[options.length - 1]?.slice(1) ?? [];
  return options.some((o, i) => [...o, ...(i < options.length - 1 && o.length === 1 ? tail : [])].every(held));
}

function text(q: DraftQuestion, ctx: Ctx): Draft {
  const f = facts(ctx);
  const l = q.label.toLowerCase();
  const none = (note: string): Draft => ({ id: q.id, answer: "", grounded: false, note });
  const ok = (answer: string): Draft => ({ id: q.id, answer: q.maxLength ? answer.slice(0, q.maxLength) : answer, grounded: true });
  if (!f.cur) return none("Add your work history to your profile so answers can draw on it");

  const proof = f.cur.bullets[0] ? sentence(f.cur.bullets[0]) : "";
  const second = (f.prev?.bullets[0] ?? f.cur.bullets[1]) ? sentence(f.prev?.bullets[0] ?? f.cur.bullets[1]) : "";
  const strengths = f.overlap.slice(0, 3).join(", ").toLowerCase();

  if (/referr|who referred|employee referral/.test(l)) return none("Referral questions are yours to answer");
  // "Please provide a brief overview of your interest and relevant experience as it relates to the role" (Availity, 9 Nov
  // 2026). Not an interest in something else: relocating, contract work, other openings, a tool.
  const interest = /overview of your interest|your interest in (this|the|our) (role|position|job|company|team|opportunity|mission)|your interest in (joining|working (at|for|with))/.test(l)
    && !/relocat|contract|part[- ]time|other (open )?(roles|positions|opportunities|openings)|experience with/.test(l);
  if (/pronounc/.test(l)) return none("Only you know this one");

  if (/why (do you want|are you interested|.*excite|.*appl)|what (interests|excites|attracts|draws) you|why .{0,40}\?$|interest in (this|the) (role|position|company)|motivat/.test(l) || interest) {
    return ok([
      `I am applying for ${f.role} because it is the work I have been doing and want to keep doing: as ${f.cur.title} at ${f.cur.company}, I ${lower1(proof || "own product outcomes end to end")}.`,
      strengths ? `The posting's emphasis on ${strengths} matches where I have spent the last ${f.years || "several"} years.` : "",
      f.degrees.length ? `My ${f.degrees.slice(0, 2).join(" and ")} lets me work with both engineering and the business, which is what this role at ${f.company} asks for.` : "",
    ].filter(Boolean).join(" "));
  }
  if (/proud|accomplishment|achievement|favorite project|impact you|most (significant|challenging)|tell us (about|of) a (time|project)|describe a (time|project|situation|product)/.test(l)) {
    if (!proof) return none("Add accomplishments to your current role so this can be answered from them");
    return ok([
      `At ${f.cur.company} I ${lower1(proof)}.`,
      f.cur.bullets[1] ? `Alongside that, I ${lower1(sentence(f.cur.bullets[1]))}.` : "",
      second && f.prev ? `Earlier, at ${f.prev.company}, I ${lower1(second)}.` : "",
    ].filter(Boolean).join(" "));
  }
  if (/about yourself|your background|summar(y|ize)|introduce yourself|cover ?letter|additional information|anything else/.test(l)) {
    return ok([
      `I am a ${f.cur.title.toLowerCase()} with ${f.years ? `${f.years} years` : "several years"} of experience, currently at ${f.cur.company}.`,
      proof ? `Most recently I ${lower1(proof)}.` : "",
      f.degrees.length ? `I hold ${f.degrees.slice(0, 2).join(" and ")}.` : "",
      `I would welcome the chance to talk about ${f.role}${ctx.job.company ? ` at ${f.company}` : ""}.`,
    ].filter(Boolean).join(" "));
  }
  if (/good at|strength|teach (the|our) team|superpower|best at/.test(l)) {
    const skills = ctx.profile.skills.slice(0, 3);
    if (!skills.length) return none("Add skills to your profile");
    return ok(`My strongest areas are ${skills.join(", ").toLowerCase()}. ${proof ? `The clearest example is from ${f.cur.company}, where I ${lower1(proof)}.` : ""}`.trim());
  }
  if (/work on|features you would|what would you (build|change|improve)|first (30|60|90) days/.test(l)) return none("This one needs your own point of view on their product");
  if (/years? of .*experience|how many years/.test(l)) {
    // Total years answer a question about experience at large, or about the candidate's own trade. They do not
    // answer "years with Snowflake": the profile does not say, and a guess here is a false statement on a form.
    const subject = yearsSubject(l);
    if (subject && !ownField(subject, ctx)) return none(`Your profile does not say how many years you have with ${subject}. Answer it once and Kestrel will remember it`);
    return f.years ? ok(String(f.years)) : none("Add your years of experience to your profile");
  }
  // "What location do you plan to work from?" (RevenueCat, 9 Nov 2026): asked as what / where, naming no offices of its own.
  const workFrom = /^\s*(what|where)\b/.test(l) && /(plan|intend|expect) to work from|where (will|would) you (be )?work(ing)? from/.test(l) && !/\b(office|hub|campus)e?s?\b/.test(l);
  if (/current (location|city)|where are you (located|based)|country are you based/.test(l) || workFrom) {
    const loc = [ctx.profile.basics.city, ctx.profile.basics.region, ctx.profile.basics.country].filter(Boolean).join(", ");
    return loc ? ok(/country/.test(l) ? ctx.profile.basics.country || loc : loc) : none("Add your location to your profile");
  }
  if (/timezone|time zone/.test(l)) return none("Confirm your time zone yourself");
  return none("The built-in drafter does not recognise this question — answer it once and Kestrel will remember it");
}

function choice(q: DraftQuestion, ctx: Ctx): Draft {
  const opts = q.options ?? [];
  const l = q.label.toLowerCase();
  const f = facts(ctx);
  const pick = (re: RegExp): Draft => {
    const hit = opts.find((o) => re.test(o.trim()));
    return hit ? { id: q.id, answer: hit, grounded: true } : { id: q.id, answer: "", grounded: false, note: "None of the options match what your profile says" };
  };
  const none = (note: string): Draft => ({ id: q.id, answer: "", grounded: false, note });

  let m = /(\d{1,2})\+?\s*(?:or more )?years?/.exec(l);
  if (m && /experience/.test(l) && f.years) {
    // "5+ years with Kubernetes" is not settled by five years of work in general.
    const subject = yearsSubject(l);
    if (subject && !ownField(subject, ctx)) return none(`Your profile does not say how long you have worked with ${subject}. Answer this yourself`);
    return pick(f.years >= Number(m[1]) ? /^yes\b/i : /^no\b/i);
  }
  m = /(?:experience|proficien\w+|familiar\w*|worked) (?:with|in|using) ([a-z0-9+#/. -]{2,40})\??$/.exec(l);
  if (m) {
    const skill = m[1].trim();
    const has = ctx.profile.skills.some((s) => s.toLowerCase().includes(skill) || skill.includes(s.toLowerCase()));
    // Saying "no" to a skill the candidate may well have is as wrong as inventing one: only confirm, never deny.
    return has ? pick(/^yes\b/i) : none(`Your profile does not list ${skill} — answer this yourself`);
  }
  if (/located in|based in|reside in|live in/.test(l) && ctx.profile.basics.country) {
    const country = ctx.profile.basics.country.toLowerCase();
    const us = /united states|\bus\b|\busa\b|u\.s\./.test(l);
    if (us) return pick(/united states|usa|^us$/.test(country) ? /^yes\b/i : /^no\b/i);
  }
  return none("Answer this one yourself and Kestrel will remember it");
}

export function mockDraft(questions: DraftQuestion[], ctx: Ctx): Draft[] {
  return questions.map((q) => {
    // Belt and braces: the extension never sends these, and the server never answers them.
    if (SENSITIVE_KEYS.has(classifyField({ label: q.label, choice: q.kind === "choice" }).key)) {
      return { id: q.id, answer: "", grounded: false, note: "Eligibility and legal questions are never drafted" };
    }
    return q.kind === "choice" ? choice(q, ctx) : text(q, ctx);
  });
}
