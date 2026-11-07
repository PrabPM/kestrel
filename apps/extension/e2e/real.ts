import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium, type BrowserContext, type Page } from "playwright";
import { ProfileSchema } from "@kestrel/shared";
import { here, readPanel } from "./harness";

/**
 * Real runs for a seeded account (default: apps/web/seed/owner), against the running app.
 *
 *   tsx e2e/real.ts feed [n]            sign in, refresh the boards, print the top n roles in the feed
 *   tsx e2e/real.ts scan <url> …        list every question on real application forms (reads only, writes nothing)
 *   tsx e2e/real.ts fill <url> …        run the real extension on real forms with the account's profile; never submits
 *   tsx e2e/real.ts submit <jobId> …    queue these postings and run Autopilot in submit mode: REAL applications are sent
 *
 * `fill` types the person's real details into real employer forms and uploads their
 * resume. It stops there: Submit is never pressed by this script.
 */
const APP = process.env.KESTREL_APP || "http://localhost:3000";
const SEED = process.env.KESTREL_SEED || here("../../web/seed/owner");
const SHOTS = process.env.SHOTS;
const [mode, ...args] = process.argv.slice(2);
const creds = JSON.parse(readFileSync(join(SEED, "credentials.local.json"), "utf8")) as { email: string; password: string };

async function signIn(page: Page) {
  await page.goto(`${APP}/login`);
  await page.getByLabel("Email").fill(creds.email);
  await page.getByLabel("Password").fill(creds.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/app/jobs**", { timeout: 30_000 });
}

async function withExtension(): Promise<BrowserContext> {
  return chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "kestrel-real-")), {
    channel: "chromium", headless: process.env.HEADED !== "1", viewport: { width: 1400, height: 950 },
    args: [`--disable-extensions-except=${here("../dist")}`, `--load-extension=${here("../dist")}`],
  });
}

if (mode === "feed") {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await signIn(page);
  if (process.env.REFRESH !== "0") {
    console.log("refreshing employer boards…");
    await page.locator("form", { has: page.getByRole("button", { name: /Refresh from employer boards|Load live roles/ }) }).first().getByRole("button").click();
    await page.getByRole("button", { name: /Refresh from employer boards/ }).waitFor({ timeout: 600_000 });
    await page.waitForLoadState("networkidle");
    await page.reload();
  }
  console.log((await page.locator("h1 + p").innerText()).trim());
  const n = Number(args[0]) || 15;
  const cards = await page.locator("[data-job]").evaluateAll((els, n) => els.slice(0, n).map((e) => ({
    id: e.getAttribute("data-job"),
    title: e.querySelector("a.font-display")?.textContent?.trim(),
    company: e.querySelector("p .font-semibold")?.textContent?.trim(),
    where: e.querySelector("p span.inline-flex")?.textContent?.trim() ?? "",
    fit: e.querySelector(".chip")?.textContent?.trim(),
    apply: (e.querySelector("a[target=_blank]") as HTMLAnchorElement | null)?.href,
    flags: e.querySelector("p.bg-amber-soft")?.textContent?.trim() ?? "",
  })), n);
  for (const c of cards) console.log(`${String(c.fit).padEnd(16)} ${String(c.title).slice(0, 52).padEnd(52)} ${String(c.company).slice(0, 14).padEnd(14)} ${c.where.slice(0, 28).padEnd(28)} ${c.apply}${c.flags ? `\n   ! ${c.flags}` : ""}`);
  await browser.close();
} else if (mode === "scan") {
  const bundle = await build({ entryPoints: [here("../src/engine/debug.ts")], bundle: true, format: "iife", globalName: "K", write: false });
  const profile = ProfileSchema.parse(JSON.parse(readFileSync(join(SEED, "profile.json"), "utf8")).profile);
  const browser = await chromium.launch();
  for (const url of args) {
    const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(1500);
      await page.evaluate(bundle.outputFiles[0].text + "\n;window.K = K;");
      const out = await page.evaluate(async (profile) => {
        const K = (window as any).K;
        const ats = K.detectAts(location, document);
        const meta = K.extractJobMeta(document, ats);
        const r = await K.runAutofill({ doc: document, profile, answers: [], company: meta.company, write: false });
        return { ats: ats.id, title: meta.title, company: meta.company, items: r.items.map((i: any) => ({ s: i.status, key: i.key, kind: i.kind, req: i.required, label: i.label, options: i.options?.slice(0, 12), max: i.maxLength, hint: i.suggestion ?? i.reason })) };
      }, profile);
      console.log(`\n### ${out.company} — ${out.title} [${out.ats}]\n${url}`);
      for (const i of out.items) console.log(`${i.s.padEnd(10)} ${i.key.padEnd(18)} ${i.kind.padEnd(13)} ${i.req ? "*" : " "} ${JSON.stringify(process.env.FULL ? i.label : i.label.slice(0, 150))}${i.options ? ` {${i.options.join(" | ").slice(0, 160)}}` : ""}${i.max ? ` max=${i.max}` : ""}${i.s === "suggested" ? ` → ${String(i.hint).slice(0, 50)}` : ""}`);
    } catch (e) {
      console.log(`\n### ERROR ${url}: ${(e as Error).message.split("\n")[0]}`);
    } finally {
      await page.close();
    }
  }
  await browser.close();
} else if (mode === "fill") {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const context = await withExtension();
  const app = await context.newPage();
  await signIn(app);
  await app.goto(`${APP}/app/extension`);
  await app.getByTestId("ext-connect").click();
  await app.getByTestId("ext-connected").waitFor({ timeout: 15_000 });
  let n = 0;
  for (const url of args) {
    n++;
    const page = await context.newPage();
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      // The panel opens and fills by itself when "fill on open" is on; otherwise open it and press Fill.
      await page.locator("[data-testid='kestrel-tab'], [data-testid='kestrel-stats']").first().waitFor({ timeout: 30_000 });
      if (await page.getByTestId("kestrel-tab").count()) {
        await page.getByTestId("kestrel-tab").click();
        await page.getByTestId("kestrel-fill").click();
      }
      await page.getByTestId("kestrel-stats").waitFor({ timeout: 120_000 });
      await page.getByTestId("kestrel-fill").filter({ hasNotText: "Filling" }).waitFor({ timeout: 120_000 });
      const head = (await page.locator(".job").innerText()) + " · " + (await page.locator(".sub").innerText());
      const items = await readPanel(page);
      const by = (s: string) => items.filter((i) => i.status === s);
      console.log(`\n### ${head}\n${url}\n${by("filled").length + by("kept").length}/${items.length} filled · ${by("needs_you").length} need you · ${by("suggested").length} suggested · ${by("unanswered").length} unanswered · ${by("failed").length} failed`);
      for (const i of items) console.log(`  ${i.status.padEnd(10)} ${i.label.slice(0, 70).padEnd(70)} ${i.detail.replace(/\s+/g, " ").slice(0, 90)}`);
      if (process.env.RECHECK) {
        // Did the form keep its choice answers once uploads and re-renders settled? (Ashby marks the chosen option's wrapper.)
        const chosen = () => page.evaluate(() => Array.from(document.querySelectorAll("fieldset")).map((fs) => { const q = (fs.querySelector("label")?.textContent || "").slice(0, 46); const inputs = Array.from(fs.querySelectorAll("input")); const wrap = Array.from(fs.querySelectorAll("[class*='-option']")).filter((o) => /(^|\s)true(\s|$)/.test(o.className)).length; return `${q} | dom-checked=${inputs.filter((i) => (i as HTMLInputElement).checked).length} framework-selected=${wrap}`; }));
        console.log("  recheck now:\n    " + (await chosen()).join("\n    "));
        await page.waitForTimeout(7000);
        console.log("  recheck +7s:\n    " + (await chosen()).join("\n    "));
      }
      if (SHOTS) {
        await page.screenshot({ path: join(SHOTS, `real-${n}-panel.png`) });
        await page.getByRole("button", { name: "Close" }).click().catch(() => {});
        await page.screenshot({ path: join(SHOTS, `real-${n}-form.png`), fullPage: true });
      }
      // Deliberately no Submit. Leave the tab as it is.
    } catch (e) {
      console.log(`\n### ERROR ${url}: ${(e as Error).message.split("\n").slice(0, 12).join("\n   ")}`);
      console.log(`   panel: ${(await page.locator(".body").innerText({ timeout: 1500 }).catch(() => "(closed)")).replace(/\s+/g, " ").slice(0, 200)}`);
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `real-${n}-error.png`) }).catch(() => {});
    }
  }
  if (process.env.KEEP_OPEN === "1") await new Promise(() => {}); // headed runs: keep the windows up for inspection
  await context.close();
} else if (mode === "submit") {
  // Sends real applications. Only run with the account owner's say-so for these specific postings.
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const context = await withExtension();
  const app = await context.newPage();
  await signIn(app);
  await app.goto(`${APP}/app/extension`);
  await app.getByTestId("ext-connect").click();
  await app.getByTestId("ext-connected").waitFor({ timeout: 15_000 });
  await app.goto(`${APP}/app/autopilot`);
  await app.locator("input[name=mode][value=auto]").check();
  await app.getByRole("button", { name: "Save rules" }).click();
  await app.waitForLoadState("networkidle");
  for (const id of args) {
    await app.goto(`${APP}/app/jobs/${encodeURIComponent(id)}`);
    await app.getByRole("button", { name: "Queue for Autopilot" }).click();
    await app.waitForLoadState("networkidle");
  }
  await app.goto(`${APP}/app/autopilot`);
  const row = (id: string) => app.locator(`[data-run="${id}"]`);
  for (const id of args) {
    await row(id).waitFor({ timeout: 15_000 });
    // A posting that was attempted before is put back in the queue.
    if ((await row(id).getAttribute("data-state")) !== "queued") {
      await row(id).getByRole("button", { name: "Try again" }).click();
      await app.locator(`[data-run="${id}"][data-state="queued"]`).waitFor({ timeout: 15_000 });
    }
  }
  console.log(`queued ${args.length}; starting Autopilot in submit mode`);
  await app.getByTestId("autopilot-start").click();
  await app.waitForFunction((ids) => ids.every((id) => { const s = document.querySelector(`[data-run="${id}"]`)?.getAttribute("data-state"); return !!s && s !== "queued" && s !== "running"; }), args, { timeout: 15 * 60_000, polling: 1000 });
  await app.waitForTimeout(2500);
  await app.reload();
  let waiting = 0;
  for (const id of args) {
    const state = await row(id).getAttribute("data-state");
    const title = (await row(id).locator("p.font-semibold").innerText()).trim();
    const reason = await row(id).locator("p.mt-2").innerText().catch(() => "");
    const receipt = await row(id).locator("summary").innerText().catch(() => "(no receipt)");
    console.log(`\n### ${title}\n${id}\nstate: ${state}${reason ? ` — ${reason}` : ""}\n${receipt}`);
    if (state !== "submitted") waiting++;
  }
  let n = 0;
  for (const p of context.pages()) {
    if (p === app || p.url().startsWith(APP) || p.url().startsWith("chrome")) continue;
    n++;
    console.log(`open tab ${n}: ${p.url().slice(0, 110)} — ${(await p.title()).slice(0, 70)}`);
    if (SHOTS) await p.screenshot({ path: join(SHOTS, `submit-tab-${n}.png`), fullPage: false }).catch(() => {});
  }
  if (SHOTS) await app.screenshot({ path: join(SHOTS, "submit-autopilot.png"), fullPage: true }).catch(() => {});
  if (waiting && process.env.KEEP_OPEN === "1") {
    console.log(`\n${waiting} application(s) are waiting on the candidate; the browser stays open for ${process.env.KEEP_MINUTES || 30} minutes.`);
    await new Promise((r) => setTimeout(r, Number(process.env.KEEP_MINUTES || 30) * 60_000));
  }
  await context.close();
} else {
  console.log("usage: tsx e2e/real.ts feed [n] | scan <url>… | fill <url>… | submit <jobId>…");
}
