import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill, type FillReport, type ReportItem } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * Runs that stopped on 8 Nov 2026 on fields the record answers, for want of a mechanic. Modeled pages, not captures:
 * the labels and rows are those the runs reported.
 */
const page = (body: string, url = "https://careers-hrblock.icims.com/jobs/77025/product-manager/candidate?in_iframe=1") =>
  new JSDOM(`<!doctype html><body><form>${body}</form></body>`, { url, pretendToBeVisual: true }).window.document;
const item = (r: FillReport, label: RegExp): ReportItem => {
  const it = r.items.find((i) => label.test(i.label));
  if (!it) throw new Error(`no field matching ${label}; have: ${r.items.map((i) => i.label).join(" | ")}`);
  return it;
};
const linkedIn = { ...profile, extras: { ...profile.extras, howHeard: "LinkedIn" } };

describe("iCIMS's “Please specify” under “How did you hear about us?” (Urban Outfitters, H&R Block)", () => {
  const heard = `<div class="iCIMS_TableRow"><label for="src">How did you hear about us? <span class="iCIMS_Required">*</span></label>
    <select id="src" name="src" required><option value="">— Make a Selection —</option><option value="1">Company Website</option><option value="2">LinkedIn</option><option value="3">Indeed</option></select></div>`;

  it("answers a text box with the how-heard source", async () => {
    const doc = page(`${heard}<div class="iCIMS_TableRow"><label for="spec">Please specify <span class="iCIMS_Required">*</span></label><input type="text" id="spec" name="spec" required></div>`);
    const r = await runAutofill({ doc, profile: linkedIn, answers, company: "H&R Block" });
    expect(item(r, /^How did you hear/)).toMatchObject({ key: "how_heard", status: "filled", value: "LinkedIn" });
    expect(item(r, /^Please specify$/)).toMatchObject({ key: "how_heard", status: "filled" });
    expect((doc.getElementById("spec") as HTMLInputElement).value).toBe("LinkedIn");
  });

  it("chooses the job-posting row of a list (Contacted by Recruiter / Job Posting under LinkedIn)", async () => {
    const doc = page(`${heard}<div class="iCIMS_TableRow"><label for="spec">Please specify <span class="iCIMS_Required">*</span></label>
      <select id="spec" name="spec" required><option value=""></option><option value="r">Contacted by Recruiter</option><option value="p">Job Posting</option></select></div>`,
    "https://homeoffice-na-urbn.icims.com/jobs/31640/urbn-senior-product-manager/candidate?in_iframe=1");
    const r = await runAutofill({ doc, profile: linkedIn, answers, company: "Urban Outfitters, Inc." });
    expect(item(r, /^Please specify$/)).toMatchObject({ key: "how_heard", status: "filled", value: "Job Posting" });
  });

  it("leaves a “Please specify” under any other question alone", async () => {
    const doc = page(`<div class="iCIMS_TableRow"><label for="grad">Did You Graduate?</label><select id="grad" name="grad"><option value=""></option><option>Yes</option><option>No</option></select></div>
      <div class="iCIMS_TableRow"><label for="spec">Please specify <span class="iCIMS_Required">*</span></label><input type="text" id="spec" name="spec" required></div>`);
    const r = await runAutofill({ doc, profile: linkedIn, answers, company: "H&R Block" });
    expect(item(r, /^Please specify$/).key).toBe("custom");
    expect((doc.getElementById("spec") as HTMLInputElement).value).toBe("");
  });
});

/**
 * iCIMS's Address, drawn as its own dropdown over an address lookup: "— Enter Manually —" and what the lookup found for
 * what was typed. Its script, as icims.test.ts models it: a mousedown opens it, typing searches, a click on a row chooses.
 */
function addressLookup(doc: Document, id: string, found: (typed: string) => string[]): void {
  const select = doc.getElementById(id) as HTMLSelectElement;
  const fake = doc.getElementById(`${id}_icimsDropdown`)!;
  const ctnr = doc.getElementById(`${fake.id}_ctnr`)!;
  const search = ctnr.querySelector<HTMLInputElement>("input.dropdown-search")!;
  const ul = doc.getElementById(`${id}_dropdown-results`)!;
  let open = false;
  let typed = "";
  const load = (q: string) => setTimeout(() => {
    ul.innerHTML = ["— Enter Manually —", ...found(q)].map((t, i) => `<li class="dropdown-result result-selectable" role="option" dropdown-index="${i}" title="${t}">${t}</li>`).join("");
  }, 100);
  const shut = () => { open = false; ctnr.classList.add("dropdown-invisible"); fake.setAttribute("aria-expanded", "false"); };
  doc.addEventListener("mousedown", (e) => {
    const t = e.target as Node;
    if (fake.contains(t)) {
      if (open) return shut();
      open = true;
      ctnr.classList.remove("dropdown-invisible");
      fake.setAttribute("aria-expanded", "true");
      load(search.value);
    } else if (open && !ctnr.contains(t)) shut();
  });
  search.addEventListener("keyup", () => { if (search.value !== typed) { typed = search.value; setTimeout(() => load(typed), 300); } });
  ul.addEventListener("click", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("li.result-selectable");
    if (!row) return;
    const label = row.textContent!.trim();
    select.innerHTML = "";
    select.add(new (doc.defaultView as unknown as typeof globalThis).Option(label, label, true, true));
    fake.querySelector(".dropdown-text")!.textContent = label;
    shut();
  });
}
const dropdown = (id: string, label: string) => `<div class="iCIMS_TableRow"><label for="${id}" id="label_${id}">${label} <span class="iCIMS_Required">*</span></label>
  <select id="${id}" name="${id}" class="form-control dropdown-hide" icimsdropdown-enabled="1"></select><a id="${id}_icimsDropdown" class="dropdown-select" aria-expanded="false" tabindex="0" aria-label="${label} *" aria-required="true" role="combobox"><span class="dropdown-text"><span class="dropdown-placeholder">— Make a Selection —</span></span></a><div id="${id}_icimsDropdown_ctnr" class="dropdown-container dropdown-invisible" aria-owns="${id}_dropdown-results"><input type="text" class="dropdown-search" autocomplete="off" placeholder="— Type to Search —" aria-label="— Type to Search —" role="combobox" aria-autocomplete="list" aria-controls="${id}_dropdown-results"><div aria-live="polite"><ul id="${id}_dropdown-results" class="dropdown-results" role="listbox"></ul></div></div></div>`;

describe("iCIMS's Address lookup (Urban Outfitters' “Address”, H&R Block's “Address line 1”)", () => {
  const home = { ...profile, basics: { ...profile.basics, address: "1264 Barnes St NW", city: "Atlanta", region: "Georgia", postalCode: "30318" } };
  const found = (typed: string) => (/1264/.test(typed) ? ["1264 Barnes Street NW, Atlanta, GA, USA"] : []);

  for (const label of ["Address", "Address line 1"]) {
    it(`chooses the row that is the record's own street for “${label}”`, async () => {
      const doc = page(dropdown("-1_PersonProfileFields.AddressStreet1", label));
      addressLookup(doc, "-1_PersonProfileFields.AddressStreet1", found);
      const r = await runAutofill({ doc, profile: home, answers, company: "Urban Outfitters, Inc." });
      expect(item(r, new RegExp(`^${label}$`))).toMatchObject({ key: "address", status: "filled", value: "1264 Barnes Street NW, Atlanta, GA, USA" });
    });
  }

  it("does not take someone else's address the lookup offers", async () => {
    const doc = page(dropdown("-1_PersonProfileFields.AddressStreet1", "Address"));
    addressLookup(doc, "-1_PersonProfileFields.AddressStreet1", (t) => (/1264/.test(t) ? ["1246 Barnes Street NW, Atlanta, GA, USA"] : []));
    const r = await runAutofill({ doc, profile: home, answers, company: "Urban Outfitters, Inc." });
    expect(item(r, /^Address$/).status).not.toBe("filled");
  });
});

/**
 * A list that opens only when something is typed in it (react-select on Greenhouse's job boards, in a background tab where
 * the click's focus never lands). Kestrel looks at its rows for the agent: InterSystems' "Job Location" reached the stand-in
 * with none, so its record-backed answer could not be given (8 Nov 2026).
 */
describe("the rows of a list that opens only on typing (InterSystems' Job Location)", () => {
  const ROWS = ["Able to work at job location", "Able to relocate to job location", "Unable to work or relocate to job location (remote work required)"];
  it("are read for the agent, and nothing is chosen", async () => {
    const doc = page(`<div class="field-wrapper"><div class="select__container"><label id="q-label" for="q">Job Location<span aria-hidden="true">*</span></label>
      <div class="select-shell"><div class="select__control"><div class="select__value-container"><div class="select__input-container"><input class="select__input" id="q" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-haspopup="true" aria-labelledby="q-label" aria-required="true" value=""></div></div></div><div class="menu-slot"></div></div></div></div>`,
    "https://job-boards.greenhouse.io/embed/job_app?for=intersystems&token=1");
    const input = doc.getElementById("q") as HTMLInputElement;
    const slot = doc.querySelector(".menu-slot")!;
    // react-select's default filter: case-insensitive, trimmed, matched anywhere in the row.
    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      const rows = ROWS.filter((r) => r.toLowerCase().includes(q));
      slot.innerHTML = `<div class="select__menu" role="listbox">${rows.map((r, i) => `<div class="select__option" role="option" id="opt-${i}">${r}</div>`).join("") || `<div class="select__menu-notice">No options</div>`}</div>`;
      input.setAttribute("aria-expanded", "true");
    });
    const r = await runAutofill({ doc, profile, answers, company: "InterSystems" });
    const loc = item(r, /^Job Location$/);
    expect(loc.status).toBe("unanswered");
    expect(loc.options).toEqual(ROWS);
    expect(input.value).toBe("");
  });
});
