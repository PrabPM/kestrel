/**
 * What an employer's email says about an application, and which application it is about.
 *
 * Pure and shared: the extension runs it on the candidate's Gmail inside their own browser and sends Kestrel
 * only the verdict (a kind, the rule that decided it, the application it matched). No message content leaves
 * the browser that way. The server runs the same code on mail the candidate chose to forward to Kestrel.
 */

export type OutcomeKind = "offer" | "rejection" | "interview" | "assessment" | "received";
export interface MailLike { from: string; subject: string; text: string; html?: string }
export interface Classified { kind: OutcomeKind; rule: string; confidence: number }

const clean = (m: MailLike) => {
  const body = (m.text || (m.html ?? "").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&"))
    // Only the newest message in a thread: quoted history repeats old news.
    .split(/\n\s*on .{5,80} wrote:|\n-{2,}\s*original message|\n_{5,}/i)[0];
  return `${m.subject}\n${body}`.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").slice(0, 8000);
};

type Rule = [label: string, re: RegExp, confidence: number];

const NOT_ABOUT_AN_APPLICATION: RegExp[] = [
  /\b(verify|verification|confirm) (your )?(email|account|identity)\b|\bone[- ]time (pass)?code\b|\bsecurity code\b|\bpasscode\b|\breset your password\b/,
  /\bjob alert\b|\bjobs? (you may|you might|we think you'?ll) (be interested|like)\b|\brecommended (jobs|for you)\b|\bnew jobs? (matching|for)\b|\bjobs? matching your\b|\bweekly digest\b|\bnewsletter\b/,
];

const RULES: Record<OutcomeKind, Rule[]> = {
  offer: [
    ["offer:extend", /\b(pleased|delighted|happy|thrilled|excited) to (extend|offer|present)( you)?( with)? (an?|the|our|this)? ?(formal |verbal |written )?(job |employment )?offer\b/, 0.95],
    ["offer:letter", /\b(your|the|attached|enclosed) (offer letter|employment offer|offer of employment)\b/, 0.85],
  ],
  rejection: [
    ["rejection:not-moving-forward", /\b(not|won'?t|will not|would not) (be )?(to )?(move|moving|proceed|proceeding|advance|advancing|go|going) forward\b/, 0.95],
    ["rejection:other-candidates", /\b(decided|chosen|elected|opted) to (move forward|proceed|pursue|continue|go)( forward)? with (other|another|a different) (candidates?|applicants?)\b|\bpursue other candidates\b|\bother candidates (whose|who)\b/, 0.95],
    ["rejection:decided-not", /\bdecided not to (move forward|proceed|pursue|progress|continue)\b/, 0.95],
    ["rejection:regret", /\b(we )?(regret|are sorry) to (inform|let you know|tell you|advise)\b/, 0.9],
    ["rejection:not-selected", /\b(you )?(have|were|was) not (been )?selected\b|\bnot been shortlisted\b|\bunsuccessful\b/, 0.85],
    ["rejection:filled", /\b(position|role|vacancy|requisition) has (been|now been) (filled|closed)\b|\bno longer (under consideration|being considered|considering your)\b/, 0.85],
    ["rejection:unfortunately", /\bunfortunately\b.{0,160}\b(application|candidacy|position|role|other candidates|move forward|at this time)\b/, 0.75],
  ],
  assessment: [
    ["assessment:platform", /\b(hackerrank|codility|codesignal|coderbyte|testgorilla|hirevue|karat|criteria corp|plum\.io|pymetrics|harver|vervoe|hackerearth)\b/, 0.9],
    ["assessment:invite", /\b(online|skills?|technical|coding|cognitive|personality|pre-?employment) (assessment|test|challenge|exercise|evaluation)\b|\btake[- ]home (assignment|exercise|challenge|project|test)\b|\bcomplete (the|an|this|your|our) (assessment|questionnaire|case study|exercise)\b/, 0.85],
  ],
  interview: [
    ["interview:scheduling-link", /\b(calendly\.com|goodtime\.io|app\.greenhouse\.io\/scheduling|greenhouse\.io\/schedul|ashbyhq\.com\/[^ ]*schedul|cal\.com\/|meetings\.hubspot\.com|outlook\.office365\.com\/book|calendar\.app\.google|prelude\.co|modernloop)\b/, 0.9],
    ["interview:invite", /\b(invite|inviting|like to invite) you (to|for) (an? )?(interview|phone (screen|call|interview)|video (call|interview)|virtual interview|onsite|on-site|conversation|chat|call)\b/, 0.95],
    ["interview:schedule", /\b(schedule|set up|arrange|book|find a time for) (an? |your |the )?(time to )?(interview|phone screen|screening call|initial call|intro(ductory)? call|recruiter (call|screen)|conversation|chat|call) (with|to discuss|about|for)\b/, 0.85],
    ["interview:availability", /\b(your availability|share (your|some) availability|times? (that )?work(s)? (best )?for you|available (for|to) (a|an) (call|chat|interview|conversation))\b/, 0.75],
    ["interview:next-round", /\b(next|second|final|first) (round|stage|step) (of )?(interviews?|the (interview|hiring) process)\b|\b(phone|video|recruiter|technical|hiring manager|panel) (screen|interview)\b.{0,80}\b(schedule|invite|next|move forward with you)\b/, 0.75],
  ],
  received: [
    ["received:thanks", /\bthank(s| you) for (applying|your application|submitting your application|your interest in (the|our|joining))\b/, 0.8],
    ["received:received", /\b(we('ve| have)|has been|was) (successfully )?received (your application|your resume)\b|\byour application (has been|was) (successfully )?(received|submitted)\b|\bapplication (received|confirmation)\b/, 0.85],
  ],
};

/** The order a verdict is decided in: an offer outranks everything, and a rejection that thanks you for applying is still a rejection. */
const ORDER: OutcomeKind[] = ["offer", "rejection", "assessment", "interview", "received"];

export function classifyMail(m: MailLike): Classified | null {
  const t = clean(m);
  if (NOT_ABOUT_AN_APPLICATION.some((re) => re.test(t))) return null;
  for (const kind of ORDER) {
    for (const [rule, re, confidence] of RULES[kind]) if (re.test(t)) return { kind, rule, confidence };
  }
  return null;
}

// ---- which application ---------------------------------------------------------------------------

export interface AppRef {
  id: string;
  company: string;
  title: string;
  /** The application page's host ("nvidia.wd5.myworkdayjobs.com"), for mail sent through the applicant system. */
  host?: string;
  appliedAt?: number;
}
export interface Matched { id: string; score: number; why: string[] }

const COMPANY_NOISE = /\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|company|plc|gmbh|ag|sa|bv|holdings|group|technologies|technology|labs|the)\b\.?/g;
const companyWords = (c: string) => c.toLowerCase().replace(/&/g, " and ").replace(COMPANY_NOISE, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const STOP = new Set(["and", "of", "for", "the", "a", "an", "to", "in", "at", "with", "on", "senior", "sr", "jr", "junior", "i", "ii", "iii", "remote", "hybrid", "us", "usa"]);
const titleTokens = (t: string) => new Set(t.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9+ ]+/g, " ").split(" ").filter((w) => w.length > 1 && !STOP.has(w)));
/** Hosts an applicant system sends mail from: the company is named in the display name or the body, not the domain. */
const ATS_MAIL = /(myworkday\.com|myworkdayjobs\.com|greenhouse(-mail)?\.io|lever\.co|hire\.lever\.co|ashbyhq\.com|icims\.com|smartrecruiters\.com|successfactors\.(com|eu)|taleo\.net|oraclecloud\.com|jobvite\.com|workablemail\.com|workable\.com|bamboohr\.com|rippling\.com|ultipro\.com|ukg\.com|adp\.com|breezy\.hr|recruitee\.com|teamtailor(-mail)?\.com|personio\.(de|com)|jazzhr\.com|applytojob\.com|paradox\.ai|avature\.net|phenom\.com|eightfold\.ai)$/;

function senderParts(from: string): { name: string; local: string; domain: string } {
  const addr = (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();
  const name = from.replace(/<[^>]*>/, "").replace(/"/g, "").trim().toLowerCase();
  const [local = "", domain = ""] = addr.split("@");
  return { name, local, domain };
}

const has = (hay: string, needle: string) => needle.length >= 2 && new RegExp(`(^|[^a-z0-9])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(hay);

/** The application this email is about, or null when it cannot be told. */
export function matchApplication(m: MailLike & { receivedAt: number }, apps: AppRef[]): Matched | null {
  const s = senderParts(m.from);
  const subject = m.subject.toLowerCase();
  const body = clean(m);
  const viaAts = ATS_MAIL.test(s.domain);
  let best: Matched | null = null;
  for (const a of apps) {
    if (a.appliedAt && m.receivedAt < a.appliedAt - 864e5) continue;
    const words = companyWords(a.company);
    if (!words) continue;
    const slug = words.replace(/ /g, "");
    const why: string[] = [];
    let score = 0;
    if (has(s.name, words) || (slug.length >= 4 && s.name.replace(/ /g, "").includes(slug))) { score += 3; why.push("sender name"); }
    if (!viaAts && slug.length >= 3 && s.domain.replace(/[^a-z0-9]/g, "").includes(slug)) { score += 3; why.push("sender domain"); }
    // Workday mails from "<tenant>@myworkday.com"; the application page was "<tenant>.wd5.myworkdayjobs.com".
    const tenant = a.host?.split(".")[0] ?? "";
    if (viaAts && tenant.length >= 3 && (s.local === tenant || s.domain.startsWith(`${tenant}.`) || s.name.includes(tenant))) { score += 3; why.push("applicant system tenant"); }
    if (has(subject, words)) { score += 2.5; why.push("subject"); }
    else if (has(body, words)) { score += 1.5; why.push("body"); }
    if (!score) continue;
    const tt = titleTokens(a.title);
    if (tt.size) {
      const hit = [...tt].filter((w) => body.includes(w)).length / tt.size;
      if (hit >= 0.6) { score += 2 * hit; why.push("role title"); }
    }
    // Between equally good matches, the most recent application.
    score += Math.min(0.2, (a.appliedAt ?? 0) / 1e14);
    if (!best || score > best.score) best = { id: a.id, score, why };
  }
  return best && best.score >= 2.9 ? best : null;
}
