import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium, type BrowserContext, type Frame, type Page } from "playwright";
import { PORT, here, startApi } from "./harness";
import { profile } from "../test/profile";

/**
 * A supervised pass on a form that sits behind a sign-in (Workday, iCIMS, Oracle, Taleo,
 * SuccessFactors, ADP, UKG…), with the fictional test profile.
 *
 *   npm run supervise -- <name> <url> [<url> …]
 *
 * Several postings can be given at once, on different systems: each opens in its own tab of the one
 * window, so a person can get through every sign-in in one sitting and leave. Reports and captures
 * are then named after the system ("icims-report-1.json"), and a command is aimed at one tab by
 * writing the system first ("icims: probe Country").
 *
 * Opens a real, visible Chromium with the built extension and a browser profile kept under
 * .profiles/<name>. A person signs in (or creates the account), ticks any consent and deals with any
 * CAPTCHA in that window: nothing here types a password, accepts terms or presses Submit.
 *
 * From the first form page on, the extension does the work exactly as it would for a candidate: this
 * script presses "Autofill this step" once, and the extension fills each step as it appears. This
 * script only watches: every report the extension produces is printed here and written to
 * e2e/captures/<name>/run.log and step-N.json, and each step's markup is saved beside them for
 * cutting fixtures. A sign-in, account or consent page is left completely alone: nothing is filled
 * there and nothing of it is saved.
 *
 *   ADVANCE=1   leave on the extension's "Press Next for me when a step is complete" (never Submit).
 *               Each press saves that step as a draft on the employer's site, under the account
 *               that signed in — use a throwaway account. Without it, Next is the person's to press.
 *   ACKNOWLEDGE=1  the fictional candidate lets Kestrel tick acknowledgements ("I agree to the terms")
 *               on the form. Only when the person whose account it is has asked for that.
 *   NO_RESUME=1 do not attach the placeholder resume
 *   MINUTES=30  how long to keep watching (default 30)
 *
 * While it runs, a line written to e2e/captures/<name>/cmd is carried out in the open window, so an
 * engine fix can be tried without signing in again. (The extension itself cannot be swapped in place:
 * reloading one that was loaded from the command line leaves it switched off. A new extension build
 * means a new run, and a new sign-in.)
 *   engine          rebuild the engine from the source on disk and put it in the page
 *   run             fill this step with that engine (not the extension), and report
 *   fill            press the panel's fill button
 *   next            press the form's own Next / Save and Continue (never Submit)
 *   back            press the form's own Back / Previous
 *   choose <label> = <option>   set one dropdown or radio question to the named option (to put right
 *                   an answer a run got wrong before it was fixed)
 *   reloadpage      reload the page: a step that was filled but not saved starts again empty
 *   dump            save the page's markup and a screenshot now
 *   probe <label>   open the dropdown of the field whose label matches, save what it shows, close it
 *   quit            stop watching and close the window
 *
 * Unlike the live smoke test, requests are NOT blocked here: a signed-in wizard cannot move
 * without saving. What is typed is the fictional candidate, never a real person's details.
 */
const [name, ...urls] = process.argv.slice(2);
const url = urls[0];
if (!name || !url) { console.error("usage: npm run supervise -- <name> <url> [<url> …]"); process.exit(2); }
const many = urls.length > 1;
const MINUTES = Number(process.env.MINUTES) || 30;
const ADVANCE = process.env.ADVANCE === "1";
const captures = here(`./captures/${name.replace(/[^\w.-]/g, "_")}`);
mkdirSync(captures, { recursive: true });
const say = (line: string) => { console.log(line); appendFileSync(join(captures, "run.log"), `${line}\n`); };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
say(`\n===== ${new Date().toISOString()} · ${name} · ${urls.join(" · ")}${ADVANCE ? " · ADVANCE=1" : ""}`);

// The rendered DOM of a frame, open shadow roots included. A string on purpose: tsx rewrites named
// functions in a callback passed to evaluate() (see HANDOVER.md).
const SERIALIZE = `(() => {
  const ser = (node) => {
    if (node.nodeType === 3) return node.textContent.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
    if (node.nodeType !== 1 || node.hasAttribute("data-kestrel-ui")) return "";
    const tag = node.tagName.toLowerCase();
    if (/^(script|style|noscript|svg|link)$/.test(tag)) return "";
    // Frameworks mirror what was typed into the value attribute (React does), so it goes too. The value of
    // a radio, checkbox or button is part of the form's structure and stays.
    const typed = (tag === "input" && !/^(radio|checkbox|button|submit|reset)$/.test(node.type)) || tag === "textarea";
    const attrs = Array.from(node.attributes).filter((a) => !a.name.startsWith("data-kestrel") && !(typed && a.name === "value")).map((a) => " " + a.name + '="' + a.value.replace(/"/g, "&quot;") + '"').join("");
    let inner = node.shadowRoot ? '<template shadowrootmode="open">' + Array.from(node.shadowRoot.childNodes).map(ser).join("") + "</template>" : "";
    inner += Array.from(node.childNodes).map(ser).join("");
    // Typed values are left out: a capture is for structure, and passwords must never land on disk.
    if (tag === "textarea") return "<textarea" + attrs + "></textarea>";
    return /^(input|br|img|hr|meta)$/.test(tag) ? "<" + tag + attrs + ">" : "<" + tag + attrs + ">" + inner + "</" + tag + ">";
  };
  return "<!doctype html>" + ser(document.documentElement);
})()`;

const { server } = startApi();
const dist = here("../dist-e2e");
const profileDir = here(`../.profiles/${name.replace(/[^\w.-]/g, "_")}`);
// The browser's own password manager puts a window-wide "Change your password" warning over the page
// when a password is on a breach list, and while that is up no click reaches the form. Nothing here
// wants the browser to save or check passwords, so that is switched off in the profile before it starts.
{
  const prefsFile = join(profileDir, "Default", "Preferences");
  mkdirSync(join(profileDir, "Default"), { recursive: true });
  let prefs: Record<string, unknown> = {};
  try { if (existsSync(prefsFile)) prefs = JSON.parse(readFileSync(prefsFile, "utf8")); } catch { /* start from empty */ }
  prefs.credentials_enable_service = false;
  prefs.profile = { ...((prefs.profile as object) ?? {}), password_manager_enabled: false, password_manager_leak_detection: false };
  writeFileSync(prefsFile, JSON.stringify(prefs));
}
const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
  channel: "chromium", headless: false, viewport: null, locale: "en-US",
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--start-maximized"],
});
// Reports reach this script through the tab's session storage (see TRACE in src/content/index.ts).
await context.addInitScript((advance) => {
  try {
    sessionStorage.setItem("kestrel:debug", "1");
    if (sessionStorage.getItem("kestrel:continuous") === null) sessionStorage.setItem("kestrel:continuous", "1");
    sessionStorage.setItem("kestrel:advance", advance ? "1" : "0");
  } catch { /* storage blocked in this frame */ }
}, ADVANCE);
const connect = async () => {
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await sw.evaluate(async ({ port, email }) => { await chrome.storage.local.set({ auth: { token: "test-token", apiBase: `http://localhost:${port}`, email } }); }, { port: PORT, email: profile.basics.email });
  return sw;
};
await connect();

// Every tab except the stand-in Kestrel app (its practice forms count as a site, for trying this script out).
const sitePages = () => context.pages().filter((p) => !p.isClosed() && /^https?:/.test(p.url()) && (!p.url().startsWith(`http://localhost:${PORT}`) || p.url().includes("/practice/")));

for (const [n, u] of urls.entries()) {
  const tab = (n === 0 && context.pages().find((p) => p.url() === "about:blank")) || (await context.newPage());
  await tab.goto(u, { waitUntil: "domcontentloaded", timeout: 90_000 }).catch((e) => say(`could not open ${u}: ${(e as Error).message.split("\n")[0]}`));
}
say(`\nA browser window is open at ${urls.join("\n and ")}\nSign in there (or create the account) and get to the application form. Kestrel takes over from the first form page.\n${ADVANCE ? "ADVANCE=1: the extension presses Next when a step is complete; Submit never is.\n" : "Press Next yourself after each step; Submit is yours alone.\n"}`);

// The engine, for what this script asks of the page itself: is this a sign-in page, what does a dropdown
// hold, and (the "engine" and "run" commands) how would the engine as it is on disk right now fill this step.
const bundle = async () => (await build({ entryPoints: [here("../src/engine/debug.ts")], bundle: true, format: "iife", globalName: "K", write: false })).outputFiles[0].text;
let engine = await bundle();
let engineNo = 1;
async function withEngine(frame: Frame): Promise<boolean> {
  try {
    if ((await frame.evaluate("window.__kestrelEngine || 0")) !== engineNo) {
      await frame.evaluate("window.__name = (f) => f"); // tsx wraps named functions; see HANDOVER.md
      await frame.evaluate(engine + `\n;window.K = K; window.__kestrelEngine = ${engineNo};`); // evaluate() is not subject to the page CSP
    }
    return true;
  } catch { return false; }
}
async function gateOn(frame: Frame): Promise<string | null> {
  if (!(await withEngine(frame))) return null;
  return (await frame.evaluate("(() => { const g = K.detectGate(document, K.detectAts(location, document).id); return g && g.kind !== 'password' ? g.kind : null; })()").catch(() => null)) as string | null;
}

interface Hit { page: Page; frame: Frame }
/** In each tab, the frame Kestrel put its panel in: that is where the form is. */
async function findPanels(): Promise<Hit[]> {
  const hits: Hit[] = [];
  for (const page of sitePages()) for (const frame of page.frames()) {
    if (await frame.locator("[data-testid='kestrel-tab'], [data-testid='kestrel-fill']").count().catch(() => 0)) { hits.push({ page, frame }); break; }
  }
  return hits;
}

/** What this script remembers about one tab. */
interface Tab { key: string; seen: Set<string>; read: number; steps: number; reports: number; gateSaid: string }
const tabs = new Map<Page, Tab>();
function tabOf(page: Page): Tab {
  let t = tabs.get(page);
  if (!t) { t = { key: new URL(page.url()).hostname.split(".").slice(-2, -1)[0] || "tab", seen: new Set(), read: 0, steps: 0, reports: 0, gateSaid: "" }; tabs.set(page, t); }
  return t;
}
/** "icims-" before a file's name and "[icims] " before a line, when there is more than one tab to tell apart. */
const filePrefix = (t: Tab) => (many ? `${t.key}-` : "");
const linePrefix = (t: Tab) => (many ? `[${t.key}] ` : "");

/** Enough to tell one step of a wizard from the next: where we are and which fields are on screen. */
const signature = (frame: Frame) => frame.evaluate(`location.pathname + "|" + (document.querySelector("[data-automation-id='progressBarActiveStep']")?.textContent || "") + "|" + Array.from(document.querySelectorAll("input:not([type=hidden]), select, textarea")).filter((e) => e.getClientRects().length).slice(0, 14).map((e) => e.name || e.id || e.getAttribute("data-automation-id") || e.type).join(",")`).catch(() => "") as Promise<string>;

async function capture(page: Page, base: string): Promise<void> {
  let n = 0;
  for (const f of page.frames()) {
    const html = (await f.evaluate(SERIALIZE).catch(() => "")) as string;
    if (html.length > 2000) writeFileSync(join(captures, `${base}${n ? `.frame${n}` : ""}.html`), `<!-- ${f.url().split("?")[0]} · captured ${new Date().toISOString().slice(0, 10)} · values removed -->\n${html}`);
    n++;
  }
  await page.screenshot({ path: join(captures, `${base}.png`), fullPage: true }).catch(() => {});
}

async function pressFill(frame: Frame): Promise<void> {
  if (await frame.getByTestId("kestrel-tab").count()) await frame.getByTestId("kestrel-tab").click({ timeout: 10_000 });
  await frame.getByTestId("kestrel-fill").filter({ hasNotText: "Filling" }).click({ timeout: 60_000 });
}

interface Entry { at: number; event: string; step?: string | null; stats?: Record<string, number>; items?: Array<{ label: string; status: string; key: string; kind: string; required: boolean; value?: string; suggestion?: string; reason?: string; options?: string[] }>; notes?: Array<{ control: string; reason: string; options: string[]; popups: string[] }>; [k: string]: unknown }
let reports = 0;
function tell(e: Entry, t: Tab): void {
  if (e.event === "fill" && e.items && e.stats) {
    reports++;
    t.reports++;
    const s = e.stats;
    say(`\n### ${linePrefix(t)}report ${t.reports}: ${e.step ? `step "${e.step}"` : "this page"}${e.gate ? ` · gate: ${e.gate}` : ""}\n${s.filled + s.kept}/${s.total} filled · ${s.needsYou} need you · ${s.suggested} suggested · ${s.unanswered} unanswered · ${s.failed} failed`);
    for (const i of e.items) say(`  ${i.status.padEnd(10)} ${(i.label + (i.required ? "*" : "")).slice(0, 70).padEnd(70)} ${String(i.value ?? i.suggestion ?? i.reason ?? "").replace(/\s+/g, " ").slice(0, 80)}${i.status !== "filled" && i.status !== "kept" && i.options?.length ? `\n             offered: ${i.options.slice(0, 14).join(" | ")}` : ""}`);
    writeFileSync(join(captures, `${filePrefix(t)}report-${t.reports}.json`), JSON.stringify(e, null, 1));
  } else if (e.event === "waiting") say(`  → the extension stopped on "${e.step}": ${(e.labels as string[]).length} required answer(s) are a person's: ${(e.labels as string[]).map((l) => l.slice(0, 50)).join("; ")}`);
  else if (e.event === "advance") say(`  → the extension pressed Next on "${e.step}": ${e.moved ? `now on "${e.to}"` : `the form stayed${e.errors ? ` — ${String(e.errors).slice(0, 200)}` : ""}`}`);
  else if (e.event === "last-step") say(`  → nothing to press on "${e.step}" (${e.button === "submit" ? "the next button is Submit, which is never pressed" : "no Next button"})`);
}

/** One line in captures/<name>/cmd is carried out in the open window. */
let probes = 0;
async function command(line: string, hits: Hit[]): Promise<"quit" | void> {
  say(`\n> ${line.trim()}`);
  // "icims: probe Country" is for the tab on that system; without a name, the first tab with a form.
  const aimed = /^([\w-]+):\s+(.*)$/s.exec(line.trim());
  const hit = (aimed ? hits.find((h) => tabOf(h.page).key === aimed[1]) : hits[0]) ?? null;
  if (aimed && !hit) return say(`  no tab called "${aimed[1]}" has a form open (tabs: ${hits.map((h) => tabOf(h.page).key).join(", ") || "none"})`);
  const [verb, ...rest] = (aimed ? aimed[2] : line).trim().split(/\s+/);
  const arg = rest.join(" ");
  if (verb === "quit") return "quit";
  if (verb === "engine") { engine = await bundle(); engineNo++; return say(`  engine rebuilt from source (${Math.round(engine.length / 1024)} kB)`); }
  if (!hit) return say("  no form page to act on");
  const { page, frame } = hit;
  const t = tabOf(page);
  if (verb === "fill") { await pressFill(frame).catch((e) => say(`  could not: ${(e as Error).message.split("\n")[0]}`)); return; }
  if (verb === "run") {
    if (!(await withEngine(frame))) return say("  the page would not take the engine");
    const e = (await frame.evaluate(`(async () => {
      const notes = [];
      K.setTracer((n) => notes.push(n));
      const r = await K.runAutofill({ doc: document, profile: K.profile, answers: K.answers });
      K.setTracer(null);
      return { at: Date.now(), event: "fill", step: r.step, stats: r.stats, notes, items: r.items.map((i) => ({ label: i.label, status: i.status, key: i.key, kind: i.kind, required: i.required, value: i.value, suggestion: i.suggestion, reason: i.reason, options: i.options && i.options.slice(0, 40) })) };
    })()`).catch((err) => ({ at: Date.now(), event: "error", error: (err as Error).message.split("\n")[0] }))) as Entry;
    if (e.event === "error") return say(`  the engine threw: ${e.error}`);
    return tell(e, t);
  }
  if (verb === "reloadpage") { await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {}); t.seen.clear(); return say("  page reloaded (what was not saved on this step is gone)"); }
  if (verb === "dump") { const base = `dump-${Date.now()}`; await capture(page, base); return say(`  saved ${base}.html / .png`); }
  if (verb === "next") {
    if (!(await withEngine(frame))) return say("  the page would not take the engine");
    const r = await frame.evaluate("(() => { const b = K.findAdvanceButton(document); if (!b) return 'no button'; if (b.kind !== 'next') return 'the button is ' + b.kind + ': not pressed'; K.dom.click(b.el); return 'pressed'; })()").catch((e) => (e as Error).message.split("\n")[0]);
    return say(`  ${r}`);
  }
  if (verb === "back") {
    const r = await frame.evaluate(`(() => { const b = Array.from(document.querySelectorAll("[data-automation-id='pageFooterBackButton'], button, [role='button']")).find((x) => x.getClientRects().length && (x.getAttribute("data-automation-id") === "pageFooterBackButton" || /^(back|previous)$/i.test((x.innerText || "").trim()))); if (!b) return "no Back button"; b.click(); return "pressed"; })()`).catch((e) => (e as Error).message.split("\n")[0]);
    return say(`  ${r}`);
  }
  if (verb === "choose") {
    if (!(await withEngine(frame))) return say("  the page would not take the engine");
    const [label, option] = arg.split(/\s*=\s*/);
    const r = await frame.evaluate(`(async (re, want) => {
      const f = K.discoverFields(document).find((x) => new RegExp(re, "i").test(x.label));
      if (!f) return "no field matches";
      const was = K.readValue(f);
      const w = await K.writeChoice(f, "custom", want);
      return w.ok ? 'was "' + was + '", now "' + w.shown + '"' : "could not: " + w.reason + (w.options ? " (offered: " + w.options.join(" | ") + ")" : "");
    })(${JSON.stringify(label)}, ${JSON.stringify(option ?? "")})`).catch((e) => (e as Error).message.split("\n")[0]);
    return say(`  ${r}`);
  }
  if (verb === "probe") {
    if (!(await withEngine(frame))) return say("  the page would not take the engine");
    // Opens the field's list the way the drivers do, records what is on screen, and closes it. Chooses nothing.
    const out = await frame.evaluate(`(async (re) => {
      const f = K.discoverFields(document).find((x) => new RegExp(re, "i").test(x.label));
      if (!f) return { error: "no field matches", labels: K.discoverFields(document).map((x) => x.kind + ": " + x.label) };
      const el = f.kind === "multiselect" ? f.members[0] : f.el;
      const before = document.querySelectorAll("*").length;
      K.dom.focus(el); K.dom.click(el);
      if (f.kind === "multiselect") { const icon = f.el.querySelector("[data-automation-id='promptIcon']"); if (icon) K.dom.click(icon); }
      await new Promise((r) => setTimeout(r, 1800));
      const vis = (e) => e.getClientRects().length > 0;
      const rows = Array.from(document.querySelectorAll("[role='option'], [data-automation-id='promptOption'], [data-automation-id='promptLeafNode'], [data-automation-id='menuItem'], [role='menuitem'], [role='radio']")).filter(vis);
      const pops = Array.from(document.querySelectorAll("[role='listbox'], [role='dialog'], [data-automation-widget='wd-popup'], [data-automation-id*='popup' i], [data-automation-id*='prompt' i], [data-automation-activepopup]")).filter(vis);
      const out = { label: f.label, kind: f.kind, control: (f.el.closest("[data-automation-id^='formField-']") || f.el).outerHTML.slice(0, 4000), grew: document.querySelectorAll("*").length - before, active: document.activeElement && document.activeElement.outerHTML.slice(0, 300), options: rows.map((o) => (o.innerText || "").replace(/\\s+/g, " ").trim()).slice(0, 80), rows: rows.slice(0, 6).map((o) => o.outerHTML.slice(0, 700)), popups: pops.map((p) => p.outerHTML.slice(0, 7000)) };
      K.dom.press(el, "Escape");
      return out;
    })(${JSON.stringify(arg)})`).catch((e) => ({ error: (e as Error).message.split("\n")[0] }));
    const file = `${filePrefix(t)}probe-${++probes}.json`;
    writeFileSync(join(captures, file), JSON.stringify(out, null, 1));
    const o = out as { error?: string; kind?: string; options?: string[] };
    return say(o.error ? `  ${o.error} (see ${file})` : `  ${o.kind}: ${o.options?.length ?? 0} option(s) on screen → ${file}\n  ${(o.options ?? []).slice(0, 30).join(" | ")}`);
  }
  say(`  unknown command "${verb}"`);
}

const end = Date.now() + MINUTES * 60_000;
let waitingSaid = false;
const cmdFile = join(captures, "cmd");
rmSync(cmdFile, { force: true });

/** One look at one tab: leave a gate alone, print what the extension has reported, save a new step, ask for its fill. */
async function visit({ page, frame }: Hit, othersBusy: boolean): Promise<void> {
  const t = tabOf(page);
  // Sign-in, account and consent pages are the person's: nothing is filled there and nothing of them is saved.
  const gate = await gateOn(frame);
  if (gate) {
    if (t.gateSaid !== gate) { say(`…${linePrefix(t)}this page is yours (${gate.replace("_", " ")}): nothing is filled or saved here`); t.gateSaid = gate; }
    return;
  }
  t.gateSaid = "";
  const ats = (await frame.evaluate("K.detectAts(location, document).id").catch(() => "")) as string;
  if (ats && ats !== "generic" && !t.key.startsWith(ats)) {
    // Two postings on the same system: "workday", "workday-2".
    const taken = [...tabs.values()].filter((o) => o !== t && o.key.startsWith(ats)).length;
    t.key = taken ? `${ats}-${taken + 1}` : ats;
  }

  // What the extension has reported since we last looked.
  const log = (await frame.evaluate("JSON.parse(sessionStorage.getItem('kestrel:log') || '[]')").catch(() => [])) as Entry[];
  if (log.length < t.read) t.read = 0;
  for (const e of log.slice(t.read)) tell(e, t);
  t.read = log.length;

  const sig = await signature(frame);
  if (!sig || t.seen.has(sig)) return;
  // Let the step finish rendering before judging it new.
  await page.waitForTimeout(1500);
  if ((await signature(frame)) !== sig) return;
  t.seen.add(sig);
  t.steps++;
  await capture(page, `${filePrefix(t)}step-${t.steps}`);
  say(`\n${linePrefix(t)}[page ${t.steps}] ${page.url().split("?")[0].slice(-90)} · saved ${filePrefix(t)}step-${t.steps}.html`);
  // The extension fills a new step by itself once it has been asked the first time. If it has not
  // started within a few seconds (the first form page; a page that was reloaded), ask for it —
  // unless another tab is in the middle of its own fill: one at a time.
  await page.waitForTimeout(3000);
  const busy = await frame.getByTestId("kestrel-fill").filter({ hasText: "Filling" }).count().catch(() => 0);
  const done = await frame.getByTestId("kestrel-stats").count().catch(() => 0);
  if (busy || done) return;
  if (othersBusy) { t.seen.delete(sig); t.steps--; return; }
  await pressFill(frame).catch((e) => say(`  could not ask for the fill: ${(e as Error).message.split("\n")[0]}`));
}

while (Date.now() < end && sitePages().length) {
  const hits = await findPanels();
  if (existsSync(cmdFile)) {
    const line = readFileSync(cmdFile, "utf8");
    rmSync(cmdFile, { force: true });
    try { if ((await command(line, hits)) === "quit") break; } catch (e) { say(`  command failed: ${(e as Error).message.split("\n")[0]}`); }
    continue;
  }
  if (!hits.length) {
    if (!waitingSaid) { say("…waiting for an application form (sign-in, consent and CAPTCHA are yours to do)"); waitingSaid = true; }
    await pause(1500);
    continue;
  }
  waitingSaid = false;
  const filling = await Promise.all(hits.map((h) => h.frame.getByTestId("kestrel-fill").filter({ hasText: "Filling" }).count().catch(() => 0)));
  for (const [n, hit] of hits.entries()) await visit(hit, filling.some((f, m) => f && m !== n)).catch((e) => say(`  ${linePrefix(tabOf(hit.page))}could not look at this tab: ${(e as Error).message.split("\n")[0]}`));
  await pause(1200);
}
const pagesSeen = [...tabs.values()].reduce((n, t) => n + t.steps, 0);
say(`\n${pagesSeen} page(s) seen, ${reports} report(s). Captures: ${captures}`);
await context.close().catch(() => {});
server.close();
