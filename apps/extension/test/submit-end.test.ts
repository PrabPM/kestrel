import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { findAdvanceButton } from "../src/engine/advance";
import { CONFIRMATION, confirmationShowing, hcaptchaBox } from "../src/engine/submit";

/**
 * The end of an application (8 Nov 2026): which pages are a confirmation, and which CAPTCHA waits for the candidate.
 * Workday's and Oracle's thank-you wordings are their own defaults, read from their scripts and translation files.
 */
const page = (body: string, url: string, title = "") =>
  new JSDOM(`<!doctype html><title>${title}</title><body>${body}</body>`, { url, pretendToBeVisual: true }).window.document;

describe("a thank-you page", () => {
  it("reads Workday's own ending: its Congratulations dialog over the careers home page (Tempus)", () => {
    const home = (dialog: string, title = "Careers") => page(`
      <header data-automation-id="header"><button data-automation-id="utilityButtonSignIn">Sign In</button>
        <nav><button data-automation-id="navigationItem-Search for Jobs">Search for Jobs</button></nav></header>
      <div role="alert">Search for Jobs page is loaded</div>
      <main><h2>Introduce Yourself</h2><button>Read More</button></main>${dialog}`, "https://tempus.wd5.myworkdayjobs.com/en-US/Tempus_Careers", title);
    // The employer's own message (Tempus words theirs), under Workday's "Congratulations!".
    const dialog = `<div role="dialog"><button aria-label="Close">Close</button><div data-automation-id="signInContent">
      <div data-automation-id="auth_form_img_container"><svg></svg></div><div><div>Congratulations!</div>
      <div><p>We look forward to learning more about you. A recruiter will reach out if there is a fit.</p></div></div></div></div>`;
    expect(confirmationShowing(home(dialog), "workday")).toBe(true);
    // Workday also titles the tab "Congratulations - …" while the dialog shows.
    expect(confirmationShowing(home("", "Congratulations - Tempus Careers"), "workday")).toBe(true);
    // Its default message, when the employer has none.
    expect(confirmationShowing(home("<div role='dialog'><p>Your application has successfully been submitted.</p></div>"), "workday")).toBe(true);
    // The home page alone is no confirmation: Submit may or may not have gone through.
    expect(confirmationShowing(home(""), "workday")).toBe(false);
  });

  it("does not read a Workday step as the end, whatever a question on it says", () => {
    const step = page(`<ol data-automation-id="progressBar"><li data-automation-id="progressBarActiveStep"><label>current step 4 of 6</label><label>Application Questions</label></li></ol>
      <label>Has your application been submitted to us before?</label><p>Your application has successfully been submitted to our partner agency.</p>
      <div role="dialog"><div>Congratulations!</div></div>`, "https://acme.wd1.myworkdayjobs.com/en-US/careers/job/x/apply/applyManually", "Application Questions");
    expect(confirmationShowing(step, "workday")).toBe(false);
  });

  it("reads Oracle's: its thank-you words, and My Applications after a press", () => {
    const profile = (msg: string) => page(`<h1>My Applications</h1>${msg}`, "https://edqv.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/my-profile");
    expect(confirmationShowing(profile("<div role='alert'>Thank you for your job application.</div>"), "oracle")).toBe(true);
    expect(confirmationShowing(profile("<p>Thank you for submitting your job application. You now need to provide additional info to be considered for this position.</p>"), "oracle")).toBe(true);
    // The message shows for a few seconds; the page it shows on is Oracle's own after-submit page, once Submit was pressed.
    expect(confirmationShowing(profile(""), "oracle", { pressed: true })).toBe(true);
    expect(confirmationShowing(profile(""), "oracle")).toBe(false);
    // Its progress overlay and its refusal are not confirmations.
    const flow = (msg: string) => page(msg, "https://edqv.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/21003585/apply/section/3");
    expect(confirmationShowing(flow("<h2>Your application is being submitted</h2>"), "oracle", { pressed: true })).toBe(false);
    expect(confirmationShowing(flow("<p>Your application couldn't be submitted. Try again.</p>"), "oracle", { pressed: true })).toBe(false);
  });

  it("still reads the common wordings and Ashby's container, and words already there before a press do not count", () => {
    expect(CONFIRMATION.test("Application submitted!")).toBe(true); // Lever's thanks page (Zoox)
    expect(CONFIRMATION.test("Thank you for applying to Acme")).toBe(true);
    expect(CONFIRMATION.test("Your application has been received.")).toBe(true);
    expect(CONFIRMATION.test("Your application has been successfully submitted")).toBe(true);
    expect(CONFIRMATION.test("Please review your application before it is submitted")).toBe(false);
    const ashby = page(`<div class="ashby-application-form-success-container"><p>Thanks for your interest in joining Archy!</p></div>`, "https://jobs.ashbyhq.com/archy/1/application");
    expect(confirmationShowing(ashby, "ashby")).toBe(true);
    const intro = page(`<p>Thank you for applying to Acme. Please answer every question.</p><form><input name="a"></form>`, "https://jobs.lever.co/acme/1/apply");
    expect(confirmationShowing(intro, "lever")).toBe(true);
    expect(confirmationShowing(intro, "lever", { ignoreText: true })).toBe(false);
  });
});

describe("a CAPTCHA for the candidate", () => {
  const icims = (frame: string, answer = "") => page(`<form id="cp" class="iCIMS_Forms"><input name="firstname"><input type="submit" value="Submit Profile" class="iCIMS_PrimaryButton">
    <div id="h-captcha" class="h-captcha">${frame}<textarea name="h-captcha-response" style="display:none">${answer}</textarea></div></form>`,
  "https://careers-ice.icims.com/jobs/13641/senior-manager%2c-product-management/candidate?in_iframe=1");
  const box = `<iframe src="https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html#frame=checkbox&id=0q1&host=careers-ice.icims.com" style="width: 303px; height: 78px;" data-hcaptcha-response=""></iframe>`;

  it("is hCaptcha's tick box, drawn and unticked (ICE's profile page, 8 Nov 2026)", () => {
    expect(hcaptchaBox(icims(box))).toBe(true);
  });

  it("is not that box once ticked, nor the invisible kind, which only runs when the button is pressed", () => {
    expect(hcaptchaBox(icims(box, "P1_eyJ0eXAiOiJKV1Qi"))).toBe(false);
    expect(hcaptchaBox(icims(`<iframe aria-hidden="true" data-hcaptcha-response="" src="https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html#frame=checkbox-invisible"></iframe>`))).toBe(false);
  });
});

describe("the button that ends a page", () => {
  it("finds iCIMS's Submit Profile, as a step (the application's own Submit comes after it)", () => {
    // ICE's profile page (8 Nov 2026): "Add More" rows, then Submit Profile. Before, nothing was found to press.
    const doc = page(`<form class="iCIMS_Forms"><input name="firstname"><input name="email">
      <button type="button">Add More (Addresses)</button><button type="button">Add More (Education)</button>
      <button type="button">Delete Education (4)</button><input type="submit" value="Submit Profile" class="iCIMS_PrimaryButton"></form>`, "https://careers-ice.icims.com/jobs/14126/x/candidate");
    expect(findAdvanceButton(doc)).toMatchObject({ kind: "next" });
    expect((findAdvanceButton(doc)!.el as HTMLInputElement).value).toBe("Submit Profile");
  });

  it("still finds nothing on a page whose only buttons send something else (CAPTRUST's contact form)", () => {
    const doc = page(`<form><input name="input_1"><input name="input_2"><textarea name="input_3"></textarea><button type="submit">Send Message</button></form>`, "https://careers-captrust.icims.com/jobs/2450/x/job");
    expect(findAdvanceButton(doc)).toBeNull();
  });
});
