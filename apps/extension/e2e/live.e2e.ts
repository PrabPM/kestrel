import { autofill, launch, panelFrame, readPanel, startApi } from "./harness";

/**
 * Smoke test against live application pages, with a fictional profile.
 *
 * SAFETY: every non-GET request is aborted at the network layer, so nothing typed
 * here can reach an employer — no submission, no upload, no autosave. The script
 * clicks only what a visitor clicks to *reach* a form ("Apply", "Reject cookies");
 * it never presses Next or Submit.
 *
 *   npx tsx e2e/live.e2e.ts                 every target below
 *   npx tsx e2e/live.e2e.ts rippling dayforce
 *   npx tsx e2e/live.e2e.ts mine=https://…  any other posting
 *
 * Postings close; when a target 404s, swap in a current one from the same system.
 */
interface Target {
  url: string;
  /** Selectors to click, in order, to get from the posting to its form. */
  clicks?: string[];
  /** Read-only requests the form is rendered from, on systems that send them as POST. */
  allow?: RegExp;
  /**
   * The Apply link hands the job over to another host with a POST. Requests are let through while
   * getting to the form — nothing has been typed yet — and blocked from the moment it is on screen.
   */
  handoff?: boolean;
  /**
   * Requests the test answers itself instead of aborting, for pages that give up when a request
   * fails (Paylocity reloads on any failed fetch). Nothing leaves the browser.
   */
  stub?: Array<{ url: RegExp; json: unknown }>;
}

const TARGETS: Record<string, Target> = {
  greenhouse: { url: "https://job-boards.greenhouse.io/discord/jobs/8806482002" },
  lever: { url: "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply" },
  // Ashby renders its form from read-only GraphQL queries sent as POST; allow exactly those.
  ashby: { url: "https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff/application", allow: /jobs\.ashbyhq\.com\/api\/non-user-graphql\?op=(ApiJobPosting|ApiJobBoardWithTeams|ApiOrganizationFromHostedJobsPageName)$/ },
  workable: { url: "https://apply.workable.com/huggingface/j/81B46579FE/apply/" },
  rippling: { url: "https://ats.rippling.com/theguarantors-open-positions/jobs/40594c89-8739-4809-ba63-e20f0ea5e735/apply" },
  bamboohr: { url: "https://neighbor.bamboohr.com/careers/61", clicks: ["button[data-bi-id='careers-site-apply-button']"] },
  // Guest application; some Dayforce employers require an account instead.
  dayforce: { url: "https://jobs.dayforcehcm.com/en-US/herffjones/HERFFJONESCANDIDATEPORTAL/jobs/6286/apply/manualApplication?applicationSource=Manual" },
  jobvite: { url: "https://jobs.jobvite.com/planetfitness/job/o1geffwu/apply" },
  // "Quick apply" tenants show the whole form to a visitor; the Apply link crosses to the SuccessFactors host.
  successfactors: { url: "https://jobs.schaeffler.com/job/Danbury%2C-CT-Tooling-Service-Apprentice-CT-6813/1425846333/", clicks: ["#cookie-reject", "#apply-button"], handoff: true,
    // Its dropdowns fetch their rows with a POST that only reads a picklist.
    allow: /successfactors\.(eu|com)\/xi\/ajax\/remoting\/call\/plaincall\/picklistControllerProxy\.getPicklist\w*\.dwr$/ },
  // UKG Ready (the smaller-company UKG product): the application opens in a dialog over the job list.
  ukgready: { url: "https://secure5.saashr.com/ta/OESG20.careers?CareersSearch", clicks: [".c-jobs-list__item .c-job-header__buttons button"] },
  // Step 1 of 4; the later steps need a save. Leaving the email box asks the server whether the address looks valid.
  paylocity: { url: "https://recruiting.paylocity.com/Recruiting/Jobs/Apply/4287414", stub: [{ url: /\/Recruiting\/Jobs\/GetEnhancedEmailValidation$/, json: { isValid: true, suggestedEmailAddress: "" } }] },
  jazzhr: { url: "https://activeminds.applytojob.com/apply/7Nxo8aMBNW/Marketing-Manager" },
  // The form is an overlay on the posting, opened by its Apply button.
  teamtailor: { url: "https://career.teamtailor.com/jobs/7538468-mid-market-account-executive-chicago", clicks: ["button[data-action*='cookie-preferences#disableAll'], button:has-text('Decline all')", "button.careersite-button:has-text('Apply for this job')"] },
  recruitee: { url: "https://timedoctor.recruitee.com/o/lifecycle-marketing-manager/c/new" },
  breezy: { url: "https://sourcefit.breezy.hr/p/f657a2173710-aba-authorization-specialist/apply" },
  personio: { url: "https://clark.jobs.personio.de/job/2415353/apply?language=en" },
};

const args = process.argv.slice(2);
const targets: Record<string, Target> = args.length
  ? Object.fromEntries(args.map((a) => { const [name, url] = a.split(/=(.*)/s); return [name, url ? { url } : TARGETS[name]]; }))
  : TARGETS;
for (const [name, t] of Object.entries(targets)) if (!t) { console.error(`unknown target "${name}" — known: ${Object.keys(TARGETS).join(", ")}`); process.exit(2); }

const { server } = startApi();
const context = await launch();
let allow: RegExp | undefined;
let stub: Target["stub"];
let locked = true;
let blocked = 0;
await context.route("**/*", (route) => {
  const req = route.request();
  const local = req.url().startsWith("http://localhost:") || req.url().startsWith("chrome-extension:");
  if (req.method() === "GET" || local || allow?.test(req.url()) || !locked) return route.continue();
  const canned = stub?.find((x) => x.url.test(req.url().split("?")[0]));
  if (canned) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(canned.json) });
  blocked++;
  if (process.env.VERBOSE === "2") console.log(`  blocked ${req.method()} ${req.url().split("?")[0].slice(0, 110)} ${(req.postData() || "").slice(0, 160).replace(/\s+/g, " ")}`);
  return route.abort("blockedbyclient");
});

let broken = 0;
for (const [name, t] of Object.entries(targets)) {
  allow = t.allow;
  stub = t.stub;
  locked = !t.handoff;
  blocked = 0;
  const first = await context.newPage();
  let page = first;
  try {
    await page.goto(t.url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    for (const sel of t.clicks ?? []) {
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      const popup = context.waitForEvent("page", { timeout: 4000 }).catch(() => null);
      await page.locator(sel).first().click({ timeout: 20_000 });
      // "Apply" may open the form in a new tab.
      const opened = await popup;
      if (opened && !opened.url().startsWith("http://localhost:")) page = opened;
    }
    const t0 = Date.now();
    const frame = await panelFrame(page, 60_000);
    locked = true; // from here on nothing but reads leaves the browser
    await autofill(frame);
    const items = await readPanel(frame);
    const badge = (await frame.locator(".badge").innerText().catch(() => "")).trim();
    const gate = (await frame.getByTestId("kestrel-gate").innerText({ timeout: 500 }).catch(() => "")).trim();
    const by = (s: string) => items.filter((i) => i.status === s);
    const ok = by("filled").length + by("kept").length;
    if (by("failed").length) broken++;
    console.log(`\n=== ${name} [${badge}]${frame !== page.mainFrame() ? " (form in an iframe)" : ""}: ${ok}/${items.length} filled · ${by("needs_you").length} need you · ${by("suggested").length + by("unanswered").length} to review · ${by("failed").length} failed · ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    if (gate) console.log(`  note: ${gate}`);
    if (process.env.VERBOSE) console.log(`  (${blocked} write request${blocked === 1 ? "" : "s"} blocked)`);
    for (const i of items) {
      if (process.env.VERBOSE || i.status === "failed" || i.status === "unanswered" || i.status === "suggested") console.log(`  ${i.status.padEnd(10)} ${i.label.slice(0, 62).padEnd(62)} ${i.detail.slice(0, 70)}`);
    }
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/live-${name}.png`, fullPage: true }).catch(() => {});
  } catch (e) {
    broken++;
    const hostAlive = await page.evaluate(() => !!document.querySelector("[data-kestrel-ui]")).catch(() => false);
    const body = await page.locator(".body").innerText({ timeout: 2000 }).catch(() => "(no panel body)");
    console.log(`\n=== ${name}: ERROR ${(e as Error).message.split("\n")[0]} · at ${page.url().slice(0, 100)} · panel host attached: ${hostAlive}\n  panel says: ${body.replace(/\s+/g, " ").slice(0, 300)}`);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/live-${name}-error.png` }).catch(() => {});
  } finally {
    if (page !== first) await page.close().catch(() => {});
    await first.close().catch(() => {});
  }
}
await context.close();
server.close();
process.exit(broken ? 1 : 0);
