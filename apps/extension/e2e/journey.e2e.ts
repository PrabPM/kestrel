import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { check, eq, failed, here } from "./harness";
import { RESUME_LINES, textPdf } from "./pdf";

/**
 * The whole product, end to end, against the running web app (npm run dev) and
 * the built extension:
 *
 *   sign up → resume → profile → live roles from employer boards → fit ranking →
 *   connect extension → Autopilot queue → open application → fill → submit →
 *   tracker + the practice employer's inbox.
 *
 * Submission is exercised only on the practice employer hosted by the app.
 * For a real posting the run stops at "filled", and every non-GET request to a
 * host other than localhost is aborted, so nothing can reach a real employer.
 */
const APP = process.env.KESTREL_APP || "http://localhost:3000";
const email = `journey+${Date.now()}@example.com`;
const step = (s: string) => console.log(`\n${s}`);
/** SHOTS=<dir> saves screenshots of the main screens along the way. */
const shot = async (p: Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${name}.png`), fullPage: false }); };
const choose = (page: Page, legend: RegExp | string, option: string) => page.locator("fieldset", { hasText: legend }).getByRole("button", { name: option, exact: true }).click();

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "kestrel-journey-")), {
  // Reduced motion: no smooth scrolling, which leaves a button "not stable" under a sticky bar while Playwright scrolls to it.
  channel: "chromium", headless: process.env.HEADED !== "1", viewport: { width: 1360, height: 900 }, reducedMotion: "reduce",
  ...(process.env.KESTREL_CHROMIUM ? { executablePath: process.env.KESTREL_CHROMIUM } : {}),
  args: [`--disable-extensions-except=${here("../dist")}`, `--load-extension=${here("../dist")}`],
});
await context.route((url) => !/^(localhost|127\.0\.0\.1)$/.test(url.hostname), (route) => {
  const req = route.request();
  const ashbyRead = /jobs\.ashbyhq\.com\/api\/non-user-graphql\?op=(ApiJobPosting|ApiJobBoardWithTeams|ApiOrganizationFromHostedJobsPageName)$/.test(req.url());
  return req.method() === "GET" || ashbyRead ? route.continue() : route.abort("blockedbyclient");
});
const page = await context.newPage();

try {
  step("1. Sign up and onboard from a resume");
  await page.goto(`${APP}/signup`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("correct-horse-battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/onboarding");
  await page.locator("input[type=file]").setInputFiles({ name: "Maya_Raman_Resume.pdf", mimeType: "application/pdf", buffer: textPdf(RESUME_LINES) });
  await page.getByText(/Read 2 roles, 2 schools/).waitFor({ timeout: 30_000 });
  eq("resume parsed into the profile", [await page.getByLabel("First name").inputValue(), await page.getByLabel("Last name").inputValue(), await page.getByLabel("Email").inputValue(), await page.getByLabel("City").inputValue()], ["Maya", "Raman", email, "San Francisco"]); // the account email wins over the one printed on the resume
  await choose(page, /legally authorized/, "Yes");
  await choose(page, /require visa sponsorship/, "No");
  await choose(page, /at least 18/, "Yes");
  await page.getByRole("button", { name: "Show me roles" }).click();
  await page.waitForURL("**/app/jobs**");

  step("2. Discover: read live roles from employer boards");
  const load = page.getByRole("button", { name: "Load live roles" });
  if (await load.isVisible().catch(() => false)) { await load.click(); await page.locator("[data-job]").first().waitFor({ timeout: 240_000 }); }
  const live = "[data-job^='greenhouse:'],[data-job^='lever:'],[data-job^='ashby:']";
  if (!(await page.locator(live).count())) {
    // Boards are read in the background; the page redraws as roles arrive.
    await page.getByRole("button", { name: "Refresh from employer boards" }).click();
    await page.getByTestId("board-status").filter({ hasText: "Reading boards" }).waitFor({ timeout: 30_000 }).catch(() => {});
    await page.locator(live).first().waitFor({ timeout: 240_000 }).catch(() => {});
  }
  const ids = await page.locator("[data-job]").evaluateAll((els) => els.map((e) => e.getAttribute("data-job")!));
  const header = await page.locator("h1 + p").innerText();
  console.log(`  feed: ${header}`);
  check("live roles from real employer boards are in the feed", ids.some((i) => /^(greenhouse|lever|ashby):/.test(i)), ids.slice(0, 5).join(", "));

  await shot(page, "roles");
  step("3. Recommend: roles are ranked by fit against the profile");
  const top = await page.locator("[data-job]").first().innerText();
  console.log(`  top role: ${top.split("\n").slice(0, 2).join(" — ")}`);
  check("every card carries a fit band", (await page.locator("[data-job] .chip", { hasText: /fit|Stretch|Long shot/ }).count()) >= Math.min(ids.length, 30));
  const scores = await page.locator("[data-job] .chip", { hasText: /·\s*\d+/ }).evaluateAll((els) => els.map((e) => Number(/(\d+)\s*$/.exec(e.textContent || "")?.[1])));
  check("cards are sorted best fit first", scores.every((s, i) => i === 0 || scores[i - 1] >= s), scores.slice(0, 8).join(","));

  step("4. Finish the profile: the answers Kestrel will not guess");
  await page.goto(`${APP}/app/profile`);
  await page.getByLabel("How you usually hear about roles").fill("Company website");
  await choose(page, /worked for the company you are applying to/, "No"); // a standing answer, set once
  await choose(page, /^Gender/, "Female");
  await choose(page, /^Race/, "Asian");
  await choose(page, /^Hispanic/, "No");
  await choose(page, /veteran/i, "No");
  await choose(page, /disability/i, "Prefer not to say");
  await page.getByRole("button", { name: "Save profile" }).click();
  await page.getByText("Saved", { exact: true }).waitFor();
  await page.goto(`${APP}/app/answers`);
  await page.getByPlaceholder("The question, as an employer would ask it").fill("Have you previously worked for this company?");
  await page.getByPlaceholder("Your answer").fill("No");
  await page.getByRole("button", { name: "Save answer" }).click();
  await page.getByText("Have you previously worked for this company?").waitFor();
  // Five years of work is not five years of leading cross-functional work: that is the candidate's to say, once.
  await page.getByPlaceholder("The question, as an employer would ask it").fill("Do you have 5+ years of experience leading cross-functional work?");
  await page.getByPlaceholder("Your answer").fill("Yes");
  await page.getByRole("button", { name: "Save answer" }).click();
  await page.getByText("Do you have 5+ years of experience leading cross-functional work?").waitFor();

  step("5. Connect the extension");
  await page.goto(`${APP}/app/extension`);
  await page.getByTestId("ext-connect").click();
  await page.getByTestId("ext-connected").waitFor({ timeout: 15_000 });
  check("extension connected to the account", (await page.getByTestId("ext-connected").innerText()).includes(email));

  const states = async () => page.locator("[data-run]").evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute("data-run")!.split(":").pop(), e.getAttribute("data-state")])));
  const settled = () => page.waitForFunction(() => { const s = [...document.querySelectorAll("[data-run]")].map((e) => e.getAttribute("data-state")); return s.length >= 3 && s.every((x) => x !== "queued" && x !== "running"); }, null, { timeout: 240_000 });

  step("6a. Autopilot, hybrid mode: under the fit line, a complete application waits for the candidate");
  await page.goto(`${APP}/app/autopilot`);
  await page.getByTestId("mode-hybrid").check();
  await page.locator("input[name=hybridMin]").fill("100");
  await page.locator("input[name=acceptConsent]").check();
  await page.getByRole("button", { name: "Save rules" }).click();
  await page.waitForLoadState("networkidle");
  await page.reload();
  eq("hybrid rules were saved", [await page.getByTestId("mode-hybrid").isChecked(), await page.locator("input[name=hybridMin]").inputValue()], [true, "100"]);
  await page.getByTestId("queue-practice").click();
  await page.locator("[data-run][data-state=queued]").nth(2).waitFor();
  await page.getByTestId("autopilot-start").click();
  await settled();
  const held = await states();
  console.log(`  run states: ${JSON.stringify(held)}`);
  eq("one-page applications were filled and held, not submitted", [held.tpm, held.fde], ["ready", "ready"]);
  const why = await page.locator("[data-run$='tpm'] p.mt-2").innerText();
  check("…and the candidate is told the score and the line", /fit score is \d+, under your hybrid line of 100/.test(why), why);

  step("6b. Autopilot, submit mode, on the practice employer");
  await page.locator("input[name=mode][value=auto]").check();
  await page.getByRole("button", { name: "Save rules" }).click();
  await page.waitForLoadState("networkidle");
  await page.reload();
  eq("Autopilot rules were saved", [await page.locator("input[name=mode][value=auto]").isChecked(), await page.locator("input[name=acceptConsent]").isChecked()], [true, true]);
  // Autopilot asks for the next run a few seconds after the last one ends: wait until it has found the queue empty and
  // stopped, or it would take each application straight back as it is re-queued below.
  await page.getByTestId("autopilot-stop").waitFor({ state: "detached", timeout: 30_000 }).catch(() => {});
  await page.getByTestId("autopilot-start").waitFor();
  // The held applications go back in the queue.
  for (const id of ["tpm", "fde", "pm-ai"]) {
    const retry = page.locator(`[data-run$='${id}']`).getByRole("button", { name: "Try again" });
    if (await retry.isVisible().catch(() => false)) { await retry.click(); await page.waitForLoadState("networkidle"); }
  }
  await page.locator("[data-run][data-state=queued]").nth(2).waitFor();
  await page.getByTestId("autopilot-start").click();
  await settled();
  await shot(page, "autopilot");
  const done = await states();
  console.log(`  run states: ${JSON.stringify(done)}`);
  for (const line of await page.locator("[data-run]").evaluateAll((els) => els.map((e) => `${e.getAttribute("data-run")}: ${e.querySelector("p.mt-2")?.textContent ?? ""} | ${e.querySelector("summary")?.textContent ?? ""}`))) console.log(`    ${line.slice(0, 260)}`);
  eq("one-page applications were filled and submitted unattended", [done.tpm, done.fde], ["submitted", "submitted"]);
  eq("multi-step application stopped at the legal question instead of answering it", done["pm-ai"], "needs_you");
  const reason = await page.locator("[data-run$='pm-ai'] p.text-mute").last().innerText();
  check("…and says why", /non-compete/i.test(reason), reason);

  step("6c. The daily schedule starts Autopilot by itself");
  await page.getByTestId("schedule-enabled").check();
  await page.locator("input[name=scheduleTime]").fill("00:00");
  await page.getByRole("button", { name: "Save rules" }).click();
  await page.waitForLoadState("networkidle");
  // The extension asks every few minutes; here its alarm is brought forward instead of waited for.
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  // The real alarm fires every five minutes and skips a turn while Autopilot is busy: here it is fired again until it lands.
  const today = new Date().toLocaleDateString("en-CA");
  let ran = false;
  for (let i = 0; i < 40 && !ran; i++) {
    if (i % 5 === 0) await sw.evaluate(() => chrome.alarms.create("kestrel-schedule", { delayInMinutes: 0.01 }));
    await page.waitForTimeout(2000); await page.reload(); ran = (await page.getByText(`Last scheduled run: ${today}`).count()) > 0;
  }
  check("the scheduled run happened today, by itself", ran);

  step("7. What the practice employer actually received");
  await page.goto(`${APP}/practice`);
  const subs = await page.locator("[data-submission]").evaluateAll((els) => els.map((e) => ({ job: e.getAttribute("data-submission"), body: JSON.parse(e.querySelector("pre")!.textContent || "{}") })));
  const tpm = subs.find((s) => s.job === "practice:acme:tpm")?.body ?? {};
  eq("contact details", [tpm.first_name, tpm.last_name, tpm.email, tpm.location], ["Maya", "Raman", email, "San Francisco"]);
  eq("eligibility from explicit answers", [tpm.q_auth, tpm.q_sponsor], ["Yes", "No"]);
  eq("self-identification from explicit answers", [tpm.gender, tpm.veteran_status, tpm.disability], ["Female", "I am not a protected veteran", "I do not want to answer"]);
  check("resume attached", /Maya_Raman_Resume\.pdf/.test(tpm.resume || ""), tpm.resume);
  check("drafted answers are grounded in the resume", /Northwind Labs/.test(tpm.q_why || "") && /140 enterprise teams/.test(tpm.q_proud || ""), `${tpm.q_why}\n      ${tpm.q_proud}`);
  eq("derived answers", [tpm.q_years, tpm.q_cross, tpm.q_source, tpm.confirm], ["7", "Yes", "Company website", true]);
  console.log(`  drafted "why": ${String(tpm.q_why).slice(0, 150)}…`);

  step("8. Finish the multi-step application by hand, with the extension filling each step");
  const wd = context.pages().find((p) => p.url().includes("/practice/workday.html"));
  check("the needs-you tab was left open, filled", !!wd);
  if (wd) {
    await wd.bringToFront();
    const s3 = await wd.evaluate(() => (window as unknown as { __state: Record<string, any> }).__state);
    eq("steps 1–3 already filled by Autopilot", [s3.info.firstName, s3.work.length, s3.education[0]?.degree, s3.questions.authorized, s3.questions.nonCompete], ["Maya", 2, "MBA", "Yes", ""]);
    await wd.locator("#input-q-noncompete").click();
    await wd.locator("[role=option]", { hasText: /^No$/ }).click();
    const next = wd.locator("[data-automation-id='pageFooterNextButton']");
    await next.click();
    await wd.locator(".sub", { hasText: "Step: Voluntary Disclosures" }).waitFor();
    await wd.getByTestId("kestrel-stats").waitFor();
    await wd.locator("#termsAndConditions--acceptTermsAndAgreements").check();
    await next.click();
    await wd.locator(".sub", { hasText: "Step: Self Identify" }).waitFor();
    await wd.getByTestId("kestrel-stats").waitFor();
    await wd.waitForFunction(() => !!(window as unknown as { __state: { selfId: { disability: string } } }).__state.selfId.disability);
    await shot(wd, "workday-panel");
    await next.click();
    await next.click(); // Review → Submit
    await wd.locator("[data-automation-id='confirmationPage']").waitFor();
    check("multi-step application submitted", true);
  }

  step("9. Tracker");
  await page.goto(`${APP}/app/tracker`);
  await page.waitForTimeout(1500);
  await page.reload();
  await shot(page, "tracker");
  const applied = await page.locator("section", { hasText: /^Applied/ }).locator("[data-app]").evaluateAll((els) => els.map((e) => e.textContent || ""));
  check("all three practice applications are in the tracker as applied", applied.length >= 3, applied.join(" | ").slice(0, 300));
  check("Autopilot submissions are labelled", applied.filter((a) => /Autopilot/.test(a)).length >= 2);

  step("10. A real posting, fill-only (review mode), with every write blocked");
  await page.goto(`${APP}/app/autopilot`);
  await page.locator("input[name=mode][value=review]").check();
  await page.getByRole("button", { name: "Save rules" }).click();
  await page.goto(`${APP}/app/jobs?band=good`);
  const real = page.locator("[data-job^='greenhouse:']").first();
  const realTitle = (await real.innerText()).split("\n").slice(0, 2).join(" — ");
  const realId = await real.getAttribute("data-job");
  await real.getByTestId("queue-job").click();
  await page.goto(`${APP}/app/autopilot`);
  await page.getByTestId("autopilot-start").click();
  await page.waitForFunction((id) => { const s = document.querySelector(`[data-run="${id}"]`)?.getAttribute("data-state"); return !!s && s !== "queued" && s !== "running"; }, realId, { timeout: 180_000 });
  const realState = await page.locator(`[data-run="${realId}"]`).getAttribute("data-state");
  const receipt = await page.locator(`[data-run="${realId}"] summary`).innerText().catch(() => "(no receipt)");
  console.log(`  ${realTitle}\n  state: ${realState} · ${receipt}`);
  check("real application was opened and filled, not submitted", realState === "ready" || realState === "needs_you", String(realState));
} finally {
  await context.close();
}
console.log(failed() ? `\n${failed()} check(s) failed` : "\nAll checks passed");
process.exit(failed() ? 1 : 0);
