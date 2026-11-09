import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import { discoverFields } from "../src/engine/discover";
import { answers, profile } from "./profile";

/**
 * SmartRecruiters' <spl-input> as read from the live one-click form (Sportradar, 9 Nov 2026). Every label's words sit in
 * <span class="c-spl-form-field-label-required-group">; a required box adds <span class="c-spl-form-field-required-mark">*</span>
 * inside it and aria-required="true" on its input, an optional one says aria-required="false". Kestrel read the group's
 * class as a required mark, so the optional Facebook and X boxes got "facebook.com" / "x.com", which SmartRecruiters turns
 * down ("Please enter a valid Facebook profile URL.", "Please enter a valid X (fka Twitter) identifier."), and Next did
 * not move (Sportradar, Versant, Mirantis).
 */
const URL_ = "https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/8f4ad790";

function splInput(doc: Document, id: string, words: string, required: boolean): HTMLElement {
  const host = doc.createElement("spl-input");
  host.id = id;
  host.setAttribute("label", words);
  if (required) host.setAttribute("required", "");
  const mark = required ? `<span class="c-spl-form-field-required-mark" aria-hidden="true">*</span>` : "";
  host.attachShadow({ mode: "open" }).innerHTML = `<spl-internal-form-field>
    <label slot="label" class=" c-spl-form-field-label " for="${id}" id="${id}-label"><spl-typography-label variant="md">
      <span class="c-spl-form-field-label-wrapper"><span class="c-spl-form-field-label-required-group">${words}${mark}</span>
      <span class="c-spl-form-field-label-suffix"><slot name="label-suffix"></slot></span></span></spl-typography-label></label>
    <div class="c-spl-input-grid"><div class="c-spl-input-wrapper"><input id="${id}" class="c-spl-input" type="text" aria-required="${required}"></div></div>
  </spl-internal-form-field>`;
  return host;
}

function page(boxes: Array<[string, string, boolean]>): Document {
  const doc = new JSDOM(`<!doctype html><title>Acme</title><body><oc-web><div class="form-section"></div></oc-web></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
  const section = doc.querySelector(".form-section")!;
  for (const [id, words, required] of boxes) {
    const wrap = doc.createElement("oc-input");
    wrap.append(splInput(doc, id, words, required));
    section.append(wrap);
  }
  return doc;
}

const inner = (doc: Document, id: string) => doc.getElementById(id)!.shadowRoot!.querySelector("input") as HTMLInputElement;

describe("SmartRecruiters' required marks", () => {
  it("reads a box as required only where it carries the mark", () => {
    const doc = page([["first-name-input", "First name", true], ["facebook-input", "Facebook", false], ["twitter-input", "X (fka Twitter)", false]]);
    const req = Object.fromEntries(discoverFields(doc).map((f) => [f.label, f.required]));
    expect(req).toMatchObject({ "First name": true, Facebook: false, "X (fka Twitter)": false });
  });

  it("leaves the optional Facebook and X boxes empty", async () => {
    const doc = page([["first-name-input", "First name", true], ["facebook-input", "Facebook", false], ["twitter-input", "X (fka Twitter)", false]]);
    await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(inner(doc, "first-name-input").value).toBe(profile.basics.firstName);
    expect(inner(doc, "facebook-input").value).toBe("");
    expect(inner(doc, "twitter-input").value).toBe("");
  });

  it("gives a required Facebook box the profile address SmartRecruiters takes once the bare one is turned down", async () => {
    const doc = page([["facebook-input", "Facebook", true]]);
    inner(doc, "facebook-input").value = "facebook.com";
    await runAutofill({ doc, profile, answers, company: "Acme", redo: ["Facebook"] });
    expect(inner(doc, "facebook-input").value).toBe("https://facebook.com/");
  });

  it("leaves a required X box to the candidate: SmartRecruiters takes only a handle there", async () => {
    const doc = page([["twitter-input", "X (fka Twitter)", true]]);
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(inner(doc, "twitter-input").value).toBe("");
    expect(r.items.find((i) => /twitter/i.test(i.label))).toMatchObject({ status: "needs_you" });
  });
});
