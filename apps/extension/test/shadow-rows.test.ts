import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import { text } from "../src/engine/dom";
import { answers, profile } from "./profile";

/**
 * SmartRecruiters' City and phone-country lists were reported with rows that said nothing ("City": "", "", "": "No
 * option matches your saved answer"; Mirantis, 8 Nov 2026). Its controls are web components that draw their words in
 * their own shadow roots, which a row's own text does not include. Modelled here: a type-ahead that shows blank rows
 * until something is typed, then rows whose words are only in their shadow roots. (Not captured from the live form:
 * SmartRecruiters' form is behind its bot check.)
 */
const URL_ = "https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/e8ddfa1e";
const CITIES = ["San Francisco, California, United States", "San Fernando, California, United States", "Santa Fe, New Mexico, United States"];

function page(): Document {
  const doc = new JSDOM(`<!doctype html><title>Acme</title><body><form>
    <div><label for="fn">First name</label><input id="fn" name="firstName"></div>
    <div><label for="city" id="city-l">City</label>
      <input id="city" type="text" role="combobox" aria-autocomplete="list" aria-controls="city-list" aria-expanded="false" aria-labelledby="city-l" required>
      <div role="listbox" id="city-list" hidden></div></div>
  </form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
  const box = doc.getElementById("city") as HTMLInputElement;
  const list = doc.getElementById("city-list")!;
  const draw = () => {
    const typed = box.value.trim().toLowerCase();
    list.hidden = false;
    list.replaceChildren();
    const rows = typed ? CITIES.filter((c) => c.toLowerCase().startsWith(typed)) : ["", "", ""];
    for (const c of rows) {
      const row = doc.createElement("spl-option");
      row.setAttribute("role", "option");
      if (c) row.attachShadow({ mode: "open" }).innerHTML = `<style>:host{display:block}</style><span class="icon" aria-hidden="true">pin</span><span class="label">${c}</span>`;
      row.addEventListener("click", () => { box.value = c; list.hidden = true; });
      list.append(row);
    }
  };
  box.addEventListener("click", draw);
  box.addEventListener("input", draw);
  return doc;
}

describe("list rows that draw their words in their own shadow root", () => {
  it("reads them", () => {
    const doc = page();
    const row = doc.createElement("spl-option");
    row.attachShadow({ mode: "open" }).innerHTML = `<style>.label{color:red}</style><span aria-hidden="true">pin</span><span class="label">San Francisco, California, United States</span>`;
    expect(text(row)).toBe("San Francisco, California, United States");
    // Words of its own still come first, and an element without a shadow root is read as before.
    row.textContent = "Atlanta";
    expect(text(row)).toBe("Atlanta");
    expect(text(doc.getElementById("fn"))).toBe("");
  });

  it("chooses the candidate's city from them", async () => {
    const doc = page();
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(r.items.find((i) => i.label === "City")).toMatchObject({ status: "filled", value: "San Francisco, California, United States" });
  });
});
