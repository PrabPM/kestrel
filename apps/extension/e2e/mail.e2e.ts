import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { BrowserContext, Page } from "playwright";
import { PORT, check, eq, failed, here, launch, startApi } from "./harness";

/**
 * The email an employer's site sends to confirm the candidate's address, read from their mailbox:
 *   - Workday: the account is created, the site emails an activation link, Kestrel opens it in the same
 *     tab, signs in and fills the form (by hand, and under Autopilot);
 *   - Oracle Recruiting: the email is given, the site emails a code, Kestrel types it (one digit per box);
 *   - and what it refuses: messages from before it asked, another site's link, someone else's mailbox,
 *     and no Gmail connected at all.
 *
 * The mailbox is a stand-in served by the test API (e2e builds: KESTREL_MAIL_STUB=1); everything else is
 * the built extension in real Chromium. The messages have the shape of real Workday and Oracle messages
 * (test/fixtures/mail). Nothing here touches a real site or a real mailbox.
 */
process.env.ACCOUNT = "1";
process.env.ACKNOWLEDGE = "1";
const WD_HOST = "acme.wd5.myworkdayjobs.com";
const BASE = `https://${WD_HOST}/en-US/Careers/job/San-Francisco/Senior-Product-Manager_JR100/apply/applyManually`;
const OR_HOST = "fa-acme.fa.us2.oraclecloud.com";
const OR_URL = `https://${OR_HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/1943/apply/email`;
const made = () => `Kp-${randomBytes(6).toString("hex")}-A1!`;

type Acct = { created: number; signedIn: number; refused: number; activated: number; pendingToken: string; page: string };
const acct = (page: Page) => page.evaluate(() => (window as unknown as { __account: Acct }).__account).catch(() => null);
const firstName = (page: Page) => page.evaluate(() => (window as unknown as { __state: { info: { firstName: string } } }).__state.info.firstName).catch(() => "");
const gateNote = (page: Page) => page.evaluate(() => document.querySelector("div[data-kestrel-ui]")?.shadowRoot?.querySelector("[data-testid='kestrel-gate']")?.textContent ?? "").catch(() => "");
async function until<T>(what: string, f: () => Promise<T>, ok: (v: T) => boolean, ms = 120_000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = await f();
    if (ok(v)) return v;
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(v)}`);
    await new Promise((r) => setTimeout(r, 400));
  }
}
const popup = async (context: BrowserContext) => {
  const sw = context.serviceWorkers()[0];
  const p = await context.newPage();
  await p.goto(`chrome-extension://${new URL(sw.url()).host}/popup.html`);
  return p;
};
const savePassword = async (context: BrowserContext, password: string) => {
  const p = await popup(context);
  await p.getByTestId("account-password").fill(password);
  await p.getByRole("button", { name: /Save in this browser|Replace/ }).click();
  await p.getByText(/A job-site password is saved/).waitFor();
  await p.close();
};
const setMailbox = (context: BrowserContext, value: unknown) =>
  context.serviceWorkers()[0].evaluate((v) => (v ? chrome.storage.local.set({ gmail: v }) : chrome.storage.local.remove("gmail")), value);

/** A page in the shape of Oracle Recruiting's email check, its emailed code (one box per digit), and the form behind them. */
const ORACLE_PAGE = `<!doctype html><html><head><title>Apply - Acme Careers</title></head><body data-route="apply-flow">
<main id="root"></main>
<script>
  const O = window.__oracle = { code: "", verified: 0, tries: 0 };
  const root = document.getElementById("root");
  const h = (html) => { root.innerHTML = html; };
  function email(error) {
    h('<quick-email-verification-form><form id="f"><h2>Apply for Product Manager I</h2>' + (error ? '<div role="alert">' + error + '</div>' : '') +
      '<label for="em">Email Address</label><input id="em" name="primary-email" type="email">' +
      '<div><input type="checkbox" id="legal-disclaimer-checkbox"><label for="legal-disclaimer-checkbox">I agree with the terms and conditions</label></div>' +
      '<button type="submit" class="apply-flow-pagination__button">Next</button></form></quick-email-verification-form>');
    document.getElementById("f").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!document.getElementById("legal-disclaimer-checkbox").checked) return email("Accept the terms to continue.");
      O.email = document.getElementById("em").value;
      O.code = String(100000 + Math.floor(Math.random() * 900000));
      O.sentAt = Date.now();
      pin();
    });
  }
  function pin(error) {
    let boxes = "";
    for (let i = 0; i < 6; i++) boxes += '<input class="pin-code-input" type="text" inputmode="numeric" maxlength="1" aria-label="Digit ' + (i + 1) + '">';
    h('<quick-email-verification-form><form id="p"><h2>Confirm your identity</h2><p>We sent a verification code to ' + O.email + '. Enter the code to continue.</p>' +
      (error ? '<div role="alert">' + error + '</div>' : '') + '<div class="pin-code">' + boxes + '</div><button type="submit">Verify</button></form></quick-email-verification-form>');
    document.getElementById("p").addEventListener("submit", (e) => {
      e.preventDefault();
      O.tries++;
      const got = Array.from(document.querySelectorAll(".pin-code-input")).map((b) => b.value).join("");
      if (got !== O.code) return pin("The code is not valid.");
      O.verified++;
      form();
    });
  }
  function form() {
    h('<form id="app"><h2>Contact Information</h2><label for="fn">First Name</label><input id="fn" name="firstName">' +
      '<label for="ln">Last Name</label><input id="ln" name="lastName"><label for="mail">Email</label><input id="mail" type="email" name="email">' +
      '<label for="ph">Phone Number</label><input id="ph" type="tel" name="phone"><button type="button">Next</button></form>');
  }
  email();
</script></body></html>`;

const wdMessage = (token: string, at: number, host = WD_HOST, id = `wd-${token.slice(0, 6)}`) => ({
  id, receivedAt: at, from: "Workday@acme.example", subject: "Verify your candidate account", text: "",
  html: `<div>Click this link to confirm your email address and complete setup for your candidate account<br>https://${host}/en-US/Careers/activate/${token}/?redirect=%2Fen-US%2FCareers%2Fjob%2FSan-Francisco%2FSenior-Product-Manager_JR100%2Fapply%2FapplyManually<br>The link will expire after 24 hours.</div>`,
});
const orMessage = (code: string, at: number, host = OR_HOST, id = `or-${code}`) => ({
  id, receivedAt: at, from: "acme.fa.sender@oracle.acme.example", subject: "Confirm your identity for job Product Manager I - 1943", text: "",
  html: `Hello, Maya,<br><br>We need you to confirm your identity so that your job application is considered for the job Product Manager I - 1943.<br><br>Confirm your identity using this code: ${code}.<br><br>The code expires in 10 minutes.<br><br>If you want to manage your profile and application, go to your <a href="https://${host}:443/hcmUI/CandidateExperience/s/abc">candidate self service page</a>.`,
});

const { server, recorded } = startApi();
const context = await launch();
try {
  const html = readFileSync(here("../../web/public/practice/workday.html"), "utf8");
  await context.route(`https://${WD_HOST}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: html }));
  await context.route(`https://${OR_HOST}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: ORACLE_PAGE }));
  await savePassword(context, made());

  console.log("\n1. No Gmail connected: Kestrel stops at the confirmation and says how to let it go on");
  let page = await context.newPage();
  await page.goto(`${BASE}?account=verify`);
  let note = await until("the panel to stop", () => gateNote(page), (n) => /emailed you a link or a code/.test(n), 90_000);
  check("it says the site emailed a link or code, and that connecting Gmail lets Kestrel do it", /Connect Gmail/.test(note), note);
  eq("the mailbox was never read", recorded.mailReads, 0);
  await page.close();

  console.log("\n2. Connected (from the toolbar popup, as a person would)");
  const p = await popup(context);
  await p.getByTestId("gmail-connect").click();
  const status = await p.getByTestId("gmail-status").textContent();
  check("the popup says whose mail it reads", /maya\.raman@example\.com/.test(status ?? ""), status ?? "");
  await p.close();

  console.log("\n3. Workday: account created, activation link emailed, opened, signed in, form filled");
  page = await context.newPage();
  await page.goto(`${BASE}?account=verify`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const asked = Date.now();
  const token = (await until("the account to be created", () => acct(page), (a) => !!a?.pendingToken, 90_000))!.pendingToken;
  // Already in the mailbox: an older message with a link that still looks valid, and a newer one from another tenant.
  recorded.mail = [wdMessage("oldtoken000000000000", asked - 20 * 60_000), wdMessage("othertenant000000000", asked + 1000, "nvidia.wd5.myworkdayjobs.com")];
  await page.waitForTimeout(6000);
  check("neither the old message nor another site's was used", (await acct(page))?.activated === 0 && !page.url().includes("/activate/"), page.url());
  check("…and the extension was looking", recorded.mailReads > 0, String(recorded.mailReads));
  recorded.mail.push(wdMessage(token, Date.now()));
  await until("the form behind the account page", async () => ({ a: await acct(page), first: await firstName(page) }), (x) => !!x.first, 120_000);
  const a = await acct(page);
  check("the link from the email was opened in the same tab", page.url().includes(`/activate/${token}/`), page.url());
  eq("the account was activated once and signed in to once, with nothing refused", [a?.activated, a?.signedIn, a?.refused], [1, 1, 0]);
  eq("the form was filled", await firstName(page), "Maya");
  await page.close();

  console.log("\n4. A mailbox that is not the candidate's is not read for them");
  await setMailbox(context, { email: "someone.else@example.com", clientId: "stub" });
  // A new password forgets which sites have an account, so the practice site is met as new again.
  await savePassword(context, made());
  page = await context.newPage();
  await page.goto(`${BASE}?account=verify`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  note = await until("the panel to stop", () => gateNote(page), (n) => /connected to/.test(n), 90_000);
  check("it says which mailbox is connected and which the application uses", /someone\.else@example\.com.*maya\.raman@example\.com/.test(note), note);
  check("and opened no link", !page.url().includes("/activate/"), page.url());
  await page.close();
  await setMailbox(context, { email: "maya.raman@example.com", clientId: "stub" });

  console.log("\n5. Oracle Recruiting: email given, code emailed, typed one digit per box, form filled");
  recorded.mail = [];
  page = await context.newPage();
  await page.goto(OR_URL);
  const code = await until("the code to be sent", () => page.evaluate(() => (window as unknown as { __oracle: { code: string } }).__oracle.code), (c) => !!c, 90_000);
  const sentAt = await page.evaluate(() => (window as unknown as { __oracle: { sentAt: number } }).__oracle.sentAt);
  // Another employer's code arrives too, a little later: it must not be the one typed.
  recorded.mail = [orMessage(code, sentAt + 2000), orMessage("999999", sentAt + 4000, "ejep.fa.us2.oraclecloud.com")];
  await until("the form behind the code", () => page.inputValue("#fn").catch(() => ""), (v) => v === "Maya", 120_000).catch(async (e) => {
    const diag = await page.evaluate(() => ({ o: (window as unknown as { __oracle: unknown }).__oracle, root: document.getElementById("root")?.innerHTML.slice(0, 500), panel: (document.querySelector("div[data-kestrel-ui]")?.shadowRoot?.textContent ?? "(no panel)").replace(/\s+/g, " ").slice(0, 400) }));
    console.log("  (stuck)", JSON.stringify(diag), "reads:", recorded.mailReads);
    throw e;
  });
  const o = await page.evaluate(() => (window as unknown as { __oracle: { verified: number; tries: number } }).__oracle);
  eq("the right code was accepted on the first try", [o.verified, o.tries], [1, 1]);
  eq("and the form behind it was filled", await page.inputValue("#ln"), "Raman");
  await page.close();

  console.log("\n6. Autopilot, through Workday's emailed link");
  recorded.mail = [];
  recorded.results.length = 0;
  recorded.queue.push({ id: "run-verify", url: `http://localhost:${PORT}/practice/workday.html?account=verify`, title: "Senior Product Manager, AI Platform" });
  const app = await context.newPage();
  await app.goto(`http://localhost:${PORT}/`);
  await app.waitForTimeout(800);
  const opened = context.waitForEvent("page");
  await app.evaluate(() => window.postMessage({ source: "kestrel-app", type: "autopilot", action: "start" }, location.origin));
  page = await opened;
  const t2 = (await until("Autopilot to create the account", () => acct(page), (x) => !!x?.pendingToken, 120_000))!.pendingToken;
  recorded.mail = [{
    id: "ap-1", receivedAt: Date.now(), from: "Workday@acme.example", subject: "Verify your candidate account", text: "",
    html: `Click this link to confirm your email address and complete setup for your candidate account<br>http://localhost:${PORT}/practice/workday.html?account=activate&amp;token=${t2}<br>The link will expire after 24 hours.`,
  }];
  const t0 = Date.now();
  while (!recorded.results.length && Date.now() - t0 < 180_000) await app.waitForTimeout(500);
  const res = recorded.results[0];
  const a2 = await acct(page);
  check("Autopilot opened the link, signed in and carried on into the application (to the non-compete question, which is the candidate's)", !!res && res.stop === "blockers" && /non-compete/i.test(res.reason), JSON.stringify(res));
  eq("activated and signed in once each", [a2?.activated, a2?.signedIn, a2?.refused], [1, 1, 0]);
  await page.close().catch(() => {});
  await app.close();

  console.log("\n6b. Employers' replies, read in the browser: only verdicts leave it");
  recorded.refs = [{ id: "app-acme-spm", company: "Acme", title: "Senior Product Manager" }, { id: "app-globex", company: "Globex", title: "Product Manager" }];
  const now = Date.now();
  recorded.mail = [
    { id: "r1", receivedAt: now - 3600_000, from: "Acme Recruiting <no-reply@us.greenhouse-mail.io>", subject: "Your application to Acme (private)", text: "Dear Maya, thank you for applying to the Senior Product Manager role. We have decided to move forward with other candidates.", html: "" },
    { id: "r2", receivedAt: now - 7200_000, from: "Jane at Globex <jane@globex.com>", subject: "Globex: next steps", text: "We would like to invite you to a video interview. Please pick a time: https://calendly.com/globex/30", html: "" },
    { id: "r3", receivedAt: now - 9000_000, from: "Mom <mom@example.com>", subject: "Dinner", text: "Call me", html: "" },
  ];
  const appPage = await context.newPage();
  await appPage.goto(`http://localhost:${PORT}/`);
  // What the Insights page does: ask the extension, through its bridge on the app's own page, to turn reply tracking on.
  const replies = await appPage.evaluate(() => new Promise<Record<string, unknown>>((resolve) => {
    addEventListener("message", (ev) => { if (ev.data?.source === "kestrel-ext" && ev.data.type === "outcomes") resolve(ev.data); });
    postMessage({ source: "kestrel-app", type: "outcomes", action: "on" }, location.origin);
  }));
  check("reply tracking is on, and it found two replies", replies.on === true && replies.found === 2, JSON.stringify(replies));
  const sent = recorded.outcomes.join("\n");
  const events = recorded.outcomes.flatMap((r) => (JSON.parse(r as string) as { events: Array<{ ref: string | null; kind: string; sender: string }> }).events);
  eq("each matched to its application, with its verdict", events.map((e) => [e.ref, e.kind, e.sender]).sort(), [["app-acme-spm", "rejection", "us.greenhouse-mail.io"], ["app-globex", "interview", "globex.com"]]);
  check("no subject, body, name, link or message id left the browser", !/Dear|Maya|private|calendly|jane@|Dinner|"r1"|"r2"/.test(sent), sent.slice(0, 300));
  const again = await appPage.evaluate(() => new Promise<Record<string, unknown>>((resolve) => {
    addEventListener("message", (ev) => { if (ev.data?.source === "kestrel-ext" && ev.data.type === "outcomes") resolve(ev.data); });
    postMessage({ source: "kestrel-app", type: "outcomes", action: "scan" }, location.origin);
  }));
  eq("looking again sends nothing twice", [again.found, recorded.outcomes.length], [2, 1]);
  await appPage.close();

  console.log("\n7. Disconnected from the popup: the next confirmation is the candidate's again");
  const p2 = await popup(context);
  await p2.getByRole("button", { name: "Disconnect Gmail" }).click();
  await p2.getByTestId("gmail-connect").waitFor();
  await p2.close();
  const reads = recorded.mailReads;
  await savePassword(context, made());
  page = await context.newPage();
  await page.goto(`${BASE}?account=verify`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  note = await until("the panel to stop", () => gateNote(page), (n) => /emailed you a link or a code/.test(n), 90_000);
  check("Kestrel stops and says so", /Connect Gmail/.test(note), note);
  eq("and the mailbox was not read again", recorded.mailReads, reads);
  await page.close();
} finally {
  await context.close();
  server.close();
}
console.log(failed() ? `\n${failed()} check(s) failed` : "\nAll checks passed");
process.exit(failed() ? 1 : 0);
