import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type BrowserContext, type Frame, type Page } from "playwright";
import { PORT, here, readPanel, startApi } from "./harness";
import { profile } from "../test/profile";

/**
 * A supervised pass on a form that sits behind a sign-in (Workday, iCIMS, Oracle, Taleo,
 * SuccessFactors, ADP, UKG…), with the fictional test profile.
 *
 *   npm run supervise -- <name> <url>
 *
 * Opens a real, visible Chromium with the built extension and a browser profile kept under
 * .profiles/<name>, so a sign-in done once is remembered on the next run. A person signs in (or
 * creates the account), ticks any consent and deals with any CAPTCHA in that window: this script
 * never types a password, never accepts terms and never presses Submit. Everything else happens
 * by itself as the form moves forward: each step is filled, read back and reported here, and its
 * markup is saved under e2e/captures/<name>/ for cutting fixtures.
 *
 *   ADVANCE=1   also press Next / Save and Continue when a step has nothing left for a person
 *               (still never Submit). Each press saves that step as a draft on the employer's
 *               site, under the account that signed in — use a throwaway account.
 *   NO_RESUME=1 do not attach the placeholder resume
 *   MINUTES=30  how long to keep watching (default 30)
 *
 * Unlike the live smoke test, requests are NOT blocked here: a signed-in wizard cannot move
 * without saving. What is typed is the fictional candidate, never a real person's details.
 */
const [name, url] = process.argv.slice(2);
if (!name || !url) { console.error("usage: npm run supervise -- <name> <url>"); process.exit(2); }
const MINUTES = Number(process.env.MINUTES) || 30;
const ADVANCE = process.env.ADVANCE === "1";
const captures = here(`./captures/${name.replace(/[^\w.-]/g, "_")}`);
mkdirSync(captures, { recursive: true });

// The rendered DOM of a frame, open shadow roots included. A string on purpose: tsx rewrites named
// functions in a callback passed to evaluate() (see HANDOVER.md).
const SERIALIZE = `(() => {
  const ser = (node) => {
    if (node.nodeType === 3) return node.textContent.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
    if (node.nodeType !== 1 || node.hasAttribute("data-kestrel-ui")) return "";
    const tag = node.tagName.toLowerCase();
    if (/^(script|style|noscript|svg|link)$/.test(tag)) return "";
    const attrs = Array.from(node.attributes).filter((a) => !a.name.startsWith("data-kestrel")).map((a) => " " + a.name + '="' + a.value.replace(/"/g, "&quot;") + '"').join("");
    let inner = node.shadowRoot ? '<template shadowrootmode="open">' + Array.from(node.shadowRoot.childNodes).map(ser).join("") + "</template>" : "";
    inner += Array.from(node.childNodes).map(ser).join("");
    // Typed values are left out: a capture is for structure, and passwords must never land on disk.
    return /^(input|br|img|hr|meta)$/.test(tag) ? "<" + tag + attrs + ">" : "<" + tag + attrs + ">" + inner + "</" + tag + ">";
  };
  return "<!doctype html>" + ser(document.documentElement);
})()`;

const { server } = startApi();
const dist = here("../dist-e2e");
const context: BrowserContext = await chromium.launchPersistentContext(here(`../.profiles/${name.replace(/[^\w.-]/g, "_")}`), {
  channel: "chromium", headless: false, viewport: null, locale: "en-US",
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--start-maximized"],
});
const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
await sw.evaluate(async ({ port, email }) => { await chrome.storage.local.set({ auth: { token: "test-token", apiBase: `http://localhost:${port}`, email } }); }, { port: PORT, email: profile.basics.email });

const first = context.pages().find((p) => p.url() === "about:blank") ?? (await context.newPage());
await first.goto(url, { waitUntil: "domcontentloaded", timeout: 90_000 }).catch((e) => console.log(`could not open ${url}: ${(e as Error).message.split("\n")[0]}`));
console.log(`\nA browser window is open at ${url}\nSign in there (or create the account) and get to the application form. Kestrel takes over from the first form page.\n${ADVANCE ? "ADVANCE=1: Next will be pressed for you when a step is complete; Submit never is.\n" : "Press Next yourself after each step; Submit is yours alone.\n"}`);

// Every tab except the stand-in Kestrel app (its practice forms count as a site, for trying this script out).
const sitePages = () => context.pages().filter((p) => !p.isClosed() && /^https?:/.test(p.url()) && (!p.url().startsWith(`http://localhost:${PORT}`) || p.url().includes("/practice/")));

/** The frame Kestrel put its panel in, on any tab: that is where the form is. */
async function findPanel(): Promise<{ page: Page; frame: Frame } | null> {
  for (const page of sitePages()) for (const frame of page.frames()) {
    if (await frame.locator("[data-testid='kestrel-tab'], [data-testid='kestrel-fill']").count().catch(() => 0)) return { page, frame };
  }
  return null;
}

/** Enough to tell one step of a wizard from the next: where we are and which fields are on screen. */
const signature = (frame: Frame) => frame.evaluate(`location.pathname + "|" + (document.querySelector("[data-automation-id='progressBarActiveStep']")?.textContent || "") + "|" + Array.from(document.querySelectorAll("input:not([type=hidden]), select, textarea")).filter((e) => e.getClientRects().length).slice(0, 14).map((e) => e.name || e.id || e.getAttribute("data-automation-id") || e.type).join(",")`).catch(() => "") as Promise<string>;

const NEXT = /^(next|continue|save (and|&) continue|save and next|next step|proceed)$/i;
const seen = new Set<string>();
const end = Date.now() + MINUTES * 60_000;
let steps = 0;
let waitingSaid = false;

while (Date.now() < end && sitePages().length) {
  const hit = await findPanel();
  if (!hit) {
    if (!waitingSaid) { console.log("…waiting for an application form (sign-in, consent and CAPTCHA are yours to do)"); waitingSaid = true; }
    await new Promise((r) => setTimeout(r, 1500));
    continue;
  }
  const { page, frame } = hit;
  const sig = await signature(frame);
  if (!sig || seen.has(sig)) { await new Promise((r) => setTimeout(r, 1500)); continue; }
  // Let the step finish rendering before judging it new.
  await page.waitForTimeout(1200);
  if ((await signature(frame)) !== sig) continue;
  seen.add(sig);
  waitingSaid = false;
  steps++;
  try {
    if (await frame.getByTestId("kestrel-tab").count()) await frame.getByTestId("kestrel-tab").click({ timeout: 10_000 });
    // On a wizard Kestrel fills each new step by itself; otherwise ask for the fill.
    const already = await frame.getByTestId("kestrel-stats").count();
    if (!already) await frame.getByTestId("kestrel-fill").click({ timeout: 90_000 });
    await frame.getByTestId("kestrel-stats").waitFor({ timeout: 180_000 });
    await frame.getByTestId("kestrel-fill").filter({ hasNotText: "Filling" }).waitFor({ timeout: 180_000 });
    const head = `${(await frame.locator(".badge").innerText().catch(() => "")).trim()} · ${(await frame.locator(".job").innerText().catch(() => "")).trim()} · ${(await frame.locator(".sub").innerText().catch(() => "")).trim()}`;
    const items = await readPanel(frame);
    const by = (s: string) => items.filter((i) => i.status === s);
    console.log(`\n### step ${steps}: ${head}\n${page.url().slice(0, 120)}\n${by("filled").length + by("kept").length}/${items.length} filled · ${by("needs_you").length} need you · ${by("suggested").length} suggested · ${by("unanswered").length} unanswered · ${by("failed").length} failed`);
    for (const i of items) console.log(`  ${i.status.padEnd(10)} ${i.label.slice(0, 70).padEnd(70)} ${i.detail.replace(/\s+/g, " ").slice(0, 80)}`);
    let n = 0;
    for (const f of page.frames()) {
      const html = (await f.evaluate(SERIALIZE).catch(() => "")) as string;
      if (html.length > 2000) writeFileSync(join(captures, `step-${steps}${n ? `.frame${n}` : ""}.html`), `<!-- ${f.url().split("?")[0]} · captured ${new Date().toISOString().slice(0, 10)} · values removed -->\n${html}`);
      n++;
    }
    await page.screenshot({ path: join(captures, `step-${steps}.png`), fullPage: true }).catch(() => {});

    if (ADVANCE) {
      const stuck = items.filter((i) => i.status === "failed" || (/\*$/.test(i.label) && i.status !== "filled" && i.status !== "kept"));
      const buttons = frame.locator("button, input[type='submit'], [role='button']");
      const labels = await buttons.evaluateAll((els) => els.map((e) => ((e as HTMLInputElement).value || (e as HTMLElement).innerText || e.getAttribute("aria-label") || "").replace(/[\s→›»>]+$/g, "").trim()));
      const at = labels.map((l, i) => (NEXT.test(l) ? i : -1)).filter((i) => i >= 0).pop();
      if (stuck.length) console.log(`  → not pressing Next: ${stuck.length} required or failed item(s) need a person`);
      else if (at == null) console.log(`  → no Next button on this step (buttons: ${labels.filter(Boolean).slice(-6).join(" | ")}). If this is the review page, stop here: Submit is never pressed.`);
      else { console.log(`  → pressing "${labels[at]}"`); await buttons.nth(at).click({ timeout: 10_000 }).catch((e) => console.log(`    could not press it: ${(e as Error).message.split("\n")[0]}`)); }
    }
  } catch (e) {
    console.log(`\n### step ${steps}: ERROR ${(e as Error).message.split("\n")[0]}\n  panel: ${(await frame.locator(".body").innerText({ timeout: 1500 }).catch(() => "(closed)")).replace(/\s+/g, " ").slice(0, 240)}`);
  }
}
console.log(`\n${steps} step(s) seen. Captures: ${captures}`);
await context.close().catch(() => {});
server.close();
