import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { BrowserContext, Page } from "playwright";
import { PORT, check, eq, failed, here, launch, startApi } from "./harness";

/**
 * The account an employer's site asks for before its form, on the practice Workday flow served under a
 * real *.myworkdayjobs.com address (?account=…): Create Account, Sign In, the chooser in front of them,
 * a password the site refuses, and an account that has to be confirmed by email first.
 *
 * The candidate here has allowed it (ACCOUNT=1, ACKNOWLEDGE=1 — see harness.ts). The passwords are made
 * up when the test starts, are never printed, and belong to accounts that exist only in the practice
 * form's own storage in the throwaway test browser. Nothing here touches a real site.
 */
process.env.ACCOUNT = "1";
process.env.ACKNOWLEDGE = "1";
const BASE = "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/San-Francisco/Senior-Product-Manager_JR100/apply/applyManually";
const made = () => `Kp-${randomBytes(6).toString("hex")}-A1!`;

type Acct = { created: number; signedIn: number; refused: number; robot: boolean; email: string; page: string };
const acct = (page: Page) => page.evaluate(() => (window as unknown as { __account: Acct }).__account);
const info = (page: Page) => page.evaluate(() => (window as unknown as { __state: { info: { firstName: string; lastName: string } } }).__state.info);
const savePassword = async (context: BrowserContext, password: string) => {
  const sw = context.serviceWorkers()[0];
  // Through the same door the toolbar popup uses.
  const page = await context.newPage();
  await page.goto(`chrome-extension://${new URL(sw.url()).host}/popup.html`);
  await page.getByTestId("account-password").fill(password);
  await page.getByRole("button", { name: /Save in this browser|Replace/ }).click();
  await page.getByText(/A job-site password is saved/).waitFor();
  await page.close();
};
/** The older password, for accounts made under it before: saved beside the job-site password, in the same popup. */
const saveOlder = async (context: BrowserContext, older: string) => {
  const sw = context.serviceWorkers()[0];
  const page = await context.newPage();
  await page.goto(`chrome-extension://${new URL(sw.url()).host}/popup.html`);
  await page.getByTestId("account-fallback").fill(older);
  await page.getByRole("button", { name: /Save older password|Replace older password/ }).click();
  await page.getByText(/An older password is saved too/).waitFor();
  await page.close();
};
/** Nothing is pressed: the extension meets the account page by itself. Resolves when it has stopped working on the page. */
async function fillAndWait(page: Page) {
  // Either the form behind the account page gets filled, or the panel says why it stopped.
  await page.waitForFunction(() => {
    const w = window as unknown as { __account: Acct; __state: { info: { firstName: string } } };
    const note = document.querySelector("div[data-kestrel-ui]")?.shadowRoot?.querySelector("[data-testid='kestrel-gate']")?.textContent ?? "";
    return (!w.__account.page && !!w.__state.info.firstName) || /Try again|yourself|did not accept|would not create/.test(note);
  }, null, { timeout: 90_000, polling: 300 }).catch(async (e) => {
    const panel = await page.evaluate(() => (document.querySelector("div[data-kestrel-ui]")?.shadowRoot?.textContent ?? "(no panel)").replace(/\s+/g, " ").slice(0, 400));
    console.log(`  (stuck) account: ${JSON.stringify(await acct(page))} · panel: ${panel}`);
    throw e;
  });
}
const gateNote = (page: Page) => page.evaluate(() => document.querySelector("div[data-kestrel-ui]")?.shadowRoot?.querySelector("[data-testid='kestrel-gate']")?.textContent ?? "");

const { server, recorded } = startApi();
const context = await launch();
try {
  const html = readFileSync(here("../../web/public/practice/workday.html"), "utf8");
  await context.route("https://acme.wd5.myworkdayjobs.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: html }));
  const password = made();
  await savePassword(context, password);

  console.log("\n1. First visit: the site shows Create Account");
  let page = await context.newPage();
  await page.goto(`${BASE}?account=1`);
  await fillAndWait(page);
  let a = await acct(page);
  eq("the account was created, once, with the candidate's email", [a.created, a.email, a.refused], [1, "maya.raman@example.com", 0]);
  check("the box for robots was left empty", !a.robot);
  eq("…and the form behind it was filled", [(await info(page)).firstName, (await info(page)).lastName], ["Maya", "Raman"]);
  await page.close();

  console.log("\n2. Second visit: the account exists, so it is signed in to instead");
  page = await context.newPage();
  await page.goto(`${BASE}?account=1`);
  await fillAndWait(page);
  a = await acct(page);
  eq("signed in, nothing created, nothing refused", [a.signedIn, a.created, a.refused], [1, 0, 0]);
  eq("the form was filled", (await info(page)).firstName, "Maya");
  await page.close();

  console.log("\n3. A site that opens on “Sign in with Google / LinkedIn / email”");
  page = await context.newPage();
  await page.goto(`${BASE}?account=chooser`);
  await fillAndWait(page);
  a = await acct(page);
  eq("took the email route and signed in", [a.signedIn, a.refused], [1, 0]);
  check("never pressed Google or LinkedIn", !a.robot);
  await page.close();

  console.log("\n4. Autopilot, opening the posting itself");
  // A tab the extension opens loads before the test can stand in for the address, so this one is the
  // practice form as the app serves it: another site, as far as the browser is concerned, with no account yet.
  recorded.queue.push({ id: "run-account", url: `http://localhost:${PORT}/practice/workday.html?account=1`, title: "Senior Product Manager, AI Platform" });
  const app = await context.newPage();
  await app.goto(`http://localhost:${PORT}/`);
  await app.waitForTimeout(800);
  const opened = context.waitForEvent("page");
  await app.evaluate(() => window.postMessage({ source: "kestrel-app", type: "autopilot", action: "start" }, location.origin));
  page = await opened;
  const t0 = Date.now();
  while (!recorded.results.length && Date.now() - t0 < 150_000) await app.waitForTimeout(500);
  if (process.env.VERBOSE) console.log(`  tab: ${page.url().slice(0, 120)} · results: ${JSON.stringify(recorded.results)} · pages: ${context.pages().map((p) => p.url().slice(0, 60)).join(" | ")}`);
  a = (await acct(page).catch(() => null)) ?? ({ signedIn: -1, created: -1, refused: -1 } as Acct);
  eq("Autopilot created the account on the way", [a.signedIn, a.created, a.refused], [0, 1, 0]);
  const res = recorded.results[0];
  check("…and carried on into the application (it stops at the non-compete question, which is the candidate's)", !!res && res.stop === "blockers" && /non-compete/i.test(res.reason), JSON.stringify(res));
  const steps = (await page.evaluate(() => (window as unknown as { __state?: { step: number; work: unknown[] } }).__state).catch(() => null)) ?? { step: -1, work: [] };
  check("steps 1 and 2 were filled and saved before it stopped", steps.step >= 2 && steps.work.length === 2, JSON.stringify({ step: steps.step, work: steps.work.length }));
  await page.close().catch(() => {});
  await app.close();

  console.log("\n5. The saved password is not the account's: one try each way, then it stops");
  await savePassword(context, made());
  page = await context.newPage();
  await page.goto(`${BASE}?account=1`);
  await fillAndWait(page);
  a = await acct(page);
  eq("create was refused (the account exists), sign-in was refused, and nothing was tried a third time", [a.created, a.signedIn, a.refused], [0, 0, 2]);
  const why = await gateNote(page);
  check("the panel says why", /did not accept your saved email and password/i.test(why), why);
  check("…without showing the password", !why.includes(password));
  eq("the form was not filled", (await info(page)).firstName, "");
  await page.close();

  console.log("\n5b. The older password is saved too: one sign-in with it, once the site says the account exists");
  await saveOlder(context, password);
  page = await context.newPage();
  await page.goto(`${BASE}?account=1`);
  await fillAndWait(page);
  a = await acct(page);
  eq("create refused (it exists), the job-site password refused, then signed in with the older one", [a.created, a.refused, a.signedIn], [0, 2, 1]);
  eq("…and the form behind it was filled", (await info(page)).firstName, "Maya");
  await page.waitForTimeout(3500); // the tab tells the extension it is through once the form has stayed a form
  const kept = await context.serviceWorkers()[0].evaluate(async () => ((await chrome.storage.local.get("account")).account as { fallbackSites?: Record<string, number> }).fallbackSites ?? {});
  check("the site is remembered as one the older password gets into", !!kept["acme.wd5.myworkdayjobs.com"], JSON.stringify(Object.keys(kept)));
  await page.close();

  console.log("\n5c. Next visit: the older password goes first there, and nothing is refused");
  page = await context.newPage();
  await page.goto(`${BASE}?account=1`);
  await fillAndWait(page);
  a = await acct(page);
  eq("signed in once, nothing created, nothing refused", [a.signedIn, a.created, a.refused], [1, 0, 0]);
  eq("the form was filled", (await info(page)).firstName, "Maya");
  await page.close();

  console.log("\n5d. An older password that is not the account's either: each tried as before, then a clear stop");
  await saveOlder(context, made());
  page = await context.newPage();
  await page.goto(`${BASE}?account=1`);
  await fillAndWait(page);
  a = await acct(page);
  eq("nothing signed in, nothing created", [a.signedIn, a.created], [0, 0]);
  const neither = await gateNote(page);
  check("the panel says neither password was accepted", /Neither of your saved passwords was accepted/.test(neither), neither);
  check("…without showing either password", !neither.includes(password));
  eq("the form was not filled", (await info(page)).firstName, "");
  await page.close();

  console.log("\n6. A site that wants the email confirmed before the account works");
  page = await context.newPage();
  await page.goto(`${BASE}?account=verify`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await fillAndWait(page);
  a = await acct(page);
  eq("the account was created", [a.created, a.refused], [1, 0]);
  check("and Kestrel stopped at the confirmation, saying so", /emailed you a link or a code/i.test(await gateNote(page)), await gateNote(page));
  await page.close();
} finally {
  await context.close();
  server.close();
}
console.log(failed() ? `\n${failed()} check(s) failed` : "\nAll checks passed");
process.exit(failed() ? 1 : 0);
