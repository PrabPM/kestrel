import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { enterCode, readAccountPage } from "../src/engine/account";

/** Oracle Recruiting's PIN as seen live (30 Oct 2026): six look-alike boxes, no maxlength; the page's script keeps one character and moves on. */
function oraclePin() {
  const dom = new JSDOM(`<!doctype html><body><main><h2>Verify your email</h2><p>We sent a verification code to your email. Enter the code to continue.</p>
    <div class="pin-code-input">${Array.from({ length: 6 }, (_, i) => `<input class="input-row__pin" type="text" inputmode="numeric" aria-label="Verification code digit ${i + 1}">`).join("")}</div>
    <button type="button">Verify</button></main></body>`, { url: "https://ehtl.fa.us6.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/apply/email", pretendToBeVisual: true });
  const doc = dom.window.document;
  const boxes = [...doc.querySelectorAll<HTMLInputElement>("input")];
  boxes.forEach((b, i) => b.addEventListener("input", () => {
    if (b.value.length > 1) b.value = b.value.slice(-1);
    if (b.value && boxes[i + 1]) boxes[i + 1].focus();
  }));
  return { doc, boxes };
}

describe("Oracle PIN boxes limited in script", () => {
  it("are read as a row of six, and the code goes one digit per box", async () => {
    const { doc, boxes } = oraclePin();
    const page = readAccountPage(doc, "oracle");
    expect(page?.code?.length).toBe(6);
    const r = await enterCode(page!, "482913");
    expect(r.ok).toBe(true);
    expect(boxes.map((b) => b.value).join("")).toBe("482913");
  });
});

describe("Oracle's application form after the email step", () => {
  it("is not read as the email step again, though it asks for the email under the same name", () => {
    const doc = new JSDOM(`<!doctype html><body><main><h1>Contact Information</h1>
      <label for="e">Email Address</label><input id="e" name="primary-email" value="a@b.c">
      <label for="p">Phone</label><input id="p" name="phone">
      <input type="checkbox" id="legal-disclaimer-checkbox"><button class="apply-flow-pagination__button" type="submit">Next</button></main></body>`,
      { url: "https://hdpc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/123/apply/section/1", pretendToBeVisual: true }).window.document;
    expect(readAccountPage(doc, "oracle")).toBeNull();
  });
});

import { detectGate } from "../src/engine/gate";
describe("Oracle's application section that still carries the email-verification element", () => {
  it("is not a gate", () => {
    const doc = new JSDOM(`<!doctype html><body data-route="apply.email-verification"><quick-email-verification-form></quick-email-verification-form>
      <main><h1>Contact Information</h1><input name="lastName"><button>ADD EDUCATION</button></main></body>`,
      { url: "https://ehtl.fa.us6.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_2/job/1/apply/section/1", pretendToBeVisual: true }).window.document;
    expect(detectGate(doc, "oracle")).toBeNull();
  });
});
