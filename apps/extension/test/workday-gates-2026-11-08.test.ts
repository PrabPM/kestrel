import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { accountStep, backFromSpentLink, readAccountPage, resendDue, type Credentials, type StepOptions } from "../src/engine/account";
import { aimLink, safeVerificationLink } from "../src/engine/mail";

/**
 * Workday's sign-in gates as they stopped Autopilot on 8 Nov 2026: "Invalid Token" after an emailed link (Medtronic,
 * DraftKings) and an unconfirmed account whose email never came (CME Group). The password is made up for these tests.
 */
const signIn = (url: string) =>
  new JSDOM(readFileSync(fileURLToPath(new URL("./fixtures/gates/workday-sign-in.html", import.meta.url)), "utf8"), { url, pretendToBeVisual: true }).window.document;
const creds: Credentials = { email: "maya.raman@example.com", username: "", password: "Test-only-Passw0rd!", firstName: "Maya", lastName: "Raman", phone: "4155550134" };
const fresh = (over: Partial<StepOptions> = {}): StepOptions => ({ mayAgree: true, tried: {}, known: false, ...over });
function banner(doc: Document, words: string): void {
  const el = doc.createElement("div");
  el.setAttribute("data-automation-id", "errorMessage");
  el.textContent = words;
  doc.body.prepend(el);
}

describe("Workday's 'Invalid Token' after an emailed link (Medtronic, DraftKings, 8 Nov 2026)", () => {
  const url = "https://draftkings.wd1.myworkdayjobs.com/Employee_Referral_Portal/login/error";

  it("is read as a spent link, not as an answer to the password", () => {
    const doc = signIn(url);
    banner(doc, "Invalid Token");
    const page = readAccountPage(doc, "workday")!;
    expect([page.mode, page.error, page.spentLink]).toEqual(["sign_in", "", true]);
  });

  it("a sign-in pressed under it is not reported as refused with 'Invalid Token'", async () => {
    const doc = signIn(url);
    banner(doc, "Invalid Token");
    // The link's opening cleared the sign-in already tried: the page gets one, as before.
    expect(await accountStep(readAccountPage(doc, "workday")!, creds, fresh({ tried: { create: true } }))).toEqual({ ok: true, did: "signed_in" });
    // And had it been tried, the reason would not name the link's error as the password's.
    const r = await accountStep(readAccountPage(doc, "workday")!, creds, fresh({ tried: { create: true, signIn: true } }));
    expect(JSON.stringify(r)).not.toMatch(/Invalid Token/);
  });

  it("a real refusal next to it is still one", () => {
    const doc = signIn(url);
    banner(doc, "Invalid Token");
    banner(doc, "Wrong email address or password.");
    const page = readAccountPage(doc, "workday")!;
    expect([page.error, page.spentLink]).toEqual(["Wrong email address or password.", true]);
  });

  it("other sign-in pages are no spent link", () => {
    const doc = signIn("https://acme.wd5.myworkdayjobs.com/en-US/Careers/login");
    expect(readAccountPage(doc, "workday")!.spentLink).toBeUndefined();
    banner(doc, "The password reset link you used has expired.");
    expect(readAccountPage(doc, "workday")!.spentLink).toBeUndefined();
  });

  it("is Workday's only: on another system a refused 'token' can be the emailed code, and stays an error", () => {
    const doc = new JSDOM(`<section><p>Enter the verification code we sent.</p><div role="alert">Invalid token</div><input autocomplete="one-time-code"><button>Verify</button></section>`, { url: "https://ehtl.fa.us6.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/apply/email", pretendToBeVisual: true }).window.document;
    const page = readAccountPage(doc, "oracle")!;
    expect([page.mode, page.error, page.spentLink]).toEqual(["code", "Invalid token", undefined]);
  });

  it("goes back once to the page that asked for the email, on this same site; otherwise stops", () => {
    const from = "https://draftkings.wd1.myworkdayjobs.com/en-US/Employee_Referral_Portal/job/Boston-MA/Senior-PM_JR1/apply/applyManually";
    expect(backFromSpentLink(from, url, false)).toBe(from);
    expect(backFromSpentLink(from, url, true)).toBeNull();
    expect(backFromSpentLink(null, url, false)).toBeNull();
    expect(backFromSpentLink("https://evil.example.com/x", url, false)).toBeNull();
    expect(backFromSpentLink(url, url, false)).toBeNull();
  });
});

describe("an emailed Workday link from an earlier run on the same site", () => {
  const link = "https://medtronic.wd1.myworkdayjobs.com/MedtronicCareers/activate/fixturetoken000/?redirect=%2Fen-US%2FMedtronicCareers%2Fjob%2FBoston%2FJob-A_R1%2Fapply%2FautofillWithResume";
  const here = "https://medtronic.wd1.myworkdayjobs.com/en-US/MedtronicCareers/job/Minneapolis/Job-B_R2/apply/applyManually";

  it("is pointed at the application on screen, and is still this site's own confirmation link", () => {
    const aimed = aimLink(link, here);
    expect(new URL(aimed).searchParams.get("redirect")).toBe("/en-US/MedtronicCareers/job/Minneapolis/Job-B_R2/apply/applyManually");
    expect(new URL(aimed).pathname).toBe(new URL(link).pathname);
    expect(safeVerificationLink(aimed, "medtronic.wd1.myworkdayjobs.com")).toBe(true);
  });

  it("is left as it is anywhere else: another site, no redirect, or a page that is no application", () => {
    expect(aimLink(link, "https://other.wd1.myworkdayjobs.com/en-US/X/job/Y/Z_R3/apply/applyManually")).toBe(link);
    expect(aimLink(link, "https://medtronic.wd1.myworkdayjobs.com/en-US/MedtronicCareers/login")).toBe(link);
    const plain = "https://medtronic.wd1.myworkdayjobs.com/MedtronicCareers/activate/fixturetoken000/";
    expect(aimLink(plain, here)).toBe(plain);
  });
});

describe("an unconfirmed account whose email does not come (CME Group, 8 Nov 2026)", () => {
  it("finds Workday's 'Resend Account Verification' as the way to ask for it again", () => {
    const doc = signIn("https://cmegroup.wd1.myworkdayjobs.com/en-US/cme_careers/login");
    banner(doc, "Verify your account before you sign in or request a verification email.");
    const again = doc.createElement("button");
    again.textContent = "Resend Account Verification";
    doc.body.append(again);
    const page = readAccountPage(doc, "workday")!;
    expect([page.awaitingEmail, page.resend]).toEqual([true, again]);
  });

  it("asks again at once for an account made before this tab, and after a minute for one this tab made", () => {
    expect(resendDue({ earlier: true, waited: 0, resent: false, offered: true })).toBe(true);
    expect(resendDue({ earlier: false, waited: 20_000, resent: false, offered: true })).toBe(false);
    expect(resendDue({ earlier: false, waited: 60_000, resent: false, offered: true })).toBe(true);
    // Once only, and only where the page offers it.
    expect(resendDue({ earlier: true, waited: 90_000, resent: true, offered: true })).toBe(false);
    expect(resendDue({ earlier: true, waited: 90_000, resent: false, offered: false })).toBe(false);
  });

  it("a Create Account the site refused ('already exists') is remembered, so the wait does not start from that press", async () => {
    const doc = new JSDOM(readFileSync(fileURLToPath(new URL("./fixtures/gates/workday-create-account.html", import.meta.url)), "utf8"), { url: "https://cmegroup.wd1.myworkdayjobs.com/en-US/cme_careers/job/X/apply/applyManually", pretendToBeVisual: true }).window.document;
    banner(doc, "An account with this email address already exists.");
    doc.addEventListener("click", (e) => e.preventDefault(), true);
    const tried: StepOptions["tried"] = { create: true };
    expect(await accountStep(readAccountPage(doc, "workday")!, creds, fresh({ tried }))).toEqual({ ok: true, did: "to_sign_in" });
    expect(tried.createRefused).toBe(true);
  });
});
