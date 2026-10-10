import { classifyTitle, seniority } from "./roles";

/**
 * Job discovery from employers' own applicant-tracking systems, through the
 * public, unauthenticated job-board APIs those vendors document. No scraping
 * of LinkedIn / Indeed, and every listing links straight to the employer's form.
 */

export type Source = "greenhouse" | "lever" | "ashby";

export interface RawJob {
  id: string;
  source: Source | "practice";
  board: string;
  company: string;
  title: string;
  family: string;
  level: number;
  location: string;
  remote: boolean;
  department: string;
  url: string;
  applyUrl: string;
  description: string;
  compensation: string;
  postedAt: Date | null;
}

/** Boards verified to respond on 2026-10-09. Adding an employer is a one-line change. */
export const BOARDS: Record<Source, string[]> = {
  greenhouse: [
    "stripe", "airbnb", "figma", "anthropic", "discord", "databricks", "coinbase", "robinhood", "instacart", "lyft", "pinterest", "reddit",
    "twitch", "dropbox", "cloudflare", "datadog", "gitlab", "mongodb", "okta", "asana", "brex", "chime", "duolingo", "gusto", "affirm",
    "airtable", "scaleai", "samsara", "flexport", "vercel", "webflow", "twilio", "elastic", "waymo", "roblox", "block", "sofi", "toast",
    "intercom", "mercury", "faire", "calendly",
  ],
  lever: ["palantir", "spotify", "zoox", "veeva", "outreach", "shieldai", "matchgroup", "gopuff", "anchorage"],
  ashby: [
    "openai", "notion", "linear", "cursor", "perplexity", "replit", "posthog", "supabase", "modal", "elevenlabs", "harvey", "sierra", "cohere",
    "decagon", "cognition", "vanta", "benchling", "ramp", "mercor", "lovable", "browserbase", "kalshi", "zip", "quora", "ashby",
  ],
};

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " ", "&rsquo;": "’", "&lsquo;": "‘", "&ndash;": "–", "&mdash;": "—" };
export function htmlToText(html: string): string {
  const decoded = html.replace(/&(amp|lt|gt|quot|#39|nbsp|rsquo|lsquo|ndash|mdash);/g, (m) => ENTITIES[m] ?? m);
  return decoded
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|ul|ol|tr)>|<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

const isRemote = (s: string) => /\bremote\b|anywhere|distributed/i.test(s);
const titleCase = (s: string) => s.replace(/(^|[-_ ])(\w)/g, (_, a, b) => (a ? " " : "") + b.toUpperCase());

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(25_000), cache: "no-store" });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).hostname}`);
  return (await res.json()) as T;
}

/** Every posting is kept and filed under a role family; what a person sees is decided by their own preferences. */
function keep(title: string): { family: string; level: number } | null {
  return title.trim() ? { family: classifyTitle(title), level: seniority(title) } : null;
}
const DESC_MAX = 7000;

interface GhJob { id: number; title: string; absolute_url: string; updated_at: string; first_published?: string; company_name?: string; content?: string; location?: { name: string }; departments?: Array<{ name: string }> }
async function greenhouse(board: string): Promise<RawJob[]> {
  const data = await getJson<{ jobs: GhJob[] }>(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`);
  const out: RawJob[] = [];
  for (const j of data.jobs) {
    const k = keep(j.title);
    if (!k) continue;
    const location = j.location?.name ?? "";
    out.push({
      id: `greenhouse:${board}:${j.id}`, source: "greenhouse", board, company: j.company_name || titleCase(board), title: j.title.trim(), ...k,
      location, remote: isRemote(location), department: j.departments?.[0]?.name ?? "",
      url: j.absolute_url,
      // The vendor-hosted page always carries the application form, whatever the employer's own site does.
      applyUrl: `https://job-boards.greenhouse.io/${board}/jobs/${j.id}`,
      description: htmlToText(j.content ?? "").slice(0, DESC_MAX), compensation: "",
      postedAt: j.first_published ? new Date(j.first_published) : j.updated_at ? new Date(j.updated_at) : null,
    });
  }
  return out;
}

interface LeverJob { id: string; text: string; hostedUrl: string; applyUrl: string; createdAt: number; workplaceType?: string; descriptionPlain?: string; additionalPlain?: string; categories?: { location?: string; team?: string; department?: string }; lists?: Array<{ text: string; content: string }> }
async function lever(board: string): Promise<RawJob[]> {
  const data = await getJson<LeverJob[]>(`https://api.lever.co/v0/postings/${board}?mode=json`);
  const out: RawJob[] = [];
  for (const j of data) {
    const k = keep(j.text);
    if (!k) continue;
    const location = j.categories?.location ?? "";
    const lists = (j.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join("\n");
    out.push({
      id: `lever:${board}:${j.id}`, source: "lever", board, company: titleCase(board), title: j.text.trim(), ...k,
      location, remote: j.workplaceType === "remote" || isRemote(location), department: j.categories?.team ?? j.categories?.department ?? "",
      url: j.hostedUrl, applyUrl: j.applyUrl,
      description: [j.descriptionPlain, lists, j.additionalPlain].filter(Boolean).join("\n").slice(0, DESC_MAX), compensation: "",
      postedAt: j.createdAt ? new Date(j.createdAt) : null,
    });
  }
  return out;
}

interface AshbyJob { id: string; title: string; department?: string; team?: string; location?: string; isRemote?: boolean; isListed?: boolean; publishedAt?: string; jobUrl: string; applyUrl: string; descriptionPlain?: string; compensation?: { compensationTierSummary?: string; scrapeableCompensationSalarySummary?: string } }
async function ashby(board: string): Promise<RawJob[]> {
  const data = await getJson<{ jobs: AshbyJob[] }>(`https://api.ashbyhq.com/posting-api/job-board/${board}?includeCompensation=true`);
  const out: RawJob[] = [];
  for (const j of data.jobs) {
    const k = j.isListed === false ? null : keep(j.title);
    if (!k) continue;
    out.push({
      id: `ashby:${board}:${j.id}`, source: "ashby", board, company: titleCase(board), title: j.title.trim(), ...k,
      location: j.location ?? "", remote: !!j.isRemote || isRemote(j.location ?? ""), department: j.department ?? j.team ?? "",
      url: j.jobUrl, applyUrl: j.applyUrl,
      description: (j.descriptionPlain ?? "").slice(0, DESC_MAX),
      compensation: j.compensation?.scrapeableCompensationSalarySummary ?? j.compensation?.compensationTierSummary ?? "",
      postedAt: j.publishedAt ? new Date(j.publishedAt) : null,
    });
  }
  return out;
}

export const FETCHERS: Record<Source, (board: string) => Promise<RawJob[]>> = { greenhouse, lever, ashby };

/** A built-in employer whose application forms live in this app, so the full pipeline can be exercised safely. */
export const PRACTICE_JOBS: RawJob[] = [
  {
    id: "practice:acme:pm-ai", source: "practice", board: "acme", company: "Acme (practice employer)", title: "Senior Product Manager, AI Platform", family: "ai_product", level: 2,
    location: "San Francisco, CA", remote: true, department: "Product", url: "/practice/workday.html?job=practice:acme:pm-ai", applyUrl: "/practice/workday.html?job=practice:acme:pm-ai",
    description: "Practice posting. Own the roadmap for Acme's LLM evaluation platform. You will define product strategy, write PRDs, run A/B tests and work cross-functionally with research and engineering. 5+ years of product management experience. SQL and experimentation experience required. MBA or technical degree in computer science preferred. Multi-step enterprise application form (Workday-style).",
    compensation: "$180K – $230K", postedAt: new Date(),
  },
  {
    id: "practice:acme:tpm", source: "practice", board: "acme", company: "Acme (practice employer)", title: "Technical Program Manager, Agents", family: "tpm", level: 2,
    location: "Remote (US)", remote: true, department: "Engineering", url: "/practice/apply.html?job=practice:acme:tpm", applyUrl: "/practice/apply.html?job=practice:acme:tpm",
    description: "Practice posting. Drive cross-functional delivery of Acme's agent platform: program plans, risk management, launch readiness and stakeholder communication across four engineering teams. 6+ years of experience in program management. Experience with APIs, LLMs and cloud infrastructure. Single-page application form.",
    compensation: "$170K – $210K", postedAt: new Date(),
  },
  {
    id: "practice:acme:fde", source: "practice", board: "acme", company: "Acme (practice employer)", title: "Forward Deployed Engineer, Enterprise AI", family: "fde", level: 2,
    location: "New York, NY", remote: false, department: "Solutions", url: "/practice/apply.html?job=practice:acme:fde", applyUrl: "/practice/apply.html?job=practice:acme:fde",
    description: "Practice posting. Work directly with enterprise customers to scope, prototype and deploy LLM agents on their data. Python and SQL required; experience with RAG, evals and solution design. You will lead technical discovery and proofs of concept with executive stakeholders. Single-page application form.",
    compensation: "$160K – $220K", postedAt: new Date(),
  },
];
