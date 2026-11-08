import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { normalizeQuestion } from "@kestrel/shared";
import { runAutofill, type FillReport, type ReportItem } from "../src/engine";
import { answers, profile } from "./profile";

/** Round 6's stops on 8 Nov 2026 that the record settles. Modeled pages: the labels and rows are those the runs reported. */
const page = (body: string, url = "https://acxiomllc.wd5.myworkdayjobs.com/en-US/acxiom/job/1/apply/applyManually") =>
  new JSDOM(`<!doctype html><body><form>${body}</form></body>`, { url, pretendToBeVisual: true }).window.document;
const item = (r: FillReport, label: RegExp): ReportItem => {
  const it = r.items.find((i) => label.test(i.label));
  if (!it) throw new Error(`no field matching ${label}; have: ${r.items.map((i) => i.label).join(" | ")}`);
  return it;
};

describe("“Select your ethnicity:” in a block headed with “Employment” (Acxiom)", () => {
  // "ethnicity" holds "city": in a block taken for work history it was a job's city, offered "Atlanta, GA".
  const ROWS = ["American Indian or Alaska Native (Not Hispanic or Latino)", "Asian (Not Hispanic or Latino)", "Hispanic or Latino", "I wish not to disclose", "White (Not Hispanic or Latino)"];
  const block = (heading: string) => page(`<section><h3>${heading}</h3>
    <div><label for="eth">Select your ethnicity:</label><select id="eth" required><option value="">Select One</option>${ROWS.map((o) => `<option>${o}</option>`).join("")}</select></div>
  </section>`);
  const declined = { ...profile, demographics: { ...profile.demographics, race: "decline" as const } };

  for (const heading of ["Employment", "Equal Employment Opportunity", "Voluntary Self-Identification"]) {
    it(`is the race question under “${heading}”, answered as the profile says`, async () => {
      const doc = block(heading);
      const r = await runAutofill({ doc, profile: declined, answers, company: "Acxiom" });
      expect(item(r, /ethnicity/).key).toBe("race");
      expect((doc.getElementById("eth") as HTMLSelectElement).value).toBe("I wish not to disclose");
    });
  }

  it("leaves a work-history block's own fields as they were", async () => {
    const doc = page(`<section><h3>Work Experience 1</h3>
      <div><label for="t">Job Title</label><input id="t"></div>
      <div><label for="c">City</label><input id="c"></div>
      <div><label for="e">Start Date</label><input id="e"></div>
      <div><label for="g">Gender</label><select id="g"><option value="">Select One</option><option>Male</option><option>Female</option><option>I prefer not to say</option></select></div>
    </section>`);
    const r = await runAutofill({ doc, profile, answers, company: "Acxiom", write: false });
    expect([item(r, /Job Title/).key, item(r, /^City/).key, item(r, /Start Date/).key]).toEqual(["exp_title", "exp_location", "exp_start"]);
    // "gender" holds "end": never a block date.
    expect(item(r, /Gender/).key).toBe("gender");
  });
});

describe("a list's rows, when a saved answer is only near the question (BDX)", () => {
  // Opening the list showed its rows only to a question with no saved answer at all: with a loosely similar one, the agent
  // was given none, and could not choose.
  const ROWS = ["0-2 years", "3-5 years", "6-10 years", "10+ years"];
  it("are read for the agent", async () => {
    const doc = page(`<div class="field-wrapper"><div class="select__container"><label id="q-label" for="q">How many years of relevant experience do you have in the related field?<span aria-hidden="true">*</span></label>
      <div class="select-shell"><div class="select__control"><div class="select__value-container"><div class="select__input-container"><input class="select__input" id="q" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-haspopup="true" aria-labelledby="q-label" aria-required="true" value=""></div></div></div><div class="menu-slot"></div></div></div></div>`,
    "https://job-boards.greenhouse.io/embed/job_app?for=bdx&token=1");
    const input = doc.getElementById("q") as HTMLInputElement;
    const slot = doc.querySelector(".menu-slot")!;
    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      const rows = ROWS.filter((r) => r.toLowerCase().includes(q));
      slot.innerHTML = `<div class="select__menu" role="listbox">${rows.map((r, i) => `<div class="select__option" role="option" id="opt-${i}">${r}</div>`).join("") || `<div class="select__menu-notice">No options</div>`}</div>`;
      input.setAttribute("aria-expanded", "true");
    });
    const near = { id: "y", question: "How many years of experience do you have?", normalized: normalizeQuestion("How many years of experience do you have?"), answer: "8", kind: "text" as const, source: "user" as const };
    const r = await runAutofill({ doc, profile, answers: [...answers, near], company: "BDX" });
    const q = item(r, /related field/);
    expect(q.status).toBe("suggested");
    expect(q.options).toEqual(ROWS);
    expect(input.value).toBe("");
  });
});
