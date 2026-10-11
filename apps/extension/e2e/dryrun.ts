import { createServer } from "node:http";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium, type BrowserContext, type Page, type Route } from "playwright";
import { ProfileSchema, type Bootstrap, type DraftRequest, type Profile } from "@kestrel/shared";
import { BOARDS, FETCHERS, SOURCES, type Source } from "../../web/src/lib/jobs/sources";
import { scoreJob } from "../../web/src/lib/jobs/match";
import { FAMILY_IDS } from "../../web/src/lib/jobs/roles";
import { gateway, type Backend } from "../../web/src/lib/llm/index";
import { draftAnswers } from "../../web/src/lib/llm/tasks";
import type { AutopilotResult, AutopilotSettings } from "../src/messages";
import { answers, profile as basic } from "../test/profile";
import { PORT, here } from "./harness";
import { RESUME_LINES, textPdf } from "./pdf";
import { report, verdictOf, type Blocked, type Discovery, type Run } from "./dryrun-report";

/**
 * Dry run at scale: the whole journey on real postings, with nothing sent.
 *
 *   discover    every employer board in apps/web/src/lib/jobs/sources.ts is read, with the product's own fetchers
 *   recommend   postings are ranked for the fictional candidate with the product's own fit scoring, and a few are taken per board
 *   open        the built extension's Autopilot opens each one in a tab, exactly as it does for a candidate
 *   fill        … fills it, drafts the open questions with the product's drafter, presses Next where a form has steps
 *   submit      … and presses Submit.
 *
 * SAFETY. Nothing typed here can reach an employer:
 *   - every request that is not a plain read (GET / HEAD / OPTIONS) is aborted in the browser, on every page and frame,
 *     for the whole run. The few reads that sites send as POST are allowed by exact pattern (ALLOW below);
 *   - a GET whose address carries the candidate's email, phone or name is aborted too;
 *   - a form that would submit itself with GET is stopped in the page;
 *   - messages from a page to a web socket are dropped, and pages cannot register service workers.
 * So "Submit" here ends at the browser's edge: the report says what the form tried to send, and nothing arrived.
 * The candidate is fictional (test/profile.ts). No account is created, no sign-in is attempted, no CAPTCHA is touched.
 *
 *   npm run dryrun                                   two postings from every board of the ten largest systems
 *   npm run dryrun -- --sources=greenhouse,lever --per-board=3 --workers=6
 *   npm run dryrun -- --boards=5 --max=40            a quick pass
 *   npm run dryrun -- --all                          the smaller systems too
 *   npm run dryrun -- --basic                        a candidate who has not set their standing answers
 *   npm run dryrun -- --url=https://… --url=https://…   just these application pages
 *   npm run dryrun -- --retry=<run>:<verdict,verdict>  the postings of an earlier run that ended that way
 *   npm run dryrun -- --report=<run>                 rebuild an earlier run's report
 *
 * Results: e2e/captures/dryrun/<name>/report.md (and summary.json, runs.jsonl, a screenshot and the page of every run).
 */
const args = new Map<string, string[]>();
for (const a of process.argv.slice(2)) {
  const m = /^--([\w-]+)(?:=(.*))?$/s.exec(a);
  if (!m) { console.error(`unknown argument "${a}"`); process.exit(2); }
  args.set(m[1], [...(args.get(m[1]) ?? []), m[2] ?? "1"]);
}
const opt = (k: string, d = "") => args.get(k)?.at(-1) ?? d;
const num = (k: string, d: number) => (args.has(k) ? Number(opt(k)) : d);

const ROOT = here("./captures/dryrun");

/**
 * The candidate. By default one who has finished setting up: every standing answer the profile has a
 * place for is given (on-site work, U.S. citizenship, pronouns, a start date that is a date, and leave
 * for Kestrel to tick acknowledgements), which is what registration asks a new user for. `--basic` runs
 * the test suite's candidate instead, who set only eligibility and self-identification: the gap between
 * the two is what an unfinished profile costs.
 */
const complete: Profile = ProfileSchema.parse({
  ...basic,
  basics: { ...basic.basics, preferredName: "Maya", pronouns: "She/her", twitter: "https://x.com/maya_raman_example", summary: "Product manager with seven years building AI and developer platforms." },
  eligibility: { ...basic.eligibility, usCitizen: "yes", holdsClearance: "no", citizenship: "United States" },
  standing: { ...basic.standing, relatedToEmployee: "no", worksOnsite: "yes", acknowledge: "yes", referredBy: "NA", nonCompete: "no", backgroundCheck: "yes", conviction: "no", conflictOfInterest: "no" },
  demographics: { ...basic.demographics, disability: "no", lgbtq: "decline", transgender: "decline" },
  extras: { ...basic.extras, earliestStart: "2026-11-16", currentCompany: "Northwind Labs", currentTitle: "Senior Product Manager" },
  education: [{ ...basic.education[0], startDate: "2017-09", endDate: "2019-06" }, { ...basic.education[1], startDate: "2014-08", endDate: "2016-05" }],
});
if (args.has("report")) {
  const dir = join(ROOT, opt("report"));
  const runs = readFileSync(join(dir, "runs.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Run);
  const discovery = JSON.parse(readFileSync(join(dir, "discovery.json"), "utf8")) as Discovery;
  for (const r of runs) Object.assign(r, verdictOf(r));
  console.log(report(dir, runs, discovery));
  process.exit(0);
}

const profile = args.has("basic") ? basic : complete;
const NAME = opt("name", new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-"));
const OUT = join(ROOT, NAME);
const WORKERS = num("workers", 4);
const PER_BOARD = num("per-board", 2);
const MAX_BOARDS = num("boards", Infinity);
const MAX = num("max", Infinity);
const SEED = num("seed", 20261010);
const MODE = opt("mode", "auto") as AutopilotSettings["mode"];
const HEADED = args.has("headed");
const NO_RESUME = args.has("no-resume");
const RUN_LIMIT_MS = 6 * 60_000;
/** --trace-writes[=chars]: keep the start of every aborted request's body in writes.log (for working out what a form expects back). */
const TRACE = args.has("trace-writes") ? Number(opt("trace-writes")) > 1 ? Number(opt("trace-writes")) : 3000 : 0;
mkdirSync(join(OUT, "pages"), { recursive: true });
const say = (line: string) => { console.log(line); appendFileSync(join(OUT, "run.log"), `${line}\n`); };

// ---- 1. discover ---------------------------------------------------------------------------------

// By default the ten largest systems. Those whose form is behind a sign-in are run as far as that sign-in.
const wanted = (opt("sources") ? opt("sources").split(",") : (Object.keys(SOURCES) as Source[]).filter((s) => args.has("all") || SOURCES[s].top)) as Source[];
for (const s of wanted) if (!SOURCES[s]) { console.error(`unknown source "${s}" — known: ${Object.keys(SOURCES).join(", ")}`); process.exit(2); }

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const random = rng(SEED);
const shuffle = <T>(xs: T[]): T[] => { const a = xs.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

interface Queued { id: string; job: Run["job"]; fit?: number }

async function discover(): Promise<{ discovery: Discovery; queue: Queued[] }> {
  const discovery: Discovery = { at: new Date().toISOString(), sources: {} };
  const picked: Queued[][] = [];
  const tasks = wanted.flatMap((source) => shuffle(BOARDS[source]).slice(0, MAX_BOARDS).map((board) => ({ source, board })));
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const task = tasks[cursor++];
      if (!task) return;
      const d = (discovery.sources[task.source] ??= { boards: 0, ok: 0, postings: 0, failed: [] });
      d.boards++;
      try {
        const rows = await FETCHERS[task.source](task.board);
        d.ok++;
        d.postings += rows.length;
        if (!rows.length) continue;
        // Recommend: the product's own fit score for this candidate decides what Autopilot would be handed first.
        const scored = rows.slice(0, 400).map((job) => ({ job, fit: scoreJob(job, profile, FAMILY_IDS).score })).sort((a, b) => b.fit - a.fit);
        // …then, so that one kind of role does not stand for the whole employer, the rest come from other departments.
        const take = [scored[0]];
        const seen = new Set([`${scored[0].job.family}|${scored[0].job.department}`]);
        // Behind a sign-in every posting of an employer meets the same page: one is enough.
        const per = SOURCES[task.source].form === "gated" ? Math.min(PER_BOARD, num("per-gated", 1)) : PER_BOARD;
        for (const s of shuffle(scored.slice(1))) {
          if (take.length >= per) break;
          const k = `${s.job.family}|${s.job.department}`;
          if (seen.has(k) && scored.length > per * 3) continue;
          seen.add(k);
          take.push(s);
        }
        picked.push(take.map(({ job, fit }) => ({ id: "", fit, job: { id: job.id, source: job.source as Source, board: job.board, company: job.company, title: job.title, family: job.family, location: job.location, url: job.url, applyUrl: job.applyUrl } })));
      } catch (e) {
        d.failed.push({ board: task.board, error: e instanceof Error ? e.message : String(e) });
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  // Interleave employers and systems, so no one site sees a burst.
  const queue: Queued[] = [];
  const lists = shuffle(picked);
  for (let i = 0; lists.some((l) => l[i]); i++) for (const l of lists) if (l[i]) queue.push(l[i]);
  return { discovery, queue: queue.slice(0, MAX) };
}

let discovery: Discovery;
let queue: Queued[];
if (args.has("url")) {
  discovery = { at: new Date().toISOString(), sources: {} };
  const sourceOf = (url: string) => (Object.keys(SOURCES) as Source[]).find((s) => new RegExp(s === "jazzhr" ? "applytojob" : s === "workday" ? "myworkday" : s).test(new URL(url).hostname)) ?? "other";
  queue = args.get("url")!.map((url) => ({ id: "", job: { id: url, source: sourceOf(url), board: new URL(url).hostname, company: new URL(url).hostname, title: new URL(url).pathname.slice(0, 60), family: "", location: "", url, applyUrl: url } }));
} else if (args.has("retry")) {
  const [from, which] = opt("retry").split(":");
  const want = new Set((which ?? "").split(",").filter(Boolean));
  const old = readFileSync(join(ROOT, from, "runs.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Run);
  discovery = JSON.parse(readFileSync(join(ROOT, from, "discovery.json"), "utf8")) as Discovery;
  queue = old.filter((r) => !want.size || want.has(r.verdict) || want.has(r.job.source) || want.has(`${r.job.source}/${r.verdict}`)).map((r) => ({ id: "", job: r.job, fit: r.fit })).slice(0, MAX);
} else {
  say(`Discovering postings on ${wanted.join(", ")} …`);
  ({ discovery, queue } = await discover());
  for (const [s, d] of Object.entries(discovery.sources)) say(`  ${s.padEnd(16)} ${d.ok}/${d.boards} boards · ${d.postings} postings${d.failed.length ? ` · failed: ${d.failed.map((f) => `${f.board} (${f.error})`).join(", ").slice(0, 200)}` : ""}`);
}
queue.forEach((q, i) => { q.id = `r${String(i + 1).padStart(4, "0")}`; });
writeFileSync(join(OUT, "discovery.json"), JSON.stringify(discovery, null, 1));
writeFileSync(join(OUT, "queue.json"), JSON.stringify(queue, null, 1));
if (!queue.length) { say("Nothing to run."); process.exit(1); }
say(`${queue.length} postings queued · ${WORKERS} browsers · Autopilot in ${MODE === "auto" ? "submit" : "review"} mode · writes blocked · ${OUT}`);
if (args.has("discover-only")) process.exit(0);

// ---- 2. the stand-in Kestrel API: profile, drafts, and the Autopilot queue -----------------------------

interface Worker { n: number; token: string; context?: BrowserContext; app?: Page; current?: Run; pages: Page[]; started: number; idle: boolean }
const workers: Worker[] = Array.from({ length: Math.min(WORKERS, queue.length) }, (_, n) => ({ n, token: `dry-${n}`, pages: [], started: 0, idle: false }));
const SETTINGS: AutopilotSettings = { mode: MODE, dailyCap: 1_000_000, acceptConsent: true, autoDraft: true };
const RESUME = textPdf(RESUME_LINES);
/** Draft with a real model only when asked to (KESTREL_DRYRUN_MODEL=1) and a gateway is configured. */
const MODEL: Backend | null = process.env.KESTREL_DRYRUN_MODEL === "1" && gateway() ? { provider: "gateway", gateway: gateway()! } : null;
const boot: Bootstrap = {
  user: { email: profile.basics.email, name: "Maya Raman", plan: "pro" },
  profile, answers,
  resume: NO_RESUME ? null : { id: "r1", filename: "Maya_Raman_Resume.pdf", mime: "application/pdf", size: RESUME.length },
  ai: { enabled: true, draftsLeft: null },
};
const runs: Run[] = [];
/** Which run a tab belongs to: a tab that is still closing must not have its requests counted against the next one. */
const runOf = new WeakMap<Page, Run>();
let handed = 0;
let finished = 0;
const t0 = Date.now();

const server = createServer((req, res) => {
  const send = (code: number, body: unknown, type = "application/json") => { res.writeHead(code, { "content-type": type }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
  const url = new URL(req.url || "/", `http://localhost:${PORT}`);
  if (!url.pathname.startsWith("/api/ext/")) return send(200, "<!doctype html><title>Kestrel dry run</title><p>dry run</p>", "text/html");
  const w = workers.find((x) => req.headers.authorization === `Bearer ${x.token}`);
  if (!w) return send(401, { error: "unauthorized" });
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    void (async () => {
      const body = raw ? JSON.parse(raw) : {};
      if (url.pathname === "/api/ext/bootstrap") return send(200, boot);
      if (url.pathname === "/api/ext/resume") return send(200, { filename: boot.resume!.filename, mime: "application/pdf", base64: RESUME.toString("base64") });
      if (url.pathname === "/api/ext/draft") {
        // The product's own drafter (lib/llm). The template one, unless KESTREL_DRYRUN_MODEL=1 asks for the model
        // gateway in the environment: the candidate is fictional, but a free allowance is a few dozen forms a day.
        const r = body as DraftRequest;
        const drafts = await draftAnswers(r.questions, profile, r.job ?? {}, MODEL ? { backend: MODEL } : {}).catch(() => r.questions.map((q) => ({ id: q.id, answer: "", grounded: false, note: "Drafting failed" })));
        if (w.current) w.current.drafts = (w.current.drafts ?? 0) + drafts.filter((d) => d.grounded).length;
        return send(200, { drafts, draftsLeft: null });
      }
      if (url.pathname === "/api/ext/answers") return send(200, { saved: 0 });
      if (url.pathname === "/api/ext/applications") return send(200, { id: "app_dry" });
      if (url.pathname === "/api/ext/autopilot/next") {
        // Asked again while a run is out: the extension has lost that tab (its worker restarted). Close the run.
        if (w.current) await conclude(w, null, "The extension moved on without reporting on this run");
        const next = queue[handed];
        if (!next) { w.idle = true; return send(200, { run: null, reason: "Queue is empty", settings: SETTINGS }); }
        handed++;
        const run: Run = { id: next.id, job: next.job, fit: next.fit, worker: w.n, startedAt: Date.now(), blocked: [], verdict: "", detail: "" };
        w.current = run;
        w.pages = [];
        w.started = Date.now();
        return send(200, { run: { id: run.id, url: run.job.applyUrl, title: run.job.title, company: run.job.company, jobId: run.job.id }, settings: SETTINGS });
      }
      const m = /^\/api\/ext\/autopilot\/(r\d+)$/.exec(url.pathname);
      if (m) {
        // Held until the page has been looked at: the extension closes the tab once this returns.
        if (w.current?.id === m[1] && (body as AutopilotResult).state !== ("queued" as string)) await conclude(w, body as AutopilotResult);
        return send(200, { ok: true });
      }
      return send(404, { error: "not found" });
    })().catch((e) => { console.error(e); send(500, { error: String(e) }); });
  });
});
server.listen(PORT, "127.0.0.1");

// ---- 3. the browsers --------------------------------------------------------------------------------

/** Reads that sites send as POST, without which a form does not render. Exact patterns only: see e2e/live.e2e.ts. */
const ALLOW: RegExp[] = [
  // Ashby draws the posting from these, and looks up a place or a school as it is typed (the query holds that word and nothing else).
  /^https:\/\/jobs\.ashbyhq\.com\/api\/non-user-graphql\?op=(ApiJobPosting|ApiJobBoardWithTeams|ApiOrganizationFromHostedJobsPageName|ApiAutocompleteGeoLocation|ApiSearchSchoolByCanonicalName|ApiAutomatedProcessingRecaptchaActions|ApiGetAutomatedProcessingLegalText)$/,
];
/**
 * A careers site that is not the applicant system hands the posting over to it with a form post
 * (SuccessFactors). That post is let through when it loads a new page on the system's own host and
 * carries none of the candidate's answers: nothing has been typed at that point, and the extension
 * does not run on the careers site at all.
 */
const HANDOFF = /(^|\.)(successfactors\.(com|eu)|sapsf\.(com|eu|cn))$/;
/** Requests answered here instead of aborted, for pages that give up when one fails. Nothing leaves the browser. */
const STUBS: Array<{ url: RegExp; json: unknown }> = [
  { url: /\/Recruiting\/Jobs\/GetEnhancedEmailValidation$/, json: { isValid: true, suggestedEmailAddress: "" } },
];
/**
 * Resume uploads. Most systems send the file the moment it is chosen, and a form whose upload failed will not
 * submit, so a dry run that only aborted them would end at the resume on nearly every form. Each upload is
 * answered here, in the shape that system's storage would answer in: the form goes on as if the file had
 * arrived, and the file never leaves the browser. (So a dry run says nothing about whether a real upload works.)
 */
const field = (body: string, name: string) => new RegExp(`name="${name}"\\r?\\n\\r?\\n([^\\r\\n]*)`, "i").exec(body)?.[1] ?? "";
type Reply = { status: number; headers?: Record<string, string>; contentType?: string; body?: string };
const UPLOADS: Array<{ name: string; url: RegExp; method?: RegExp; reply: (req: { url: URL; body: string }) => Reply }> = [
  {
    // A browser upload straight to a storage bucket with a signed form (Greenhouse, Workable, Rippling, Ashby, Teamtailor).
    name: "s3-post", url: /^https:\/\/[^/]+\.amazonaws\.com\//, method: /^POST$/,
    reply: ({ url, body }) => {
      const key = field(body, "key").replace("${filename}", /filename="([^"]*)"/.exec(body)?.[1] ?? "resume.pdf");
      const location = `${url.origin}/${key.split("/").map(encodeURIComponent).join("/")}`;
      const headers = { etag: '"0f343b0931126a20f133d67c2b018a3b"', location };
      if (field(body, "success_action_status") === "201") return { status: 201, headers, contentType: "application/xml", body: `<?xml version="1.0" encoding="UTF-8"?>\n<PostResponse><Location>${location}</Location><Bucket>${url.hostname.split(".")[0]}</Bucket><Key>${key}</Key><ETag>"0f343b0931126a20f133d67c2b018a3b"</ETag></PostResponse>` };
      return { status: 204, headers };
    },
  },
  { name: "s3-put", url: /^https:\/\/[^/]+\.amazonaws\.com\/.*[?&]X-Amz-Signature=/i, method: /^PUT$/, reply: () => ({ status: 200, headers: { etag: '"0f343b0931126a20f133d67c2b018a3b"' } }) },
  // Systems that first ask their own server where to put the file. The answer names a bucket that does not
  // exist (DRY_BUCKET), and the upload that follows is answered by "s3-post" above.
  {
    // Ashby: createFileUploadHandle { handle url fields }, the upload, then setFormValueToFile (its reply is the
    // re-rendered form; the page keeps what it shows when the reply carries none).
    name: "ashby-handle", url: /^https:\/\/jobs\.ashbyhq\.com\/api\/non-user-graphql\?op=ApiCreateFileUploadHandle$/,
    reply: () => ({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { fileUploadHandle: { handle: "kestrel-dry-run", url: ASHBY_BUCKET, fields: { key: "dry-run/${filename}" }, __typename: "FileUploadHandle" } } }) }),
  },
  { name: "ashby-file", url: /^https:\/\/jobs\.ashbyhq\.com\/api\/non-user-graphql\?op=ApiSetFormValueToFile$/, reply: () => ({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { setFormValueToFile: null } }) }) },
  // Teamtailor: { url, fields } for a signed form upload.
  { name: "teamtailor-ticket", url: /^https:\/\/[^/]+\.teamtailor\.com\/uploads\/presigned_data$/, reply: () => ({ status: 200, contentType: "application/json", body: JSON.stringify({ url: DRY_BUCKET, fields: { key: "dry-run/${filename}", success_action_status: "201" } }) }) },
];
const DRY_BUCKET = "https://kestrel-dry-run.s3.amazonaws.com/";
/** Ashby's page may only connect to its own bucket (its content-security policy), so the stub has to name that one. The post to it is answered by "s3-post" like any other: nothing is sent there. */
const ASHBY_BUCKET = "https://ashbyhq-infra-prd-main-app-uploaded-files-us-east-1.s3.us-east-1.amazonaws.com/";

const b = profile.basics;
const CARRIES = new RegExp([b.email.replace(/[.+]/g, "\\$&"), b.phone.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1\\D{0,3}$2\\D{0,3}$3"), `\\b${b.lastName}\\b`].join("|"), "i");
const decode = (s: string) => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch { return s; } };

/**
 * In the page: an application form that would submit itself with GET puts the answers in the address.
 * (No ATS seen so far does this; the guard is here so that a dry run cannot be the one to find out.)
 */
const GUARD = `addEventListener("submit", (ev) => {
  // Last in line (the window, bubbling): a form whose own script sends it has already cancelled the event.
  const f = ev.target;
  if (ev.defaultPrevented || !(f instanceof HTMLFormElement) || (f.method || "get").toLowerCase() !== "get") return;
  if (!f.querySelector("input[type='email'], input[type='file'], input[type='tel'], textarea")) return;
  ev.preventDefault();
  document.documentElement.setAttribute("data-dryrun-get-submit", String(Date.now()));
});`;

function guard(w: Worker) {
  return async (route: Route) => {
    const req = route.request();
    const url = req.url();
    if (url.startsWith(`http://localhost:${PORT}`) || url.startsWith("chrome-extension:") || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    const method = req.method();
    let run = w.current;
    try { run = runOf.get(req.frame().page()) ?? run; } catch { /* a worker's request: no frame */ }
    const u = new URL(url);
    const note = (kind: Blocked["kind"], extra: Partial<Blocked> = {}) => {
      run?.blocked.push({ t: Date.now(), kind, method, host: u.hostname, path: u.pathname.slice(0, 120), type: req.resourceType(), ...extra });
    };
    // The bucket the stubs name does not exist, and nothing is ever sent to find that out.
    if (url.startsWith(DRY_BUCKET) && method === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": req.headers().origin ?? "*", "access-control-allow-methods": "POST, PUT", "access-control-allow-headers": "*" } });
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
      if (url.startsWith(DRY_BUCKET)) return route.fulfill({ status: 404, body: "" });
      if (CARRIES.test(decode(u.search)) || CARRIES.test(decode(u.pathname).replace(new RegExp(`\\b${b.lastName}\\b`, "gi"), ""))) { note("read_with_answers"); return route.abort("blockedbyclient"); }
      return route.continue();
    }
    if (ALLOW.some((re) => re.test(url))) return route.continue();
    const stub = STUBS.find((s) => s.url.test(url.split("?")[0]));
    if (stub) { note("stubbed"); return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(stub.json) }); }
    let body = "";
    try { body = req.postData() ?? ""; } catch { /* binary */ }
    const up = UPLOADS.find((x) => x.url.test(url) && (!x.method || x.method.test(method)));
    if (up) {
      const r = up.reply({ url: u, body });
      note("stubbed", { bytes: body.length, multipart: true, op: up.name });
      const origin = req.headers().origin;
      return route.fulfill({ status: r.status, contentType: r.contentType, body: r.body ?? "", headers: { ...(origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", "access-control-expose-headers": "ETag, Location" } : {}), ...(r.headers ?? {}) } });
    }
    let nav = false;
    try { nav = req.isNavigationRequest() && req.frame() === req.frame().page().mainFrame(); } catch { /* a worker's request */ }
    if (nav && HANDOFF.test(u.hostname) && !CARRIES.test(body) && !CARRIES.test(decode(body)) && !(run?.blocked.some((x) => x.kind === "write" && x.carries))) { note("handoff"); return route.continue(); }
    const op = /[?&](?:op|operationName)=([\w.-]+)/.exec(u.search)?.[1] ?? (/"operationName"\s*:\s*"([\w.-]+)"/.exec(body.slice(0, 400))?.[1]);
    note("write", { bytes: body.length || Number(req.headers()["content-length"]) || 0, carries: CARRIES.test(body) || CARRIES.test(decode(body)), multipart: /multipart\/form-data/i.test(req.headers()["content-type"] || ""), nav, op });
    if (TRACE && run) appendFileSync(join(OUT, "writes.log"), `\n##### ${run.id} ${run.job.source} ${method} ${url.slice(0, 300)}\n${JSON.stringify(Object.fromEntries(Object.entries(req.headers()).filter(([k]) => /^(content-type|accept|origin|x-)/.test(k))))}\n${body.slice(0, TRACE)}\n`);
    await route.abort("blockedbyclient");
    // A plain form post replaces the page: the extension's script goes with it and nothing more is heard from this tab.
    if (nav && run && !run.result) setTimeout(() => { if (w.current === run && !run.result) for (const p of w.pages) void p.close().catch(() => {}); }, 2500);
  };
}

/** What the page looks like at the end, read in the page. A string: tsx rewrites named functions passed to evaluate(). */
const LOOK = `(() => {
  const shown = (el) => !el.closest("[data-kestrel-ui]") && el.getClientRects().length > 0;
  const invalid = Array.from(document.querySelectorAll("input:invalid, select:invalid, textarea:invalid, [aria-invalid='true']")).filter(shown);
  const name = (el) => (el.getAttribute("aria-label") || el.getAttribute("name") || el.id || el.getAttribute("placeholder") || el.tagName).slice(0, 60);
  const errors = Array.from(document.querySelectorAll("[role='alert'], [class*='error' i], [class*='invalid' i], [id*='error' i]")).filter((e) => shown(e) && e.children.length < 4).map((e) => (e.innerText || "").replace(/\\s+/g, " ").trim()).filter((t) => t && t.length < 200);
  return {
    url: location.href, title: document.title.slice(0, 120), hidden: document.visibilityState !== "visible",
    invalid: invalid.slice(0, 12).map(name), errors: Array.from(new Set(errors)).slice(0, 10),
    text: (document.body ? document.body.innerText : "").replace(/\\s+/g, " ").slice(0, 300),
    controls: document.querySelectorAll("input:not([type='hidden']), textarea, select").length,
    getSubmit: document.documentElement.getAttribute("data-dryrun-get-submit"),
  };
})()`;

async function conclude(w: Worker, result: AutopilotResult | null, why = "") {
  const run = w.current;
  if (!run || run.result !== undefined) return;
  run.result = result;
  run.endedAt = Date.now();
  const open = w.pages.filter((p) => !p.isClosed());
  const page = open.find((p) => result?.url && p.url().split("#")[0] === result.url.split("#")[0]) ?? open.at(-1);
  if (page) {
    // The form may sit in a frame of the page; the frame that reported is the one to read.
    const frame = page.frames().find((f) => result?.url && f.url().split("#")[0] === result.url.split("#")[0]) ?? page.mainFrame();
    const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]).catch(() => null);
    run.page = (await within(frame.evaluate(LOOK), 4000)) as Run["page"];
    const html = await within(frame.content(), 5000);
    if (html) writeFileSync(join(OUT, "pages", `${run.id}.html.gz`), gzipSync(html));
    const shot = await within(page.screenshot({ type: "jpeg", quality: 50 }), 6000);
    if (shot) writeFileSync(join(OUT, "pages", `${run.id}.jpg`), shot);
  }
  if (why) run.harness = why;
  Object.assign(run, verdictOf(run));
  runs.push(run);
  appendFileSync(join(OUT, "runs.jsonl"), `${JSON.stringify(run)}\n`);
  finished++;
  const secs = ((run.endedAt - run.startedAt) / 1000).toFixed(0);
  say(`${String(finished).padStart(4)}/${queue.length} ${run.job.source.padEnd(15)} ${run.verdict.padEnd(18)} ${secs.padStart(3)}s  ${run.job.company.slice(0, 22).padEnd(22)} ${run.job.title.slice(0, 44).padEnd(44)} ${run.detail.slice(0, 110)}`);
  w.current = undefined;
  for (const p of open) void p.close().catch(() => {});
}

const start = (w: Worker) => w.app!.evaluate(() => window.postMessage({ source: "kestrel-app", type: "autopilot", action: "start" }, location.origin)).catch(() => {});

async function launch(w: Worker) {
  const dist = process.env.KESTREL_E2E_DIST || here("../dist-e2e");
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "kestrel-dry-")), {
    channel: "chromium", headless: !HEADED, viewport: { width: 1360, height: 900 }, locale: "en-US", timezoneId: "America/Los_Angeles",
    serviceWorkers: "block", // pages may not register one (a worker's requests would pass the guard unseen); the extension's own is not a page's
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  });
  w.context = context;
  await context.route("**/*", guard(w));
  await context.routeWebSocket(/.*/, (ws) => {
    ws.connectToServer();
    ws.onMessage(() => { w.current?.blocked.push({ t: Date.now(), kind: "socket", method: "WS", host: new URL(ws.url()).hostname, path: "", type: "websocket" }); });
  });
  await context.addInitScript(GUARD);
  context.on("page", (p) => {
    if (p === w.app) return;
    w.pages.push(p);
    const run = w.current;
    if (!run) return;
    runOf.set(p, run);
    if (TRACE) {
      p.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") appendFileSync(join(OUT, "console.log"), `${run.id} ${m.type()} ${m.text().slice(0, 500)}\n`); });
      p.on("pageerror", (e) => appendFileSync(join(OUT, "console.log"), `${run.id} pageerror ${String(e).slice(0, 500)}\n`));
    }
  });
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await sw.evaluate(async ({ port, email, token }) => {
    await chrome.storage.local.set({ auth: { token, apiBase: `http://localhost:${port}`, email } });
  }, { port: PORT, email: profile.basics.email, token: w.token });
  w.app = await context.newPage();
  await w.app.goto(`http://localhost:${PORT}/`);
  await w.app.waitForTimeout(800); // the bridge script attaches at document_idle
  await start(w);
}

await Promise.all(workers.map((w) => launch(w)));

// ---- 4. wait, and keep the queue moving ---------------------------------------------------------------

const done = () => finished >= queue.length || (handed >= queue.length && workers.every((w) => !w.current));
let lastStats = Date.now();
while (!done()) {
  await new Promise((r) => setTimeout(r, 2000));
  for (const w of workers) {
    // The extension's own watchdog ends a run after four minutes. If even that is not heard, move on.
    // (Closing its tab makes the extension take the next one; if it does not, the branch below starts it again.)
    if (w.current && Date.now() - w.started > RUN_LIMIT_MS) await conclude(w, null, "The extension never reported on this run");
    // A worker that was told the queue is empty while others still held runs has nothing more to do; one that
    // went quiet between runs (its service worker restarted) is started again.
    else if (!w.current && !w.idle && handed < queue.length && Date.now() - w.started > 90_000 && Date.now() - (runs.filter((r) => r.worker === w.n).at(-1)?.endedAt ?? 0) > 60_000) { w.started = Date.now(); await start(w); }
  }
  if (Date.now() - lastStats > 5 * 60_000) { lastStats = Date.now(); say(`  … ${finished}/${queue.length} after ${((Date.now() - t0) / 60_000).toFixed(0)} min`); }
}
for (const w of workers) await w.context?.close().catch(() => {});
server.close();
console.log(report(OUT, runs, discovery));
process.exit(0);
