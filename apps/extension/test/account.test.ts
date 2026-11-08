import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { REDRAWN, accountStep, enterCode, needsOwnTab, readAccountPage, type Credentials, type StepOptions } from "../src/engine/account";
import { detectGate } from "../src/engine/gate";
import type { AtsId } from "../src/engine/ats";

/**
 * The account pages employers' sites put before their forms, as captured from the live sites
 * (test/fixtures/gates). The password here is made up for these tests and belongs to no account.
 */
const gate = (name: string, url: string) =>
  new JSDOM(readFileSync(fileURLToPath(new URL(`./fixtures/gates/${name}.html`, import.meta.url)), "utf8"), { url, pretendToBeVisual: true }).window.document;

const creds: Credentials = { email: "maya.raman@example.com", username: "mayaraman", password: "Test-only-Passw0rd!", firstName: "Maya", lastName: "Raman", phone: "4155550134" };
const fresh = (over: Partial<StepOptions> = {}): StepOptions => ({ mayAgree: true, tried: {}, known: false, ...over });
/** Records what was pressed instead of letting the page act on it. */
function presses(doc: Document): string[] {
  const out: string[] = [];
  doc.addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    if (el.tagName === "INPUT" && (el as HTMLInputElement).type === "checkbox") return;
    out.push(el.getAttribute("data-automation-id") || el.id || (el.textContent || "").trim().slice(0, 30));
    e.preventDefault();
  }, true);
  return out;
}
const val = (doc: Document, sel: string) => (doc.querySelector(sel) as HTMLInputElement).value;

describe("Workday's account pages (real markup)", () => {
  const url = "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/X/apply/applyManually";

  it("takes the email route on the chooser, never Google or LinkedIn", async () => {
    const doc = gate("workday-chooser", url);
    const pressed = presses(doc);
    const page = readAccountPage(doc, "workday")!;
    expect(page.mode).toBe("chooser");
    expect(await accountStep(page, creds, fresh())).toEqual({ ok: true, did: "chose_email" });
    expect(pressed).toEqual(["SignInWithEmailButton"]);
  });

  it("signs in with the saved email and password, through the layer that takes the click", async () => {
    const doc = gate("workday-sign-in", url);
    const pressed = presses(doc);
    const page = readAccountPage(doc, "workday")!;
    expect(page.mode).toBe("sign_in");
    const o = fresh();
    expect(await accountStep(page, creds, o)).toEqual({ ok: true, did: "signed_in" });
    expect(val(doc, "[data-automation-id='email']")).toBe(creds.email);
    expect(val(doc, "[data-automation-id='password']")).toBe(creds.password);
    expect(pressed).toEqual(["click_filter"]);
    expect(o.tried.signIn).toBe(true);
    // The field that exists to catch software stays empty.
    expect(val(doc, "[data-automation-id='beecatcher']")).toBe("");
  });

  it("never tries a password twice: a second visit to the sign-in form goes on to create the account instead", async () => {
    const doc = gate("workday-sign-in", url);
    const pressed = presses(doc);
    const r = await accountStep(readAccountPage(doc, "workday")!, creds, fresh({ tried: { signIn: true } }));
    expect(r).toEqual({ ok: true, did: "to_create" });
    expect(pressed).toEqual(["createAccountLink"]);
    expect(val(doc, "[data-automation-id='password']")).toBe("");
  });

  it("reads 'verify your account before you sign in' as waiting for the emailed link, not as a wrong password", async () => {
    const doc = gate("workday-sign-in", url);
    const alert = doc.createElement("div");
    alert.setAttribute("data-automation-id", "errorMessage");
    alert.textContent = "Verify your account before you sign in or request a verification email.";
    doc.body.prepend(alert);
    const pressed = presses(doc);
    const page = readAccountPage(doc, "workday")!;
    expect(page.awaitingEmail).toBe(true);
    const r = await accountStep(page, creds, fresh({ tried: { signIn: true, create: true }, known: true }));
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/emailed you a link or a code/) });
    expect(pressed).toEqual([]);
  });

  it("reads Workday's 'Account Activated' above the sign-in, after the emailed link, as good news, not a refusal (GHR, 8 Nov 2026)", () => {
    const doc = gate("workday-sign-in", "https://ghr.wd1.myworkdayjobs.com/us-emplsv/login/ok");
    const note = doc.createElement("div");
    note.setAttribute("data-automation-id", "errorMessage");
    note.textContent = "Account Activated";
    doc.body.prepend(note);
    const page = readAccountPage(doc, "workday")!;
    expect([page.mode, page.error, page.awaitingEmail]).toEqual(["sign_in", "", false]);
    // A real refusal still is one.
    note.textContent = "Your account has not been verified. Verify your account before you sign in or request a verification email.";
    expect(readAccountPage(doc, "workday")!.error).toMatch(/not been verified/);
  });

  it("finds the page's own way to ask for the confirmation email again, and only on a page that says the account is unconfirmed", () => {
    const doc = gate("workday-sign-in", url);
    expect(readAccountPage(doc, "workday")!.resend).toBeUndefined();
    const alert = doc.createElement("div");
    alert.setAttribute("data-automation-id", "errorMessage");
    alert.textContent = "Verify your account before you sign in or request a verification email.";
    const again = doc.createElement("button");
    again.textContent = "Request a verification email";
    doc.body.prepend(alert, again);
    const page = readAccountPage(doc, "workday")!;
    expect([page.awaitingEmail, page.resend]).toEqual([true, again]);
    // A code page's "Resend code" is never it.
    const code = new JSDOM(`<section><p>Enter the verification code we sent.</p><input autocomplete="one-time-code"><button>Resend code</button></section>`, { pretendToBeVisual: true }).window.document;
    expect(readAccountPage(code, "oracle")?.resend).toBeUndefined();
  });

  it("after a refused password on a site thought to have an account, goes on to Create Account once (the record may be stale: HP, 30 Oct 2026)", async () => {
    const doc = gate("workday-sign-in", url);
    const pressed = presses(doc);
    const r = await accountStep(readAccountPage(doc, "workday")!, creds, fresh({ tried: { signIn: true }, known: true }));
    expect(r).toEqual({ ok: true, did: "to_create" });
    expect(pressed).toEqual(["createAccountLink"]);
  });

  it("after creating the account, signs in to it once even though a sign-in was refused before it existed", async () => {
    const tried: { signIn?: boolean; create?: boolean } = { signIn: true };
    const make = gate("workday-create-account", url);
    expect(await accountStep(readAccountPage(make, "workday")!, creds, fresh({ tried }))).toEqual({ ok: true, did: "created" });
    expect(tried.signIn).toBe(false);
    const signIn = gate("workday-sign-in", url);
    expect(await accountStep(readAccountPage(signIn, "workday")!, creds, fresh({ tried }))).toEqual({ ok: true, did: "signed_in" });
  });

  it("stops, with a reason, when the password was refused and a new account was refused too", async () => {
    const doc = gate("workday-sign-in", url);
    const pressed = presses(doc);
    const r = await accountStep(readAccountPage(doc, "workday")!, creds, fresh({ tried: { signIn: true, create: true }, known: true }));
    expect(r.ok).toBe(false);
    expect(pressed).toEqual([]);
    expect(JSON.stringify(r)).not.toContain(creds.password);
  });

  it("creates the account: email, the password twice, the terms box, Create Account", async () => {
    const doc = gate("workday-create-account", url);
    const pressed = presses(doc);
    const page = readAccountPage(doc, "workday")!;
    expect(page.mode).toBe("create");
    expect(page.consents).toHaveLength(1);
    expect(await accountStep(page, creds, fresh())).toEqual({ ok: true, did: "created" });
    expect(val(doc, "[data-automation-id='email']")).toBe(creds.email);
    expect(val(doc, "[data-automation-id='password']")).toBe(creds.password);
    expect(val(doc, "[data-automation-id='verifyPassword']")).toBe(creds.password);
    expect((doc.querySelector("[data-automation-id='createAccountCheckbox']") as HTMLInputElement).checked).toBe(true);
    expect(pressed).toEqual(["click_filter"]);
    expect(val(doc, "[data-automation-id='beecatcher']")).toBe("");
  });

  it("does not accept an account's terms for a candidate who keeps acknowledgements to themselves", async () => {
    const doc = gate("workday-create-account", url);
    const pressed = presses(doc);
    const r = await accountStep(readAccountPage(doc, "workday")!, creds, fresh({ mayAgree: false }));
    expect(r.ok).toBe(false);
    expect(pressed).toEqual([]);
    expect(val(doc, "[data-automation-id='password']")).toBe("");
    expect((doc.querySelector("[data-automation-id='createAccountCheckbox']") as HTMLInputElement).checked).toBe(false);
  });

  it("signs in rather than creating when the account already exists, and says so when creating failed", async () => {
    const doc = gate("workday-create-account", url);
    const pressed = presses(doc);
    expect(await accountStep(readAccountPage(doc, "workday")!, creds, fresh({ known: true }))).toEqual({ ok: true, did: "to_sign_in" });
    expect(await accountStep(readAccountPage(doc, "workday")!, creds, fresh({ tried: { create: true, recreate: true } }))).toEqual({ ok: true, did: "to_sign_in" });
    expect(pressed).toEqual(["signInLink", "signInLink"]);
    expect((await accountStep(readAccountPage(doc, "workday")!, creds, fresh({ tried: { create: true, signIn: true } }))).ok).toBe(false);
  });

  it("presses Create Account once more when the first press got no answer at all, then signs in (WK and Clearesult, 30 Oct 2026)", async () => {
    const doc = gate("workday-create-account", url);
    const pressed = presses(doc);
    const tried: StepOptions["tried"] = { create: true };
    // Kestrel marked the site as having an account when it pressed Create: the record is not proof of one.
    expect(await accountStep(readAccountPage(doc, "workday")!, creds, fresh({ tried, known: true }))).toEqual({ ok: true, did: "created_again" });
    expect(pressed).toEqual(["click_filter"]);
    expect(val(doc, "[data-automation-id='password']")).toBe(creds.password);
    expect(await accountStep(readAccountPage(doc, "workday")!, creds, fresh({ tried, known: true }))).toEqual({ ok: true, did: "to_sign_in" });
  });

  it("an 'already exists' answer to Create Account goes to sign in, not to a second create", async () => {
    const doc = gate("workday-create-account", url);
    const err = doc.createElement("div");
    err.setAttribute("data-automation-id", "errorMessage");
    err.textContent = "An account with this email address already exists.";
    doc.body.prepend(err);
    const pressed = presses(doc);
    expect(await accountStep(readAccountPage(doc, "workday")!, creds, fresh({ tried: { create: true } }))).toEqual({ ok: true, did: "to_sign_in" });
    expect(pressed).toEqual(["signInLink"]);
  });

  it("types nothing into a form the page has drawn again since it was read", async () => {
    const doc = gate("workday-create-account", url);
    const pressed = presses(doc);
    const page = readAccountPage(doc, "workday")!;
    // Workday swaps the whole form for a fresh copy when the tab comes to the front.
    const form = page.password!.closest("form") ?? page.password!.parentElement!;
    form.replaceWith(form.cloneNode(true));
    expect(await accountStep(page, creds, fresh())).toEqual({ ok: false, reason: REDRAWN });
    expect(pressed).toEqual([]);
    const again = readAccountPage(doc, "workday")!;
    expect(await accountStep(again, creds, fresh())).toEqual({ ok: true, did: "created" });
  });

  it("asks for a password to be saved rather than typing an empty one", async () => {
    const doc = gate("workday-sign-in", url);
    const pressed = presses(doc);
    const r = await accountStep(readAccountPage(doc, "workday")!, { ...creds, password: "" }, fresh());
    expect(r).toMatchObject({ ok: false });
    expect(pressed).toEqual([]);
  });
});

describe("other systems' account pages (real markup)", () => {
  const cases: Array<{ name: string; ats: AtsId; url: string; mode: string }> = [
    { name: "icims-email", ats: "icims", url: "https://careers-acme.icims.com/jobs/1/x/login", mode: "email" },
    { name: "oracle-email", ats: "oracle", url: "https://acme.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1/apply/email", mode: "email" },
    { name: "successfactors-login", ats: "successfactors", url: "https://career5.successfactors.eu/careers?company=Acme", mode: "sign_in" },
    { name: "taleo-login", ats: "taleo", url: "https://acme.taleo.net/careersection/iam/accessmanagement/login.jsf", mode: "sign_in" },
    { name: "taleo-guest-email", ats: "taleo", url: "https://acme.taleo.net/careersection/x/applyasguest/applyAsGuestEmailPage.jsf", mode: "email" },
    { name: "ukg-login", ats: "ukg", url: "https://signin-us.ultipro.com/u/login", mode: "sign_in" },
    { name: "adp-wfn-identity", ats: "adp", url: "https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=x&jobId=1", mode: "email" },
  ];
  for (const c of cases) {
    it(`${c.name}: reads the page as "${c.mode}", fills what it asks for and presses its own button`, async () => {
      const doc = gate(c.name, c.url);
      expect(detectGate(doc, c.ats)).not.toBeNull();
      const pressed = presses(doc);
      // iCIMS and Oracle keep Next switched off until the email is in and the boxes are ticked: stand in for the page's script.
      doc.addEventListener("change", () => doc.querySelectorAll("[disabled]").forEach((b) => b.removeAttribute("disabled")));
      const page = readAccountPage(doc, c.ats)!;
      expect(page).not.toBeNull();
      expect(page.mode).toBe(c.mode);
      expect(page.submit, "the button that moves the page on").toBeTruthy();
      const r = await accountStep(page, creds, fresh());
      expect(r.ok).toBe(true);
      expect(pressed).toHaveLength(1);
      // Never a way in through another service, and never a control that is not this form's own.
      expect(pressed[0]).not.toMatch(/google|linkedin|facebook|guest|forgot|cancel|agree|close/i);
      const typed = Array.from(doc.querySelectorAll<HTMLInputElement>("input, textarea")).filter((i) => i.value && !/^(button|submit|checkbox|hidden)$/.test(i.type));
      // Only the account's own boxes were typed in: nothing in a bot trap or a CAPTCHA's answer field.
      for (const i of typed) expect(`${i.name} ${i.id}`).not.toMatch(/honey|captcha|website/i);
      if (c.mode === "sign_in") expect(typed.some((i) => i.type === "password" && i.value === creds.password)).toBe(true);
      else expect(typed.every((i) => i.value !== creds.password)).toBe(true);
    });
  }

  it("Taleo: signs in with the user name where the site asks for one", async () => {
    const doc = gate("taleo-login", "https://acme.taleo.net/careersection/iam/accessmanagement/login.jsf");
    presses(doc);
    await accountStep(readAccountPage(doc, "taleo")!, creds, fresh());
    expect(val(doc, "[id$='login-name1']")).toBe("mayaraman");
  });

  it("a bot wall is not an account page", () => {
    const doc = gate("smartrecruiters-botwall", "https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/1");
    expect(readAccountPage(doc, "smartrecruiters")).toBeNull();
  });
});

describe("a page that will not go on", () => {
  it("is left alone when its button stays switched off", async () => {
    const doc = gate("icims-email", "https://careers-acme.icims.com/jobs/1/x/login");
    const pressed = presses(doc);
    const o = fresh();
    const r = await accountStep(readAccountPage(doc, "icims")!, creds, o);
    expect(r.ok).toBe(false);
    expect(pressed).toEqual([]);
    expect(o.tried.email).toBeUndefined(); // nothing was sent, so it can be tried again once the page is ready
  });
});

describe("a bot check after the email", () => {
  it("says so, instead of 'did not move on', when the page is protected by hCaptcha", async () => {
    const doc = gate("icims-email", "https://careers-acme.icims.com/jobs/1/x/login");
    const badge = doc.createElement("div");
    badge.textContent = "Protected by hCaptcha";
    doc.body.append(badge);
    const page = readAccountPage(doc, "icims")!;
    expect(page.botCheck).toBe(true);
    const r = await accountStep(page, creds, fresh({ tried: { email: true } }));
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/bot check/) });
  });
});

describe("where the candidate's account may be used", () => {
  const at = (u: string) => { const x = new URL(u); return { hostname: x.hostname, pathname: x.pathname, search: x.search }; };
  it("is the pages candidates apply through", async () => {
    const { isCandidatePage } = await import("../src/engine/account");
    const yes: Array<[AtsId, string, string?]> = [
      ["workday", "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/X/apply/applyManually"],
      ["icims", "https://careers-acme.icims.com/jobs/1/engineer/login"],
      ["oracle", "https://acme.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1/apply/email"],
      ["taleo", "https://acme.taleo.net/careersection/iam/accessmanagement/login.jsf"],
      ["successfactors", "https://career5.successfactors.eu/career?company=Acme&career_ns=job_listing&career_job_req_id=1"],
      ["ukg", "https://recruiting.ultipro.com/ACME/JobBoard/0000/OpportunityDetail?opportunityId=1"],
      ["ukg", "https://signin-us.ultipro.com/u/login?state=abc"],
      ["adp", "https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=x&jobId=1"],
    ];
    for (const [ats, url, ref] of yes) expect(isCandidatePage(ats, at(url), ref ?? ""), url).toBe(true);
  });

  it("is never a staff sign-in on the same host, or a system that has no candidate accounts", async () => {
    const { isCandidatePage } = await import("../src/engine/account");
    const no: Array<[AtsId, string]> = [
      ["adp", "https://workforcenow.adp.com/theme/index.html"],
      ["successfactors", "https://performancemanager5.successfactors.eu/login?company=Acme"],
      ["icims", "https://acme.icims.com/platform/login"],
      ["ukg", "https://signin-us.ultipro.com/u/login"],
      ["greenhouse", "https://app.greenhouse.io/users/sign_in"],
      ["lever", "https://jobs.lever.co/acme/1/apply"],
      ["ashby", "https://jobs.ashbyhq.com/acme/1/application"],
      ["generic", "https://example.com/login"],
    ];
    for (const [ats, url] of no) expect(isCandidatePage(ats, at(url)), url).toBe(false);
    // The practice employer counts only under the Kestrel app's own /practice/ pages.
    expect(isCandidatePage("generic", at("http://localhost:3000/practice/workday.html"), "", true)).toBe(true);
    expect(isCandidatePage("generic", at("http://localhost:3000/login"), "", true)).toBe(false);
  });
});

describe("a notice in the way", () => {
  const notice = () => new JSDOM(`<!doctype html><body><div role="dialog"><p>Before you apply, read how we use your data.</p><sdf-button aria-label="Consent &amp; Continue" role="button">Consent &amp; Continue</sdf-button></div></body>`, { url: "https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=x&jobId=1", pretendToBeVisual: true }).window.document;

  it("ADP's privacy notice is a consent step, pressed only for a candidate who lets Kestrel accept such things", async () => {
    const doc = notice();
    expect(detectGate(doc, "adp")).toMatchObject({ kind: "consent" });
    const pressed = presses(doc);
    expect((await accountStep(readAccountPage(doc, "adp")!, creds, fresh({ mayAgree: false }))).ok).toBe(false);
    expect(pressed).toEqual([]);
    expect(await accountStep(readAccountPage(doc, "adp")!, creds, fresh())).toEqual({ ok: true, did: "agreed" });
    expect(pressed).toEqual(["Consent & Continue"]);
  });
});

describe("the page that waits for an emailed code", () => {
  const ORACLE = "https://fa-acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/apply/email";
  const page = (body: string) => new JSDOM(`<!doctype html><body>${body}</body>`, { url: ORACLE, pretendToBeVisual: true }).window.document;

  it("one box: finds it, types the code, presses Verify", async () => {
    const doc = page(`<quick-email-verification-form><form><p>We sent a verification code to m***@example.com. Enter the code to confirm your identity.</p>
      <label for="pin">Verification code</label><input id="pin" type="text" inputmode="numeric" autocomplete="one-time-code">
      <button type="submit">Verify</button></form></quick-email-verification-form>`);
    const pressed = presses(doc);
    const p = readAccountPage(doc, "oracle")!;
    expect(p.mode).toBe("code");
    expect(p.code).toHaveLength(1);
    expect(await accountStep(p, creds, fresh())).toMatchObject({ ok: false, reason: expect.stringMatching(/emailed you a link or a code/) });
    expect(await enterCode(p, "482913")).toEqual({ ok: true, did: "entered_code" });
    expect(val(doc, "#pin")).toBe("482913");
    expect(pressed).toEqual(["Verify"]);
  });

  it("one box per digit: one character in each, in order", async () => {
    const boxes = Array.from({ length: 6 }, (_, i) => `<input type="text" maxlength="1" id="d${i}" aria-label="Digit ${i + 1}">`).join("");
    const doc = page(`<section><h2>Confirm your identity</h2><p>Enter the code we sent to your email.</p><div class="pin">${boxes}</div><button>Continue</button></section>`);
    const pressed = presses(doc);
    const p = readAccountPage(doc, "oracle")!;
    expect(p.mode).toBe("code");
    expect(p.code).toHaveLength(6);
    expect(await enterCode(p, "705128")).toEqual({ ok: true, did: "entered_code" });
    expect([0, 1, 2, 3, 4, 5].map((i) => val(doc, `#d${i}`)).join("")).toBe("705128");
    expect(pressed).toEqual(["Continue"]);
    // A code of the wrong length is not forced into the boxes.
    expect(await enterCode(readAccountPage(page(`<section><p>Enter the code we sent.</p><div>${boxes}</div></section>`), "oracle")!, "1234567")).toMatchObject({ ok: false });
  });

  it("an email page, a sign-in page and Workday's 'check your inbox' page are not code pages", () => {
    expect(readAccountPage(gate("oracle-email", ORACLE), "oracle")?.mode).toBe("email");
    expect(readAccountPage(gate("workday-sign-in", "https://acme.wd5.myworkdayjobs.com/en-US/Careers/login"), "workday")?.mode).toBe("sign_in");
    const verify = page(`<section data-automation-id="signInContent"><h3>Verify your email</h3><p>We have sent a verification email to the address you gave. Follow the link in it to activate your account, then sign in.</p></section>`);
    const p = readAccountPage(verify, "workday")!;
    expect([p.mode, p.awaitingEmail, p.code]).toEqual(["chooser", true, undefined]);
  });
});

import { passwordRulesBroken } from "../src/engine/account";
describe("a site's password rules (Workday create account, CSI, 30 Oct 2026)", () => {
  const page = "Create Account Password Requirements: An uppercase character A lowercase character A special character An alphabetic character A numeric character A minimum of 8 characters Email Address";
  it("names each rule a password breaks, never the password", () => {
    expect(passwordRulesBroken(page, "Abcdefg1!")).toEqual([]);
    expect(passwordRulesBroken(page, "abcdefgh12")).toEqual(["an uppercase letter", "a special character"]);
    expect(passwordRulesBroken(page, "Ab1!")).toEqual(["at least 8 characters"]);
  });
  it("checks nothing on a page that states no rules", () => {
    expect(passwordRulesBroken("Create Account Email Password", "x")).toEqual([]);
  });
});

describe("which forms Autopilot fills in a tab of their own", () => {
  it("gives SmartRecruiters a tab: its one-click form's Next does nothing inside a frame (Sportradar, 8 Nov 2026)", () => {
    expect(needsOwnTab("smartrecruiters")).toBe(true);
  });
  it("gives the systems with an account a tab, and leaves the others in frames", () => {
    for (const id of ["workday", "icims", "oracle"] as const) expect(needsOwnTab(id)).toBe(true);
    for (const id of ["greenhouse", "lever", "ashby"] as const) expect(needsOwnTab(id)).toBe(false);
  });
});
