import type { Source } from "./sources";

/**
 * Which employer board an address belongs to, on the applicant systems Kestrel reads. This is what lets
 * discovery be about the platform rather than a list of employers: any posting, career page or apply link
 * on Workday, iCIMS, Greenhouse, Oracle… names its board, and every board found is read in full.
 *
 * The board strings are exactly the ones the fetchers in sources.ts take.
 */
export interface BoardRef { source: Source; board: string }

/** A language segment in a path: "en-US", "fr-CA", "zh-Hant". A bare two letters ("JJ") is a site name, not a language. */
const LOCALE = /^[a-z]{2}-[a-z]{2,4}$/i;
/** Path segments that are an applicant system's own pages, never an employer's board name. */
const NOT_A_BOARD = /^(api|v\d+|embed|j|p|o|jobs|job|apply|careers?|search|login|signin|sign-in|static|assets|cdn|privacy|terms|about|blog|help|support|favicon\.ico|robots\.txt|sitemap.*|wday|recruiting|en|www)$/i;
/** Subdomains of a system's own host that are the system's, not an employer's. */
const SYSTEM_SUB = /^(www|api|app|apps|login|auth|cdn|static|assets|help|support|status|docs|developers?|blog|mail|careers|jobs|demo|sandbox|test|staging|admin|my|go|info|marketing|partners?)$/i;

const clean = (s: string) => decodeURIComponent(s).trim();
const first = (u: URL) => u.pathname.split("/").filter(Boolean).map(clean);

export function boardFromUrl(raw: string): BoardRef | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  const seg = first(u);
  const firstReal = (from = 0) => seg.slice(from).find((s) => !LOCALE.test(s));
  const slug = (s: string | undefined, source: Source): BoardRef | null => (s && !NOT_A_BOARD.test(s) && /^[\w.-]+$/.test(s) ? { source, board: s } : null);
  const sub = (re: RegExp, source: Source): BoardRef | null => {
    const m = re.exec(host);
    return m && !SYSTEM_SUB.test(m[1]) ? { source, board: m[1] } : null;
  };

  // ---- Greenhouse ----
  if (host === "boards-api.greenhouse.io") return seg[0] === "v1" && seg[1] === "boards" ? slug(seg[2], "greenhouse") : null;
  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") {
    if (seg[0] === "embed") return slug(u.searchParams.get("for") ?? undefined, "greenhouse");
    return slug(seg[0], "greenhouse");
  }
  // ---- Lever, Ashby, Workable, Rippling, Jobvite, SmartRecruiters: the board is the first path segment ----
  if (host === "jobs.lever.co") return slug(seg[0], "lever");
  if (host === "jobs.ashbyhq.com") return slug(seg[0], "ashby");
  if (host === "apply.workable.com") return slug(seg[0], "workable");
  if (host === "ats.rippling.com") return slug(firstReal(), "rippling");
  if (host === "jobs.jobvite.com") return slug(seg[0], "jobvite");
  if (host === "jobs.smartrecruiters.com" || host === "careers.smartrecruiters.com") return slug(seg[0], "smartrecruiters");
  // ---- Workday: tenant.wdN.myworkdayjobs.com/[locale/]site/…, or wdN.myworkdaysite.com/[locale/]recruiting/tenant/site ----
  let m = /^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com$/.exec(host);
  if (m) {
    // Workday names sites freely ("careers", "Search", "External"): only its own API path is not one.
    const site = firstReal();
    return site && !/^(wday|recruiting)$/i.test(site) && /^[\w.-]+$/.test(site) ? { source: "workday", board: `${m[1]}.${m[2]}/${site}` } : null;
  }
  m = /^(wd\d+)\.myworkdaysite\.com$/.exec(host);
  if (m) {
    const i = seg.findIndex((s) => s === "recruiting");
    return i >= 0 && seg[i + 1] && seg[i + 2] && !LOCALE.test(seg[i + 2]) ? { source: "workday", board: `${seg[i + 1].toLowerCase()}.${m[1]}/${seg[i + 2]}` } : null;
  }
  // ---- Oracle Recruiting: <host>.oraclecloud.com/hcmUI/CandidateExperience/<locale>/sites/<site> ----
  if (host.endsWith(".oraclecloud.com")) {
    const i = seg.findIndex((s) => s.toLowerCase() === "sites");
    return /\/hcmUI\/CandidateExperience\//i.test(u.pathname) && i >= 0 && seg[i + 1] && /^[\w.-]+$/.test(seg[i + 1]) ? { source: "oracle", board: `${host}/${seg[i + 1]}` } : null;
  }
  // ---- iCIMS: <portal>.icims.com ----
  if (host.endsWith(".icims.com")) return sub(/^([a-z0-9-]+)\.icims\.com$/, "icims");
  // ---- ADP Workforce Now: the company is the cid ----
  if (host === "workforcenow.adp.com") {
    const cid = u.searchParams.get("cid");
    return cid && /^[0-9a-f-]{36}$/i.test(cid) ? { source: "adp", board: cid.toLowerCase() } : null;
  }
  // ---- UKG Pro: recruiting[2].ultipro.com/<TENANT>/JobBoard/<guid> ----
  m = /^recruiting(2?)\.ultipro\.com$/.exec(host);
  if (m) {
    const i = seg.findIndex((s) => s.toLowerCase() === "jobboard");
    return i > 0 && /^[0-9a-f-]{36}$/i.test(seg[i + 1] ?? "") ? { source: "ukg", board: `${m[1] ? "2:" : ""}${seg[i - 1]}/${seg[i + 1]}` } : null;
  }
  // ---- SAP SuccessFactors: careerN.successfactors.com|eu or careerN.sapsf.com|eu, ?company=… ----
  if (/^career\d*\.(successfactors|sapsf)\.(com|eu)$/.test(host)) {
    const company = u.searchParams.get("company");
    return company && /^[\w.-]+$/.test(company) ? { source: "successfactors", board: `${host}/${company}` } : null;
  }
  // ---- The smaller systems: the employer is the subdomain ----
  if (host.endsWith(".bamboohr.com")) return sub(/^([a-z0-9-]+)\.bamboohr\.com$/, "bamboohr");
  if (host.endsWith(".recruitee.com")) return sub(/^([a-z0-9-]+)\.recruitee\.com$/, "recruitee");
  if (host.endsWith(".breezy.hr")) return sub(/^([a-z0-9-]+)\.breezy\.hr$/, "breezy");
  if (host.endsWith(".applytojob.com")) return sub(/^([a-z0-9-]+)\.applytojob\.com$/, "jazzhr");
  if (host.endsWith(".teamtailor.com")) return sub(/^([a-z0-9-]+)\.teamtailor\.com$/, "teamtailor");
  m = /^([a-z0-9-]+)\.jobs\.personio\.(de|com)$/.exec(host);
  if (m && !SYSTEM_SUB.test(m[1])) return { source: "personio", board: m[2] === "de" ? m[1] : `${m[1]}.${m[2]}` };
  return null;
}

/** A stable key for a board, so the same employer found twice (in another case, say) is one board. */
export const boardKey = (r: BoardRef) => `${r.source}:${r.board.toLowerCase()}`;

/** Every board named by a list of addresses, once each. */
export function boardsFromUrls(urls: Iterable<string>): BoardRef[] {
  const out = new Map<string, BoardRef>();
  for (const url of urls) {
    const r = boardFromUrl(url);
    if (r && !out.has(boardKey(r))) out.set(boardKey(r), r);
  }
  return [...out.values()];
}

/** Every web address in a block of text or JSON. */
export function urlsIn(text: string): string[] {
  return [...text.matchAll(/https?:\/\/[^\s"'<>()\\]+/g)].map((m) => m[0].replace(/[.,;:]+$/, ""));
}

/**
 * The Common Crawl URL index, asked for every captured address on each system's hosts. Every board
 * that has ever been crawled shows up, whoever the employer is. Patterns use the index's own syntax:
 * "*.host" for every subdomain, "host/*" for every path; `filter` keeps the captures that are job pages.
 */
export const CRAWL_PATTERNS: Array<{ source: Source; url: string; filter?: string }> = [
  { source: "workday", url: "*.myworkdayjobs.com" },
  { source: "workday", url: "*.myworkdaysite.com", filter: "recruiting" },
  { source: "greenhouse", url: "boards.greenhouse.io/*" },
  { source: "greenhouse", url: "job-boards.greenhouse.io/*" },
  { source: "lever", url: "jobs.lever.co/*" },
  { source: "ashby", url: "jobs.ashbyhq.com/*" },
  { source: "icims", url: "*.icims.com", filter: "/jobs" },
  { source: "smartrecruiters", url: "jobs.smartrecruiters.com/*" },
  { source: "smartrecruiters", url: "careers.smartrecruiters.com/*" },
  { source: "oracle", url: "*.oraclecloud.com", filter: "CandidateExperience" },
  { source: "successfactors", url: "*.successfactors.com", filter: "company=" },
  { source: "successfactors", url: "*.successfactors.eu", filter: "company=" },
  { source: "successfactors", url: "*.sapsf.com", filter: "company=" },
  { source: "successfactors", url: "*.sapsf.eu", filter: "company=" },
  { source: "adp", url: "workforcenow.adp.com/*", filter: "cid=" },
  { source: "ukg", url: "*.ultipro.com", filter: "JobBoard" },
  { source: "workable", url: "apply.workable.com/*" },
  { source: "rippling", url: "ats.rippling.com/*" },
  { source: "jobvite", url: "jobs.jobvite.com/*" },
  { source: "bamboohr", url: "*.bamboohr.com", filter: "careers" },
  { source: "recruitee", url: "*.recruitee.com" },
  { source: "breezy", url: "*.breezy.hr" },
  { source: "jazzhr", url: "*.applytojob.com" },
  { source: "teamtailor", url: "*.teamtailor.com" },
  { source: "personio", url: "*.jobs.personio.de" },
  { source: "personio", url: "*.jobs.personio.com" },
];

/** The address of one page of the index for one pattern. */
export function crawlQuery(collection: string, p: { url: string; filter?: string }, page: number | "count"): string {
  const q = new URLSearchParams({ url: p.url, output: "json", fl: "url", collapse: "urlkey" });
  if (p.filter) q.set("filter", `~url:.*${p.filter}.*`);
  if (page === "count") q.set("showNumPages", "true");
  else q.set("page", String(page));
  return `https://index.commoncrawl.org/${collection}-index?${q.toString()}`;
}

/** The addresses in one page of the index's answer: one JSON object per line. */
export function crawlUrls(body: string): string[] {
  const out: string[] = [];
  for (const line of body.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("{")) continue;
    try { const u = (JSON.parse(t) as { url?: string }).url; if (u) out.push(u); } catch { /* a cut-off line */ }
  }
  return out;
}

/** Public, regularly updated lists of postings whose links point at employers' own applicant systems. */
export const PUBLIC_LISTS = [
  "https://raw.githubusercontent.com/SimplifyJobs/New-Grad-Positions/dev/.github/scripts/listings.json",
  "https://raw.githubusercontent.com/SimplifyJobs/Summer2026-Internships/dev/.github/scripts/listings.json",
];
