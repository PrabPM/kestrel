import { readFileSync } from "node:fs";
import { autofill, check, eq, failed, here, launch, readPanel, reportReady, startApi } from "./harness";

/**
 * Walks the practice Workday flow under a real *.myworkdayjobs.com URL with the
 * built extension. Assertions read the application's own state on the Review
 * step — i.e. what would be submitted — not what the inputs display.
 */
const URL = "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/San-Francisco/Senior-Product-Manager_JR100/apply/applyManually";
const next = "[data-automation-id='pageFooterNextButton']";

async function pick(page: import("playwright").Page, buttonId: string, option: string) {
  await page.locator(`#${buttonId}`).click();
  await page.locator(`[role='option']`, { hasText: new RegExp(`^${option}$`) }).click();
}

async function run(strict: boolean) {
  console.log(`\nWorkday practice flow${strict ? " (strict: synthetic events ignored → page-world bridge)" : ""}`);
  const { server, recorded } = startApi();
  const context = await launch();
  try {
    const html = readFileSync(here("../../web/public/practice/workday.html"), "utf8");
    await context.route("https://acme.wd5.myworkdayjobs.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: html }));
    const page = await context.newPage();
    await page.goto(URL + (strict ? "?strict=1" : ""));
    const state = () => page.evaluate(() => (window as unknown as { __state: Record<string, any> }).__state);
    const step = () => page.locator("[data-automation-id='progressBarActiveStep'] label").innerText();

    // ---- step 1 -----------------------------------------------------------
    await autofill(page);
    let s = await state();
    eq("first name reaches framework state", s.info.firstName, "Maya");
    eq("last name", s.info.lastName, "Raman");
    eq("address", [s.info.address1, s.info.city, s.info.postalCode], ["500 Example Street", "San Francisco", "94107"]);
    eq("state dropdown", s.info.state, "California");
    eq("phone type dropdown", s.info.phoneType, "Mobile");
    eq("country phone code prompt, from the profile's country", s.info.phoneCode, "United States of America (+1)");
    eq("phone number", s.info.phone, "4155550134");
    eq("source prompt (search + pick)", s.info.source, "Company Website");
    eq("previous-worker radio from the standing answer", s.info.previousWorker, "No");
    eq("preselected country left alone", s.info.country, "United States of America");
    if (strict) { await context.close(); server.close(); return; }

    await page.locator(next).click();
    eq("advanced to step 2 with no validation errors", await step(), "My Experience");

    // ---- step 2: continuous fill kicks in by itself -------------------------
    await reportReady(page, "My Experience");
    s = await state();
    eq("two work blocks were added", s.work.length, 2);
    eq("work 1", [s.work[0].title, s.work[0].company, s.work[0].current, s.work[0].from], ["Senior Product Manager", "Northwind Labs", true, { Month: "03", Year: "2022" }]);
    eq("work 2 dates via keystrokes", [s.work[1].from, s.work[1].to], [{ Month: "07", Year: "2019" }, { Month: "02", Year: "2022" }]);
    check("role description carries the bullets", /usage-based billing roadmap/.test(s.work[1].description));
    eq("two education blocks", s.education.length, 2);
    eq("education 1", [s.education[0].school, s.education[0].degree, s.education[0].field, s.education[0].gpa, s.education[0].to], ["Stanford University", "MBA", "Business Administration", "3.8", { Year: "2019" }]);
    eq("education 2", [s.education[1].school, s.education[1].degree, s.education[1].field], ["University of Illinois Urbana-Champaign", "Master's Degree", "Computer Science"]);
    check("resume attached", /Maya_Raman_Resume\.pdf/.test(s.resume), s.resume);
    eq("linkedin", s.linkedin, "https://www.linkedin.com/in/maya-raman-example");
    await page.locator(next).click();
    eq("advanced to step 3", await step(), "Application Questions");

    // ---- step 3 -------------------------------------------------------------
    await reportReady(page, "Application Questions");
    s = await state();
    eq("authorized / sponsorship / over 18 from profile", [s.questions.authorized, s.questions.sponsorship, s.questions.over18], ["Yes", "No", "Yes"]);
    eq("non-compete is left untouched", s.questions.nonCompete, "");
    eq("salary", s.questions.salary, "190000");
    let items = await readPanel(page);
    check("non-compete reported as needs-you", items.some((i) => i.status === "needs_you" && /non-compete/i.test(i.label)));
    await page.getByTestId("kestrel-draft").click();
    await page.getByTestId("kestrel-insert").first().click();
    s = await state();
    check("accepted AI draft lands in framework state", /^DRAFT for: What interests you/.test(s.questions.interest), s.questions.interest);
    eq("draft request carried the job", [recorded.drafts[0]?.job.company, recorded.drafts[0]?.questions.length], ["Acme", 1]);
    await pick(page, "input-q-noncompete", "No"); // the candidate answers this one
    await page.locator(next).click();
    eq("advanced to step 4", await step(), "Voluntary Disclosures");

    // ---- step 4 -------------------------------------------------------------
    await reportReady(page, "Voluntary Disclosures");
    s = await state();
    eq("EEO from explicit profile answers", [s.disclosures.gender, s.disclosures.hispanic, s.disclosures.ethnicity, s.disclosures.veteran], ["Female", "No", "Asian (United States of America)", "I AM NOT A VETERAN"]);
    eq("terms checkbox never ticked by Kestrel", s.disclosures.terms, false);
    await page.locator("#termsAndConditions--acceptTermsAndAgreements").check();
    await page.locator(next).click();
    eq("advanced to step 5", await step(), "Self Identify");

    // ---- step 5 -------------------------------------------------------------
    await reportReady(page, "Self Identify");
    s = await state();
    // "Today" where the browser is (the harness puts it in Los Angeles), not where this script runs.
    const [mm, dd, yyyy] = new Date().toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit", year: "numeric" }).split("/");
    const now = { getMonth: () => Number(mm) - 1, getDate: () => Number(dd), getFullYear: () => Number(yyyy) };
    eq("self-id name", s.selfId.name, "Maya Raman");
    eq("self-id date is today", s.selfId.date, { Month: String(now.getMonth() + 1).padStart(2, "0"), Day: String(now.getDate()).padStart(2, "0"), Year: String(now.getFullYear()) });
    eq("disability: decline, as set in profile", s.selfId.disability, "I do not want to answer");
    await page.locator(next).click();
    eq("reached review", await step(), "Review");

    // ---- tracker ------------------------------------------------------------
    await page.getByTestId("kestrel-applied").click();
    await page.getByText("In your tracker").waitFor();
    eq("application logged", [recorded.logged[0]?.status, recorded.logged[0]?.ats, recorded.logged[0]?.company], ["applied", "workday", "Acme"]);
    items = await readPanel(page);
    console.log(`  (panel on review step lists ${items.length} items)`);
  } finally {
    await context.close();
    server.close();
  }
}

/** The extension's own "press Next when a step is complete": it walks on by itself and stops where the candidate is needed. */
async function runAdvance() {
  console.log("\nWorkday practice flow (the extension presses Next itself)");
  const { server } = startApi();
  const context = await launch({ advance: true });
  try {
    const html = readFileSync(here("../../web/public/practice/workday.html"), "utf8");
    await context.route("https://acme.wd5.myworkdayjobs.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: html }));
    const page = await context.newPage();
    await page.goto(URL);
    const state = () => page.evaluate(() => (window as unknown as { __state: Record<string, any> }).__state);
    const step = () => page.locator("[data-automation-id='progressBarActiveStep'] label").innerText();

    await autofill(page); // the candidate's one click
    await page.locator("[data-automation-id='progressBarActiveStep'] label", { hasText: "Application Questions" }).waitFor({ timeout: 90_000 });
    await reportReady(page, "Application Questions");
    const s = await state();
    eq("step 1 was saved before moving on", [s.info.firstName, s.info.phoneType, s.info.source], ["Maya", "Mobile", "Company Website"]);
    eq("step 2 was filled and saved too", [s.work.length, s.education.length], [2, 2]);
    check("it says why it stopped", /Stopped on this step: 1 required answer is yours/.test(await page.locator(".note.ok").innerText().catch(() => "")));
    await page.waitForTimeout(2500);
    eq("and it stays on the step that needs the candidate", await step(), "Application Questions");
    eq("the question it will not answer is still blank", s.questions.nonCompete, "");
  } finally {
    await context.close();
    server.close();
  }
}

await run(false);
await run(true);
await runAdvance();
console.log(failed() ? `\n${failed()} check(s) failed` : "\nAll checks passed");
process.exit(failed() ? 1 : 0);
