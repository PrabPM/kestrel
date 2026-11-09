import { AI_ATTESTATION } from "./taxonomy";

/**
 * Questions only the candidate answers, whatever answers them otherwise (a model, a saved answer, the filler's memory).
 * The agent's stand-in leaves these with the same words (apps/web agent/mock.ts ownersOwn); this is the rule the server
 * holds any model to, and the extension too (owner, 9 Nov 2026: "stay with the owner").
 *
 * always   never answered by Kestrel, not even from a saved answer: proficiency, health-care professional status,
 *          debarment and the False Claims Act, cover letters, AI-use promises, codes and passwords.
 * !always  the record does not settle it: only the candidate's own saved answer may (source "user").
 */
export interface OwnerOnly { reason: string; always: boolean }

const LANGUAGE = /\blanguages?\b|\b(english|hindi|spanish|french|german|mandarin|chinese|cantonese|japanese|portuguese|arabic|korean|italian|russian|punjabi|urdu|bengali|tamil|telugu|marathi|gujarati|vietnamese|tagalog|dutch|polish|turkish|hebrew)\b/i;

/**
 * How well, not which: a self-rating word beside a spoken language ("Rate your English language skills", "English level").
 * "Which languages do you speak fluently?" asks which, and the record answers it.
 */
const HOW_WELL = /\b(proficien\w*|rate|rating|level|skills?|spoken|written|native|cefr|competenc\w*|abilit\w*|command of)\b|how (well|good|fluent)/i;
/** Rows that are language levels: Basic / Intermediate / Native, or the CEFR's A1–C2. */
const LEVEL_ROW = /^\s*(\d\s*[-–:.]\s*)?(basic|beginner|elementary|limited|conversational|intermediate|upper[- ]intermediate|advanced|proficient|fluent|full professional|professional working|native|bilingual|mother tongue|[abc][12])\b/i;
const NOT_SPOKEN = /\b(programming|coding|scripting|query|computer|markup|sign language)\b/i;

export function ownerOnly(label: string, ctx: { company?: string; languages?: string[]; options?: string[] } = {}): OwnerOnly | null {
  const l = label.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
  if (!l) return null;
  const always = (reason: string): OwnerOnly => ({ reason, always: true });
  const record = (reason: string): OwnerOnly => ({ reason, always: false });
  const langs = (ctx.languages ?? []).map((x) => x.trim()).filter(Boolean);
  const who = ctx.company || "this employer";

  // ---- never Kestrel's -------------------------------------------------------------------------------------
  // J&J: "Indicate your proficiency of the English language:"; H&R Block: "Level of Proficiency 1". How well is not in the
  // record (owner, 8 Nov 2026: "only know english, hindi"). "Language 1" and "Do you speak any other languages…" are not this.
  // Also "Rate your English language skills", "What is your level of English?", "Spoken English", "How would you rate your
  // Hindi?", and a language's name over rows that are levels (owner, 9 Nov 2026: English and Hindi stay with the owner).
  const levelRows = (ctx.options ?? []).filter((o) => LEVEL_ROW.test(o)).length >= 2;
  const spoken = LANGUAGE.test(l) && !NOT_SPOKEN.test(l);
  if ((/\bproficien|\bfluency\b|how (well|fluent)/i.test(l) && LANGUAGE.test(l)) || /^(level of proficiency|proficiency( level)?|fluency)\b/i.test(l)
    || (spoken && (HOW_WELL.test(l) || levelRows))) {
    return always(langs.length ? `Your record lists your languages (${langs.join(", ")}) but not how well you speak each: choose the level yourself.` : "Your record lists no languages or proficiency levels: choose them yourself, and add them to your profile.");
  }
  // Abbott and J&J: Open Payments reporting asks whether the candidate is a licensed health care professional.
  if (/\bhealth ?care professionals?\b|\bhcps?\b|\bopen payments\b|centers for medicare/i.test(l)) return always("Whether you are a licensed health care professional (for Open Payments reporting) is not in your record: answer it yourself.");
  // NGC: "Have you been suspended or debarred…", "…found liable for a violation of the civil False Claims Act?"
  if (/\b(suspended|debarred|debarment)\b.{0,80}\b(government\w*|federal|state|contract\w*|business)\b|\bfalse claims act\b/i.test(l)) return always("Debarment and False Claims Act history is yours to state: Kestrel does not answer legal history.");
  if (/\bcover ?letter\b/i.test(l)) return always("A cover letter for this employer is yours to write or attach.");
  // Makai Labs (Ashby, UAT 30 Oct 2026): a promise about AI use is the candidate's own.
  if (AI_ATTESTATION.test(l.toLowerCase())) return always("An AI-use attestation is the candidate's own promise: leave it.");
  // A site's check against automated applications (Greenhouse's security code): Kestrel shows it, the candidate enters it.
  if (/\b(security|verification|one[- ]time|confirmation|access) (code|pin)\b|\botp\b|\bcaptcha\b|\bpass(word|code)\b/i.test(l)) return always("Codes, passwords and bot checks are entered by the candidate, never by Kestrel.");

  // ---- the record does not settle these (a saved answer of the candidate's own may) ----------------------------
  // CSI: "If you worked in the last 6 months for an organization who is a customer of CSI, you may need to obtain a waiver…"
  if (/\b(worked|employed|work)\b.{0,80}\b(customer|client|partner)s? of\b|\b(organi[sz]ation|company|employer|business|bank|institution|firm)s? (who|that|which) (is|are|was|were) (an? )?(current )?(customer|client|partner)s?\b/i.test(l)) return record(`Whether one of your employers is a customer or client of ${who} is not in your record: answer it yourself.`);
  // Hitachi: "Are you able to perform the essential functions of the job … with or without reasonable accommodation?"
  if (/essential functions|reasonable accommodation/i.test(l)) return record("Whether you can perform the job's essential functions, with or without accommodation, is yours to answer: Kestrel does not answer disability-related questions.");
  // Caris: "Have you ever been issued an offer by Caris Life Sciences?"
  if (/\b(issued|given|extended|made|received|offered)\b.{0,25}\boffer\b.{0,10}\b(by|from)\b|\b(previous|prior|past) (job |employment )?offer\b/i.test(l)) return record(`Whether ${who} has made you an offer before is not in your record: answer it yourself.`);
  // Caris: "Please disclose any current work engagements … that you currently have and intend to maintain…"
  if (/\b(current|other|outside)\b.{0,20}\b(engagements?|jobs?|commitments?|business activit\w+|employment)\b.{0,160}\b(maintain|continue|keep)\b/i.test(l)) return record("Which of your current work commitments you would keep while working there is yours to say.");
  // Caris: "Please disclose current ownership in a company in the same industry as Caris."
  if (/\bownership (interest |stake )?in\b|\bown (any )?(shares|stock|equity|interest) in\b/i.test(l)) return record("Any ownership you hold in a company in the same industry is not in your record: answer it yourself.");
  // Frost Bank: "Have you ever been refused a bond by a previous employer?"
  if (/\brefused a bond\b|\bbond(ed|ing)?\b.{0,40}\b(refused|denied|declined|revoked)\b/i.test(l)) return record("Whether you have ever been refused a bond is not in your record: answer it yourself.");
  // Frost Bank: "What is your most recent salary? (Base, Commission, and/or other wages)"
  if (/\b(most recent|current|previous|last|prior|past|present) (base |annual )?(salary|pay|compensation|wages?)\b|\bsalary history\b/i.test(l)) return record("Your current or past pay is not in your record (it holds the pay you are after): answer it yourself.");
  // Commerce Bank: "…your Reason for Leaving each one."; "Why are you leaving WebMD?"
  if (/\breasons? for leaving\b|\bwhy (are|did|were) you (leav|left|looking to leave)|\bwhy do you want to leave\b/i.test(l)) return record("Your record lists your employers but not why you left each: write the reasons yourself.");
  if (/\b(church|worship|religious (services?|attendance|community|affiliation)|congregation|parish)\b/i.test(l)) return record("Your faith and where you worship are yours to state, if at all.");
  if (/\b(right|eligib\w*|entitle\w*) to (permanent residen\w*|reside|live|work)\b.{0,60}\b(other|another|any other|additional) countr/i.test(l)) return record("Your residency rights in other countries are not in your record: answer it yourself.");
  if (/\b(had|have) you (ever )?heard (of|about)\b/i.test(l) && !/\bhow\b/i.test(l)) return record(`Whether you knew of ${who} before is yours to say.`);
  // Netic (9 Nov 2026): "What is the most interesting paper or blog post you read this month?"
  if (/\b(paper|blog post|article|book|podcast|newsletter)s?\b.{0,40}\b(read|listen\w*)\b/i.test(l)) return record("What you read or listen to is yours to name.");
  // SuccessFactors: "Make my profile visible to recruiters…"
  if (/\bprofile (be )?visible to\b/i.test(l)) return record("Who may see your profile on this site is your choice.");
  if (/\bwithin \d+\s*(miles?|mi|km|kilomet\w+)\b/i.test(l)) return record("Whether you live within that distance is not something your record measures: answer it yourself.");
  return null;
}
