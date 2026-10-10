import { build } from "esbuild";
import { chromium, type Page } from "playwright";

/**
 * On systems that keep the application behind a sign-in, an email check, a consent notice or a bot
 * check, Kestrel's job is to recognise which and say so. This walks to each of those pages on a
 * live site and asks the engine what it sees.
 *
 * Read-only: it clicks "Apply" the way a visitor would and types nothing anywhere.
 *
 *   npx tsx e2e/gates.e2e.ts            every target below
 *   npx tsx e2e/gates.e2e.ts workday icims
 *
 * Postings close; when a target 404s, swap in a current one from the same system.
 */
interface Target { url: string; clicks?: string[]; ats: string; gate: string }

const TARGETS: Record<string, Target> = {
  workday: { ats: "workday", gate: "sign_in", url: "https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Senior-Synthetic-Data-Engineer---Autonomous-Driving_JR2023850-1/apply/applyManually" },
  "workday-inline": { ats: "workday", gate: "sign_in", url: "https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site/job/California---San-Francisco/Software-Engineering-MTS_JR354592/apply/applyManually" },
  // The posting and its gate both sit in iCIMS's content iframe.
  icims: { ats: "icims", gate: "email", url: "https://careers-peraton.icims.com/jobs/171974/j2ee-software-engineer/job", clicks: ["#icims_content_iframe >> internal:control=enter-frame >> a.iCIMS_ApplyOnlineButton"] },
  oracle: { ats: "oracle", gate: "email", url: "https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210594721/apply/email" },
  taleo: { ats: "taleo", gate: "sign_in", url: "https://textron.taleo.net/careersection/textron/jobdetail.ftl?job=342992&lang=en", clicks: ["[id='requisitionDescriptionInterface.UP_APPLY_ON_REQ.row1']"] },
  // The classic (non "quick apply") SuccessFactors flow: sign in first.
  successfactors: { ats: "successfactors", gate: "sign_in", url: "https://jobs.atos.net/job/Campanar-Valencia-PROJECT-MANAGER/1435823933/", clicks: ["a.dialogApplyBtn"] },
  adp: { ats: "adp", gate: "email", url: "https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=89da4960-4d45-4b46-b7aa-5959c5f71827&jobId=604077", clicks: ["#recruitment_jobDescription_apply"] },
  "adp-myjobs": { ats: "adp", gate: "email", url: "https://myjobs.adp.com/centralbancompany/cx/job-details?reqId=5001229125700", clicks: ["sdf-button[aria-label=' Apply ']"] },
  ukg: { ats: "ukg", gate: "sign_in", url: "https://recruiting.ultipro.com/HOL1002HPHM/JobBoard/be27b89b-3cb9-491f-a1b0-42f8b077a9dd/OpportunityDetail?opportunityId=c4b10dd3-cb83-4a57-96de-9edc6b19772e", clicks: ["ukg-button[data-automation='apply-now-button']"] },
  // Jobvite and Dayforce show the form to a visitor on some employers and a notice to accept on others.
  jobvite: { ats: "jobvite", gate: "consent", url: "https://jobs.jobvite.com/egnyte/job/o0LMAfwR/apply" },
  dayforce: { ats: "dayforce", gate: "consent", url: "https://jobs.dayforcehcm.com/en-US/hhglobal/candidateportal/jobs/26499/apply/manualApplication?applicationSource=Manual" },
  // SmartRecruiters answers an automated browser with a bot check before the form is ever served.
  smartrecruiters: { ats: "smartrecruiters", gate: "bot_check", url: "https://jobs.smartrecruiters.com/oneclick-ui/company/ServiceNow/publication/d7f94241-6153-47d3-b271-f5f82840f3e2?dcr_ci=ServiceNow" },
};

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(TARGETS);
for (const n of names) if (!TARGETS[n]) { console.error(`unknown target "${n}" — known: ${Object.keys(TARGETS).join(", ")}`); process.exit(2); }

const bundle = await build({ entryPoints: ["src/engine/debug.ts"], bundle: true, format: "iife", globalName: "K", write: false });
const browser = await chromium.launch({ channel: "chromium", headless: process.env.HEADED !== "1" });

/** What the engine makes of every frame of the page: the system it recognises and the gate, if any. */
async function look(page: Page): Promise<Array<{ ats: string; gate: string | null; url: string }>> {
  const out = [];
  for (const frame of page.frames()) {
    if (!frame.url() || frame.url() === "about:blank") continue;
    try {
      await frame.evaluate("window.__name = (f) => f"); // tsx wraps named functions; see HANDOVER.md
      await frame.evaluate(bundle.outputFiles[0].text + "\n;window.K = K;"); // evaluate() is not subject to the page CSP
      out.push(await frame.evaluate(() => {
        const K = (window as unknown as { K: { detectAts: (l: Location, d: Document) => { id: string }; detectGate: (d: Document, ats: string) => { kind: string } | null } }).K;
        const ats = K.detectAts(location, document).id;
        return { ats, gate: K.detectGate(document, ats)?.kind ?? null, url: location.href.slice(0, 90) };
      }));
    } catch { /* a frame that went away, or one we may not script */ }
  }
  return out;
}

let wrong = 0;
for (const name of names) {
  const t = TARGETS[name];
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, locale: "en-US" });
  try {
    await page.goto(t.url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    for (const sel of t.clicks ?? []) {
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      // Some custom buttons never report "stable" to Playwright even though the click lands.
      await page.locator(sel).first().click({ timeout: 15_000 }).catch(() => {});
    }
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    // The gate can take a moment to replace the posting: poll for it rather than sleep.
    let seen = await look(page);
    for (let i = 0; i < 12 && !seen.some((s) => s.gate); i++) { await page.waitForTimeout(1000); seen = await look(page); }
    const hit = seen.find((s) => s.gate) ?? seen[0];
    const ok = !!hit && hit.gate === t.gate && hit.ats === t.ats;
    if (!ok) wrong++;
    console.log(`${ok ? "  ✓" : "  ✗"} ${name.padEnd(16)} ${String(hit?.ats).padEnd(16)} gate: ${String(hit?.gate).padEnd(10)} ${ok ? "" : `(expected ${t.ats} / ${t.gate})`} ${hit?.url ?? page.url().slice(0, 90)}`);
  } catch (e) {
    wrong++;
    console.log(`  ✗ ${name.padEnd(16)} ERROR ${(e as Error).message.split("\n")[0]} · at ${page.url().slice(0, 90)}`);
  } finally {
    await page.close();
  }
}
await browser.close();
console.log(wrong ? `\n${wrong} of ${names.length} not as expected` : `\nAll ${names.length} gates recognised`);
process.exit(wrong ? 1 : 0);
