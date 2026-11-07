import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { UI_ATTR } from "../src/engine/dom";
import {
  cleanCompanyHint, clearOtpFields, fillOtp, findOtpSubmitButton, findSplitInputs, findVisibleOtpField, getOtpCompanyHints,
  hasInvalidOtpText, hasOtpSectionText, isLikelyOtpField, isSingleCharInput, otpPromptShowing,
} from "../src/engine/otp-page";

/** The page side of an emailed one-time code. The addresses and codes here are made up. */
const page = (body: string, head = "<title>Apply</title>", url = "https://job-boards.greenhouse.io/toast/jobs/4567") =>
  new JSDOM(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`, { url, pretendToBeVisual: true }).window.document;
const input = (doc: Document, sel: string) => doc.querySelector(sel) as HTMLInputElement;
const values = (doc: Document, sel: string) => Array.from(doc.querySelectorAll<HTMLInputElement>(sel)).map((b) => b.value);

/** Greenhouse after Submit: the form stays, and a security-code box appears above the button. */
const greenhouse = () => page(`
  <form id="application-form">
    <label for="first_name">First Name</label><input id="first_name" type="text" value="Maya">
    <label for="last_name">Last Name</label><input id="last_name" type="text" value="Raman">
    <label for="email">Email</label><input id="email" type="email" value="maya@example.com">
    <label for="phone">Phone</label><input id="phone" type="tel" value="4155550134">
    <div class="email-verification">
      <p>A verification code was sent to maya@example.com. Enter the 8-character code to confirm you're a human and submit your application.</p>
      <label for="security-input-0">Security code</label>
      <input id="security-input-0" type="text" name="security_code">
    </div>
    <button type="submit">Submit application</button>
  </form>`, "<title>Job Application for Senior Product Manager at Toast</title>");

/** Workday / Oracle style: six one-character boxes. */
const sixBoxes = (extra = "") => page(`
  <div data-automation-id="verificationPage">
    <h2>Verify your identity</h2>
    <p>Enter the verification code we emailed to maya@example.com.</p>
    <div role="group" aria-label="Code">
      ${Array.from({ length: 6 }, (_, i) => `<input class="digit" type="text" maxlength="1" inputmode="numeric" data-i="${i}">`).join("")}
    </div>
    ${extra}
    <button type="button">Resend code</button>
    <button type="button">Verify</button>
  </div>`, "<title>Workday</title>", "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/X/apply");

describe("Greenhouse's security-code prompt", () => {
  it("is a prompt, and its one box takes the code as typed, case and all", async () => {
    const doc = greenhouse();
    expect(hasOtpSectionText(doc)).toBe(true);
    expect(otpPromptShowing(doc)).toBe(true);
    expect(findVisibleOtpField(doc)?.id).toBe("security-input-0");
    expect(isLikelyOtpField(input(doc, "#security-input-0"))).toBe(true);
    expect(isSingleCharInput(input(doc, "#security-input-0"))).toBe(false);
    expect(await fillOtp(doc, "OZiancJR")).toBe(true);
    expect(input(doc, "#security-input-0").value).toBe("OZiancJR");
    // Nothing else on the form was touched.
    expect(input(doc, "#first_name").value).toBe("Maya");
    expect(input(doc, "#phone").value).toBe("4155550134");
  });

  it("sends the code with the form's own Submit application button", () => {
    const doc = greenhouse();
    expect(findOtpSubmitButton(doc)?.textContent).toBe("Submit application");
  });
});

describe("a row of one-character boxes", () => {
  it("is found in order, and takes one digit per box", async () => {
    const doc = sixBoxes();
    const boxes = Array.from(doc.querySelectorAll<HTMLInputElement>("input.digit"));
    expect(otpPromptShowing(doc)).toBe(true);
    expect(findVisibleOtpField(doc)).toBe(boxes[0]);
    expect(boxes.every((b) => isSingleCharInput(b))).toBe(true);
    expect(findSplitInputs(boxes[0], "482913")).toEqual(boxes);
    expect(await fillOtp(doc, "482913")).toBe(true);
    expect(values(doc, "input.digit")).toEqual(["4", "8", "2", "9", "1", "3"]);
  });

  it("fills the whole row when the person has focused a box in the middle of it", async () => {
    const doc = sixBoxes();
    const boxes = Array.from(doc.querySelectorAll<HTMLInputElement>("input.digit"));
    boxes[3].focus();
    expect(await fillOtp(doc, "482913")).toBe(true);
    expect(values(doc, "input.digit").join("")).toBe("482913");
  });

  it("goes key by key when the boxes keep only what their own script typed (Oracle's PIN, no maxlength)", async () => {
    const doc = page(`<main><h2>Verify your email</h2><p>We sent a verification code to your email. Enter the code to continue.</p>
      <div class="pin-code-input">${Array.from({ length: 6 }, (_, i) => `<input class="input-row__pin" type="text" inputmode="numeric" aria-label="Verification code digit ${i + 1}">`).join("")}</div>
      <button type="button">Verify</button></main>`, "<title>Apply</title>", "https://ehtl.fa.us6.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/apply/email");
    const boxes = Array.from(doc.querySelectorAll<HTMLInputElement>("input"));
    boxes.forEach((b, i) => b.addEventListener("input", () => {
      if (b.value.length > 1) b.value = b.value.slice(-1);
      if (b.value && boxes[i + 1]) boxes[i + 1].focus();
    }));
    expect(findVisibleOtpField(doc)).toBe(boxes[0]);
    expect(await fillOtp(doc, "482913")).toBe(true);
    expect(boxes.map((b) => b.value).join("")).toBe("482913");
    expect(findOtpSubmitButton(doc)?.textContent).toBe("Verify");
  });
});

describe("autocomplete='one-time-code'", () => {
  it("marks a code box even with no label, name or text around it", async () => {
    const doc = page(`<div><input type="text" autocomplete="one-time-code"></div><input type="text" id="other">`);
    const box = input(doc, "[autocomplete='one-time-code']");
    expect(isLikelyOtpField(box)).toBe(true);
    expect(isLikelyOtpField(input(doc, "#other"))).toBe(false);
    expect(findVisibleOtpField(doc)).toBe(box);
    expect(await fillOtp(doc, "731904")).toBe(true);
    expect(box.value).toBe("731904");
    expect(input(doc, "#other").value).toBe("");
  });
});

describe("a form that only mentions a code", () => {
  it("is not a prompt: a certification code and a promo code are the candidate's own answers", () => {
    const doc = page(`<form>
      <p>Do you hold a current certification? Enter your certification code below.</p>
      <label for="cert">Certification code</label><input id="cert" type="text">
      <label for="promo">Promo code</label><input id="promo" type="text">
      <label for="licence">Licence number</label><input id="licence" type="text" inputmode="numeric" maxlength="6">
      <button type="submit">Submit application</button></form>`);
    expect(hasOtpSectionText(doc)).toBe(false);
    expect(otpPromptShowing(doc)).toBe(false);
    expect(isLikelyOtpField(input(doc, "#cert"))).toBe(false);
    expect(isLikelyOtpField(input(doc, "#promo"))).toBe(false);
  });

  it("is not a prompt when the page talks of a code but shows no box for it", () => {
    const doc = page(`<p>A verification code was sent to maya@example.com.</p><p>Didn't get it? Check your spam folder.</p>`);
    expect(hasOtpSectionText(doc)).toBe(true);
    expect(otpPromptShowing(doc)).toBe(false);
  });
});

describe("boxes that are not the page's to fill", () => {
  const traps = `
    <p>A verification code was sent to maya@example.com. Enter the verification code below.</p>
    <input type="hidden" name="security_code">
    <input data-automation-id="beecatcher" name="verification_code" autocomplete="one-time-code">
    <input tabindex="-1" aria-hidden="true" name="otp" autocomplete="one-time-code">
    <input name="otp" style="display:none" autocomplete="one-time-code">
    <div hidden><input name="otp2" autocomplete="one-time-code"></div>
    <div ${UI_ATTR}><input id="ours" name="otp" autocomplete="one-time-code"></div>
    <div id="panel-host"></div>`;
  const withPanel = (doc: Document) => {
    // Kestrel's panel: a host marked as ours, its inputs inside an open shadow root.
    const host = doc.getElementById("panel-host")!;
    host.setAttribute(UI_ATTR, "");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<input id="shadow-ours" autocomplete="one-time-code" aria-label="Verification code">`;
    return shadow.getElementById("shadow-ours") as HTMLInputElement;
  };

  it("are never chosen: hidden boxes, honeypots and Kestrel's own panel", async () => {
    const doc = page(`${traps}<label for="real">Verification code</label><input id="real" type="text">`);
    const shadowOurs = withPanel(doc);
    expect(isLikelyOtpField(input(doc, "[data-automation-id='beecatcher']"))).toBe(false);
    expect(isLikelyOtpField(input(doc, "#ours"))).toBe(false);
    expect(isLikelyOtpField(shadowOurs)).toBe(false);
    expect(findVisibleOtpField(doc)?.id).toBe("real");
    // Even when handed a trap as the target, the code goes in the page's own box.
    expect(await fillOtp(doc, "OZiancJR", input(doc, "[data-automation-id='beecatcher']"))).toBe(true);
    expect(input(doc, "#real").value).toBe("OZiancJR");
    for (const el of [...Array.from(doc.querySelectorAll<HTMLInputElement>("input:not(#real)")), shadowOurs]) expect(el.value).toBe("");
  });

  it("leave nothing to fill when they are all there is", async () => {
    const doc = page(traps);
    const shadowOurs = withPanel(doc);
    expect(findVisibleOtpField(doc)).toBeNull();
    expect(otpPromptShowing(doc)).toBe(false);
    expect(await fillOtp(doc, "OZiancJR")).toBe(false);
    for (const el of [...Array.from(doc.querySelectorAll<HTMLInputElement>("input")), shadowOurs]) expect(el.value).toBe("");
  });

  it("ignore what Kestrel's own UI says when reading the page", () => {
    const doc = page(`<div ${UI_ATTR}>Enter the verification code. The code you entered is invalid.</div><p>Thanks for applying.</p>`);
    expect(hasOtpSectionText(doc)).toBe(false);
    expect(hasInvalidOtpText(doc)).toBe(false);
  });
});

describe("a code the page turned down", () => {
  it("is read from the page's own words", () => {
    expect(hasInvalidOtpText(page(`<p role="alert">The code you entered is invalid. Please try again.</p>`))).toBe(true);
    expect(hasInvalidOtpText(page(`<div class="error">This verification code has expired.</div>`))).toBe(true);
    expect(hasInvalidOtpText(page(`<p>We sent a code to your email.</p>`))).toBe(false);
  });
});

describe("the employer's name", () => {
  it("comes from the title and og:title, never the applicant system's name", () => {
    const doc = page(`<header><img class="logo" alt="Greenhouse" src="data:,"></header><h1>Senior Product Manager</h1>
      <p>Thank you for applying to Toast.</p>`,
    `<title>Job Application for Senior Product Manager at Toast</title><meta property="og:title" content="Senior Product Manager at Toast">`);
    const hints = getOtpCompanyHints(doc);
    expect(hints).toContain("Toast");
    expect(hints).not.toContain("Greenhouse");
    expect(hints.every((h) => !/greenhouse/i.test(h))).toBe(true);
  });

  it("is cut out of the phrases around it", () => {
    expect(cleanCompanyHint("Security code for your application to Acme Robotics")).toBe("Acme Robotics");
    expect(cleanCompanyHint("Job Application for Product Manager at Figma")).toBe("Figma");
    expect(cleanCompanyHint("Stripe | Senior Engineer")).toBe("Stripe Engineer");
    expect(cleanCompanyHint("Greenhouse Recruiting")).toBe("");
  });
});

describe("after a refused code", () => {
  it("clears every box of the row, and the single box", () => {
    const doc = sixBoxes();
    doc.querySelectorAll<HTMLInputElement>("input.digit").forEach((b, i) => { b.value = String(i); });
    clearOtpFields(doc);
    expect(values(doc, "input.digit")).toEqual(["", "", "", "", "", ""]);

    const gh = greenhouse();
    input(gh, "#security-input-0").value = "OZiancJR";
    clearOtpFields(gh);
    expect(input(gh, "#security-input-0").value).toBe("");
    expect(input(gh, "#first_name").value).toBe("Maya");
  });
});

describe("the page's own button", () => {
  it("is Verify beside the boxes, not Resend", () => {
    const doc = sixBoxes();
    expect(findOtpSubmitButton(doc)?.textContent).toBe("Verify");
    expect(findOtpSubmitButton(doc, doc.querySelector("input.digit"))?.textContent).toBe("Verify");
  });

  it("is the lowest Submit on the page, and none while that one is switched off", () => {
    const doc = page(`<form><p>A verification code was sent to maya@example.com.</p><input aria-label="Security code">
      <button type="button">Submit feedback</button><button type="submit" disabled>Submit application</button></form>`);
    expect(findOtpSubmitButton(doc)).toBeNull();
    doc.querySelector<HTMLButtonElement>("button[type='submit']")!.disabled = false;
    expect(findOtpSubmitButton(doc)?.textContent).toBe("Submit application");
  });

  it("is never Kestrel's own, nor a sign-in with another service", () => {
    const doc = page(`<div ${UI_ATTR}><button>Submit</button></div><p>Enter the verification code</p><input autocomplete="one-time-code">
      <button>Continue with Google</button><button>Continue</button>`);
    expect(findOtpSubmitButton(doc)?.textContent).toBe("Continue");
  });
});
