import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { discoverFields } from "../src/engine/discover";

/** Lever's pronouns (Voltus, 2026-10-30): a named checkbox group, then an unnamed "Custom" box with a write-in field. */
function lever(customShown = false) {
  const opts = ["He/him", "She/her", "They/them", "Use name only"].map((v) => `<li><label><input type="checkbox" name="pronouns" value="${v}"><span>${v}</span></label></li>`).join("");
  return new JSDOM(`<!doctype html><body><form><ul class="application-list">
    <li class="application-question"><div class="application-label multiple-select">Pronouns</div><div class="application-field">
      <ul id="candidatePronounsCheckboxes">${opts}<hr>
        <li><label><input type="checkbox" value="Custom" id="customPronounsOption"><span>Custom</span></label>
          <input class="card-field-input" ${customShown ? "" : 'style="display:none;"'} id="customPronounsTextField" type="text" maxlength="40" placeholder="Write here..." name="pronouns"></li>
      </ul></div></li>
    <li class="application-question"><label><div class="application-label">Current company</div><input type="text" name="org"></label></li>
    <li class="application-question"><label><input type="checkbox" name="consent"> I agree to the privacy notice</label></li>
  </ul></form></body>`, { url: "https://jobs.lever.co/voltus/x/apply", pretendToBeVisual: true }).window.document;
}

describe("a choice group's write-in", () => {
  it("is not listed as a question of its own", () => {
    for (const shown of [false, true]) {
      const fields = discoverFields(lever(shown));
      expect(fields.filter((f) => /custom/i.test(f.label))).toEqual([]);
      expect(fields.filter((f) => f.name === "pronouns").map((f) => `${f.kind}:${f.label}`)).toEqual(["checkbox_group:Pronouns"]);
    }
  });

  it("leaves other fields and a lone checkbox alone", () => {
    const kinds = discoverFields(lever()).map((f) => `${f.kind}:${f.name || f.label}`);
    expect(kinds).toContain("text:org");
    expect(kinds.some((k) => k.startsWith("checkbox:"))).toBe(true);
  });
});
