import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Frame, type Page } from "playwright";
import type { Bootstrap, DraftRequest, LogApplicationRequest, SaveAnswersRequest } from "@kestrel/shared";
import { answers, profile } from "../test/profile";

/**
 * End-to-end harness: real Chromium, the built extension loaded unpacked, and a
 * stand-in for the Kestrel API. Tests drive the panel the way a person would.
 */

/** KESTREL_E2E_PORT / KESTREL_E2E_DIST: a second copy of the suite can run beside a long one (a dry run holds the default port for an hour). */
export const PORT = Number(process.env.KESTREL_E2E_PORT) || 3999;
export const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

const MINI_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

export interface Recorded {
  saved: SaveAnswersRequest[];
  logged: LogApplicationRequest[];
  drafts: DraftRequest[];
  /** Autopilot: postings waiting to be handed to the extension, and what it reported about each. */
  queue: Array<{ id: string; url: string; title: string }>;
  results: Array<{ id: string; state: string; reason: string; stop?: string }>;
  /** Runs the extension put back in the queue (Stop, or an update mid-run): they go back to the front. */
  requeued: string[];
  /** Each request for the next posting: whether a kind was passed over or asked for alone, and what was handed out. */
  asked: Array<{ avoid: boolean; only: boolean; got: string | null }>;
  /** The stand-in mailbox the extension reads in e2e builds (KESTREL_MAIL_STUB=1) instead of Gmail. */
  mail: Array<{ id: string; receivedAt: number; from: string; subject: string; text: string; html: string }>;
  /** How often the extension looked in it. */
  mailReads: number;
  /** Employers' replies: the applications offered to match against, and the verdicts the extension sent. */
  refs: Array<{ id: string; company: string; title: string }>;
  outcomes: unknown[];
}

export function startApi(): { server: Server; recorded: Recorded } {
  const recorded: Recorded = { saved: [], logged: [], drafts: [], queue: [], results: [], requeued: [], asked: [], mail: [], mailReads: 0, refs: [], outcomes: [] };
  const handed = new Map<string, { id: string; url: string; title: string }>();
  // ACKNOWLEDGE=1: the fictional candidate has said, as a real one can under Profile → Standing answers,
  // that Kestrel may tick acknowledgements (a form's "I agree to the terms") for them.
  // ACCOUNT=1: …and, under Profile → Employer-site accounts, that it may create their account on an
  // employer's site and sign in to it. (Only ever used against the practice form.)
  const candidate = {
    ...profile,
    standing: process.env.ACKNOWLEDGE === "1" ? { ...profile.standing, acknowledge: "yes" as const } : profile.standing,
    account: process.env.ACCOUNT === "1" ? { ...profile.account, signIn: "yes" as const } : profile.account,
  };
  const boot: Bootstrap = {
    user: { email: profile.basics.email, name: "Maya Raman", plan: "free" },
    profile: candidate, answers,
    // NO_RESUME=1: skip the upload (on live pages an aborted upload request can leave the form in an error state).
    resume: process.env.NO_RESUME ? null : { id: "r1", filename: "Maya_Raman_Resume.pdf", mime: "application/pdf", size: MINI_PDF.length },
    ai: { enabled: true, draftsLeft: 10 },
  };
  const server = createServer((req, res) => {
    const send = (code: number, body: unknown, type = "application/json") => { res.writeHead(code, { "content-type": type }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
    const url = new URL(req.url || "/", `http://localhost:${PORT}`);
    if (url.pathname === "/practice/workday.html") {
      // ?xfo=1: the site says "never inside another page", as many do, so only the extension's frame rule lets it in.
      if (url.searchParams.get("xfo") === "1") res.setHeader("x-frame-options", "DENY"), res.setHeader("content-security-policy", "frame-ancestors 'none'");
      return send(200, readFileSync(here("../../web/public/practice/workday.html"), "utf8"), "text/html");
    }
    // The app's Autopilot page, as far as the extension can tell: it shows the application it is told to in a frame
    // (the web app's AutopilotWorkspace does the same), and keeps what it was told for the test to read.
    if (url.pathname === "/app/autopilot") return send(200, `<!doctype html><title>Autopilot · Kestrel test app</title><p id="note"></p><div id="slot"></div>
<script>
window.__frames = []; window.__status = []; window.__most = 0;
addEventListener("message", (ev) => {
  const m = ev.data; if (!m || m.source !== "kestrel-ext" || m.type !== "autopilot") return;
  const frames = m.frames || (m.frame ? [m.frame] : []);
  window.__status.push({ running: m.running, here: m.here, note: m.note, frame: m.frame || null, frames: frames.map((f) => f.runId), tabs: (m.tabs || []).map((t) => t.runId), away: !!m.away });
  document.getElementById("note").textContent = m.note || "";
  const slot = document.getElementById("slot");
  // As the app's page does: one frame per application, named for its run; the ones no longer listed go.
  for (const f of Array.from(slot.querySelectorAll("iframe"))) if (!frames.some((x) => x.runId === f.dataset.run)) f.remove();
  for (const fr of frames) {
    if (slot.querySelector('iframe[data-run="' + fr.runId + '"]')) continue;
    const i = document.createElement("iframe");
    i.dataset.run = fr.runId; i.name = "kestrel-run:" + fr.runId; i.src = fr.url; i.style.cssText = "width:1200px;height:800px;border:0";
    i.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups allow-modals");
    slot.appendChild(i); window.__frames.push(fr.runId);
  }
  window.__most = Math.max(window.__most, slot.querySelectorAll("iframe").length);
});
// As the app's page does on load: ask for the extension's state (after an update the extension reloads this page).
setTimeout(() => postMessage({ source: "kestrel-app", type: "ping" }, location.origin), 600);
</script>`, "text/html");
    if (!url.pathname.startsWith("/api/ext/") && url.pathname !== "/api/test/mail") return send(200, "<!doctype html><title>Kestrel test app</title><p>test app</p>", "text/html");
    if (req.headers.authorization !== "Bearer test-token") return send(401, { error: "unauthorized" });
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      switch (url.pathname) {
        case "/api/ext/bootstrap": return send(200, boot);
        case "/api/test/mail": recorded.mailReads++; return send(200, recorded.mail);
        case "/api/ext/resume": return send(200, { filename: boot.resume!.filename, mime: "application/pdf", base64: MINI_PDF.toString("base64") });
        case "/api/ext/draft":
          recorded.drafts.push(body);
          return send(200, { drafts: (body as DraftRequest).questions.map((q) => ({ id: q.id, answer: q.kind === "choice" ? "" : `DRAFT for: ${q.label}`, grounded: q.kind !== "choice" })), draftsLeft: 9 });
        case "/api/ext/answers": recorded.saved.push(body); return send(200, { saved: (body as SaveAnswersRequest).items.length });
        case "/api/ext/outcomes":
          if (req.method === "GET") return send(200, { refs: recorded.refs });
          recorded.outcomes.push(raw);
          return send(200, { recorded: (body as { events: unknown[] }).events.length, updated: 0 });
        case "/api/ext/applications": recorded.logged.push(body); return send(200, { id: "app_1" });
        case "/api/ext/autopilot/next": {
          // As the server does: postings of a kind whose lane is busy are passed over (`avoid`), or only that kind is taken (`only`).
          const { avoid = [], only = [] } = body as { avoid?: string[]; only?: string[] };
          const on = (u: string, list: string[]) => { const h = new URL(u).hostname; return list.some((x) => h === x || h.endsWith(`.${x}`)); };
          const at = recorded.queue.findIndex((r) => (!avoid.length || !on(r.url, avoid)) && (!only.length || on(r.url, only)));
          const next = at >= 0 ? recorded.queue.splice(at, 1)[0] : undefined;
          recorded.asked.push({ avoid: avoid.length > 0, only: only.length > 0, got: next?.id ?? null });
          if (next) handed.set(next.id, next);
          const settings = { mode: "review", dailyCap: 100, acceptConsent: true, autoDraft: true };
          return send(200, next ? { run: { id: next.id, url: next.url, title: next.title, company: "Acme", jobId: next.id }, settings } : { run: null, reason: recorded.queue.length ? "Nothing for this lane yet" : "Queue is empty", waiting: recorded.queue.length > 0 || undefined, settings });
        }
        default: {
          const run = /^\/api\/ext\/autopilot\/([\w-]+)$/.exec(url.pathname);
          if (run && body.state === "queued") { recorded.requeued.push(run[1]); const r = handed.get(run[1]); if (r) recorded.queue.unshift(r); return send(200, { ok: true }); }
          if (run) { recorded.results.push({ id: run[1], state: body.state, reason: body.reason ?? "", stop: body.stop }); return send(200, { ok: true }); }
          return send(404, { error: "not found" });
        }
      }
    });
  });
  server.listen(PORT, "127.0.0.1");
  return { server, recorded };
}

/**
 * `advance: true` leaves on the extension's own "press Next when a step is complete". Everything else
 * runs with it off, so no test presses Next (and saves a step on someone's site) unless it says so.
 */
export async function launch(opts: { advance?: boolean; fillOnOpen?: boolean } = {}): Promise<BrowserContext> {
  const dist = process.env.KESTREL_E2E_DIST || here("../dist-e2e"); // built for the stand-in API on PORT; see the e2e:* scripts
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "kestrel-e2e-")), {
    channel: "chromium", // full Chromium: its headless mode can load extensions
    // KESTREL_CHROMIUM: a Chromium already on the machine, when Playwright's own build is not installed.
    ...(process.env.KESTREL_CHROMIUM ? { executablePath: process.env.KESTREL_CHROMIUM } : {}),
    headless: process.env.HEADED !== "1",
    viewport: { width: 1360, height: 900 },
    // Several systems word their labels and pick their defaults (phone prefix) from the browser's locale.
    locale: "en-US", timezoneId: "America/Los_Angeles",
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  });
  if (!opts.advance) await context.addInitScript(() => { try { sessionStorage.setItem("kestrel:advance", "0"); } catch { /* storage blocked in this frame */ } });
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  // Tests open the panel and press Fill themselves, unless they are testing filling on open.
  await sw.evaluate(async ({ port, email, fillOnOpen }) => {
    await chrome.storage.local.set({ auth: { token: "test-token", apiBase: `http://localhost:${port}`, email }, fillOnOpenOff: !fillOnOpen });
  }, { port: PORT, email: profile.basics.email, fillOnOpen: !!opts.fillOnOpen });
  return context;
}

/** A page, or the frame inside it that holds the form (iCIMS and embedded boards render theirs in an iframe). */
export type Surface = Page | Frame;

/** The frame Kestrel mounted its panel in: wherever the application form is. */
export async function panelFrame(page: Page, timeout = 45_000): Promise<Frame> {
  const end = Date.now() + timeout;
  for (;;) {
    for (const f of page.frames()) {
      if (await f.locator("[data-testid='kestrel-tab'], [data-testid='kestrel-fill']").count().catch(() => 0)) return f;
    }
    if (Date.now() > end) throw new Error("The Kestrel panel did not appear in any frame of this page");
    await page.waitForTimeout(300);
  }
}

/** Opens the panel and runs autofill; resolves when the report is on screen. */
export async function autofill(page: Surface): Promise<void> {
  await page.getByTestId("kestrel-tab").click({ timeout: 30_000 });
  // The profile is fetched through the service worker, which can take a while to wake on a busy machine.
  await page.getByTestId("kestrel-fill").click({ timeout: 90_000 });
  await reportReady(page);
}

export async function reportReady(page: Surface, step?: string): Promise<void> {
  // On a wizard, first wait for the panel to notice the new step (it clears the old report when it does).
  if (step) await page.locator(".sub", { hasText: `Step: ${step}` }).waitFor({ timeout: 30_000 });
  await page.getByTestId("kestrel-stats").waitFor({ timeout: 120_000 });
  await page.getByTestId("kestrel-fill").filter({ hasNotText: "Filling" }).waitFor({ timeout: 120_000 });
}

export interface PanelItem { status: string; label: string; detail: string }

export async function readPanel(page: Surface): Promise<PanelItem[]> {
  // Collapsed <details> still hold their items in the DOM.
  return page.locator(".item").evaluateAll((els) =>
    els.map((el) => ({
      status: el.className.replace("item", "").trim(),
      label: (el.querySelector(".q")?.textContent || "").trim(),
      detail: (el.querySelector(".val, .why, .sugg")?.textContent || "").trim(),
    })),
  );
}

let failures = 0;
export function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failures++;
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${ok || !detail ? "" : `\n      ${detail}`}`);
}
export const eq = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
export const failed = () => failures;
