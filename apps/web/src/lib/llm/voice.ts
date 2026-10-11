/**
 * How a drafted answer has to read, and what is done to a draft before anyone sees it.
 *
 * The first half is instruction: it goes to the model. The second half does not trust the model to have
 * followed it: the tells that are mechanical (a dash where a person would put a comma, "leverage", an
 * opening "Certainly!", a closing thank-you) are taken out by rule, and any figure the answer states is
 * looked for in what the candidate actually wrote. A number that is nowhere in their history is not theirs.
 */

export const VOICE = `How the answers must read:
- Write as the candidate, in the first person, the way a capable person types into a form: plain words, short sentences, one idea in each.
- Start with the answer. No preamble, no restating the question, no closing line, no thanks, no offer to discuss further.
- Be specific: what was built, for whom, the number, the tool. One concrete example beats three adjectives. If the history gives a figure, use it exactly as written.
- Length follows the question. A short question gets one to three sentences. "Tell us about", "describe" or "why" gets three to six. Never pad, never exceed a stated limit.
- Contractions are fine. Sentences of different lengths. No list of three for rhythm.
- Never use: excited, thrilled, passionate, delighted, honored, eager, keen, leverage, utilize, spearhead, synergy, robust, seamless, cutting-edge, innovative, dynamic, fast-paced, results-driven, proven track record, deep dive, delve, landscape, realm, testament, foster, harness, unlock, elevate, empower, pivotal, crucial, "I believe", "I am confident", "Furthermore", "Moreover", "Additionally", "In conclusion", "Overall", "not only".
- No exclamation marks, no rhetorical questions, no dashes used as punctuation, no semicolons, no bullet points, no bold, no emoji, no quotation marks around the answer.
- Where samples of the candidate's own writing are given, match their register (how long the sentences are, how formal), not their content.`;

/** Phrases that mark a text as machine-written, or as written by nobody in particular. */
const TELLS = /\b(excited|thrilled|passionate|delighted|honou?red|eager|leverag\w+|utili[sz]\w+|spearhead\w*|synerg\w+|seamless\w*|cutting[- ]edge|fast[- ]paced|results[- ]driven|proven track record|deep dive|delv\w+|tapestry|testament|foster\w*|harness\w*|pivotal|i am confident|i believe (that )?(my|i)|furthermore|moreover|additionally|in conclusion|as an ai|language model)\b/gi;

/** The tells still in a text, for a caller that wants to know. */
export function tells(text: string): string[] {
  return [...new Set((text.match(TELLS) ?? []).map((t) => t.toLowerCase()))];
}

const SWAPS: Array<[RegExp, string | ((m: string, ...g: string[]) => string)]> = [
  [/\bleverag(e|es|ed|ing)\b/gi, (_m, e) => ({ e: "use", es: "uses", ed: "used", ing: "using" })[e.toLowerCase()] ?? "use"],
  [/\butili[sz](e|es|ed|ing)\b/gi, (_m, e) => ({ e: "use", es: "uses", ed: "used", ing: "using" })[e.toLowerCase()] ?? "use"],
  [/\bin order to\b/gi, "to"],
  [/\bdue to the fact that\b/gi, "because"],
  [/\ba wide (range|variety) of\b/gi, "many"],
  [/\bat this point in time\b/gi, "now"],
  [/\b(furthermore|moreover|additionally),?\s+/gi, ""],
  [/\b(in conclusion|overall|ultimately),\s+/gi, ""],
];
/** Whole sentences that say nothing: an opener addressed to the reader, a sign-off, an announcement of enthusiasm. */
const EMPTY = /^(certainly|sure|absolutely|of course|great question|here('s| is) (my|the|a) (answer|response|draft)|thank you for (considering|your (time|consideration)|the opportunity)|thanks for (considering|your time)|i look forward to|i would (welcome|love) the (chance|opportunity)|i('m| am) happy to (discuss|elaborate|share more|walk)|please (let me know|feel free)|i('m| am) (very |truly |really |genuinely )?(excited|thrilled|eager|passionate|delighted|honou?red)\b)/i;

/** Split where a sentence ends and a space follows: "1.3%" and "$2.4M" stay whole, and so does "e.g. this". */
export const sentences = (text: string) => text.split(/(?<=[.!?]["')\]]?)(?<!\b(?:e\.g|i\.e|vs|etc|approx|sr|jr|dr|mr|mrs|ms|inc|ltd|no|u\.s)\.)\s+/i).map((s) => s.trim()).filter(Boolean);
const upperFirst = (s: string) => s.replace(/^([a-z])/, (c) => c.toUpperCase());

/** Takes the mechanical tells out of a drafted answer. Never adds anything: what comes out is the draft, minus. */
export function humanize(text: string, maxLength?: number | null): string {
  let t = text.trim()
    .replace(/^["“'`]+|["”'`]+$/g, "")
    // Markdown has no place in a form field.
    .replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1").replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,]|$)/g, "$1$2").replace(/^#{1,6}\s+/gm, "").replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
    // A dash between words is a comma; between figures it is a range and stays a hyphen.
    .replace(/(\d)\s*[–—]\s*(\d)/g, "$1-$2").replace(/\s*[—–]\s*/g, ", ")
    .replace(/;\s+/g, ". ").replace(/!+/g, ".")
    .replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
    .replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{2,}/g, "\n\n");
  for (const [re, to] of SWAPS) t = t.replace(re, to as never);
  // Sentence by sentence: the ones that only greet, announce or sign off go; the rest are put back as written.
  const paragraphs = t.split(/\n\n/).map((p) => {
    const kept = sentences(p.replace(/\n/g, " ")).filter((s) => !(EMPTY.test(s) && s.split(/\s+/).length < 22));
    return kept.map((s) => upperFirst(s.replace(/^,\s*/, "").replace(/\s+,/g, ",").replace(/,\s*\./g, ".").replace(/\.{2,}/g, "."))).join(" ");
  }).filter(Boolean);
  t = paragraphs.join("\n\n").replace(/ {2,}/g, " ").trim();
  if (maxLength && t.length > maxLength) {
    // Shortened at a sentence, never mid-word.
    const cut = t.slice(0, maxLength);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n"), cut.endsWith(".") ? cut.length - 1 : -1);
    t = end > maxLength * 0.4 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:]$/, "") + ".";
  }
  return t;
}

const UNIT: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

/**
 * The figures in a text, each in one canonical spelling, so that "300,000", "300K" and "0.3M" are the
 * same claim and "40%" and "40 %" are too. Money signs are dropped: "$2.4M" and "2.4 million" compare equal.
 */
export function canon(text: string): string[] {
  const out: string[] = [];
  const re = /(\d+(?:\.\d+)?)[  ]?(%|bps\b|x\b|k\b|mn\b|m\b|bn\b|b\b|thousand\b|million\b|billion\b|crore\b|cr\b|lakh\b|l\b)?/g;
  for (const m of text.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1").matchAll(re)) {
    const n = Number(m[1]);
    const unit = m[2] ?? "";
    if (UNIT[unit]) out.push(String(Math.round(n * UNIT[unit] * 1000) / 1000));
    else if (unit === "crore" || unit === "cr") out.push(`${n}cr`);
    else if (unit === "lakh" || unit === "l") out.push(`${n}lakh`);
    else out.push(`${n}${unit}`);
  }
  return out;
}

/** Is this figure a claim someone could dispute (a metric, an amount), rather than a small count or a year? */
export function specific(figure: string): boolean {
  if (/[%a-z]/.test(figure) || figure.includes(".")) return true;
  const n = Number(figure);
  return n >= 100 && !(n >= 1900 && n <= 2100);
}

/**
 * Figures an answer states that appear nowhere in what it was written from. The check is mechanical and
 * strict on purpose: a made-up metric on a job application is the one thing a drafter must never produce.
 */
export function unbacked(answer: string, evidence: string): string[] {
  const have = new Set(canon(evidence));
  const bare = new Set([...have].map((n) => n.replace(/[^\d.]/g, "")));
  return [...new Set(canon(answer))].filter((n) => !have.has(n) && !bare.has(n.replace(/[^\d.]/g, "")));
}
