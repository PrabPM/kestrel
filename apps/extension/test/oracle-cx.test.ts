import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill, type FillReport, type ReportItem } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * Oracle Recruiting's application form draws its single-choice lists ("cx-select") as a role="grid" list
 * of role="gridcell" rows, put at the end of <body> when the list opens, and its ZIP Code is a search that
 * shows rows only once something is typed. Kestrel saw none of those rows: ADI's ZIP Code, "How did you find
 * out about this job?", Gender and Veteran Status were all left for the candidate (8 Nov 2026). The markup
 * here follows Oracle's own component (static.oracle.com …/oj-hcm-ce/…/main-minimal.js).
 */
const URL_ = "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1/apply/section/1";

const field = (id: string, label: string, search = false) => `
  <div class="input-row"><span class="input-row__label" id="labelText-${id}">${label}</span>
    <div class="cx-select-container"><div class="input-field-container"><div class="input-field-container__left">
      <input id="${id}" name="${id}" class="cx-select-input${search ? " cx-select-input--auto-suggest" : ""}" type="text" role="combobox"
        aria-autocomplete="list" aria-haspopup="grid" aria-controls="${id}-listbox" aria-expanded="false" aria-required="true" aria-labelledby="labelText-${id}">
    </div></div></div>
  </div>`;

/** The component's behaviour: open on click (or, for a search, on typing), filter by what is typed, a click on a row chooses it. */
function cxSelect(doc: Document, id: string, all: string[], search = false): void {
  const box = doc.getElementById(id) as HTMLInputElement;
  const close = () => { doc.getElementById(`${id}-cx-select__modal`)?.remove(); box.setAttribute("aria-expanded", "false"); };
  const open = () => {
    close();
    const typed = box.value.trim().toLowerCase();
    const rows = all.filter((l) => !typed || l.toLowerCase().includes(typed));
    const modal = doc.createElement("div");
    modal.className = "cx-select__options";
    modal.id = `${id}-cx-select__modal`;
    modal.innerHTML = `<div class="cx-select-container cx-select-dropdown--open"><div class="cx-select__listbox" id="${id}-listbox-container">
      <div class="cx-select__list" role="${rows.length ? "grid" : "status"}" id="${id}-listbox" tabindex="-1">
        ${rows.map((l, i) => `<div role="row"><div tabindex="-1" role="gridcell" id="${id}-listitem-${i}" aria-selected="false" class="cx-select__list-item"><div class="cx-select__list-item-container"><span class="cx-select__list-item--content">${l}</span></div></div></div>`).join("")}
        ${rows.length ? "" : `<div class="cx-select__list-item--no-results">No results found</div>`}
      </div></div></div>`;
    doc.body.appendChild(modal);
    box.setAttribute("aria-expanded", "true");
    modal.querySelectorAll<HTMLElement>("[role='gridcell']").forEach((c) => c.addEventListener("click", () => { box.value = c.textContent!.trim(); close(); }));
  };
  if (!search) box.addEventListener("click", open);
  box.addEventListener("input", () => { if (!search || box.value.trim().length >= 3) open(); else close(); });
}

const find = (r: FillReport, label: RegExp): ReportItem => {
  const item = r.items.find((i) => label.test(i.label));
  if (!item) throw new Error(`no field matching ${label}; have: ${r.items.map((i) => i.label).join(" | ")}`);
  return item;
};

function page(): Document {
  const doc = new JSDOM(`<!doctype html><title>Product Manager - Acme Careers</title><body><form>
    ${field("zip", "ZIP Code", true)}
    ${field("source", "How did you find out about this job?")}
    ${field("gender", "Gender")}
    ${field("veteran", "Veteran Status")}
  </form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
  cxSelect(doc, "zip", ["94105 San Francisco, CA", "94107 San Francisco, CA", "94108 San Francisco, CA"], true);
  cxSelect(doc, "source", ["Employee Referral", "Company Website", "LinkedIn", "Indeed", "Job Board"]);
  cxSelect(doc, "gender", ["Male", "Female", "I do not wish to self-identify"]);
  cxSelect(doc, "veteran", ["I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I don't wish to answer"]);
  return doc;
}

describe("Oracle Recruiting: its own dropdowns (cx-select)", () => {
  it("reads the grid rows and chooses from them", async () => {
    const doc = page();
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(find(r, /^Gender$/)).toMatchObject({ status: "filled", value: "Female" });
    expect(find(r, /^Veteran Status$/)).toMatchObject({ status: "filled", value: "I am not a protected veteran" });
    expect(find(r, /How did you find out/)).toMatchObject({ key: "how_heard", status: "filled", value: "Company Website" });
    // No list is left open over the form.
    expect(doc.querySelector(".cx-select__options")).toBeNull();
  });

  it("searches the ZIP Code and takes the row that starts with it", async () => {
    const doc = page();
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(find(r, /^ZIP Code$/)).toMatchObject({ key: "postal_code", status: "filled", value: "94107 San Francisco, CA" });
  });

  it("says the list did not offer the saved answer, not that the profile lacks it", async () => {
    const doc = new JSDOM(`<!doctype html><title>Acme Careers</title><body><form>${field("source", "How did you find out about this job?")}</form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
    cxSelect(doc, "source", ["Employee Referral", "Recruiter"]);
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    const item = find(r, /How did you find out/);
    expect(item.status).toBe("unanswered");
    expect(item.reason).toMatch(/is not one of this list's options/);
    expect(item.reason).not.toMatch(/Not in your profile/);
  });
});

/**
 * Oracle's address lists (GCI, Photon, Subaru, 8 Nov 2026): Postal Code, City and County open on a first page of
 * rows written "ZIP, Town, County, ST" / "Town, County, ST" / "County, ST", and keep that page on screen while a
 * typed search runs on the server. Kestrel chose from the first page, found nothing, and left them for the candidate.
 */
function slowSelect(doc: Document, id: string, all: string[], wait = 600): void {
  const box = doc.getElementById(id) as HTMLInputElement;
  const close = () => { doc.getElementById(`${id}-cx-select__modal`)?.remove(); box.setAttribute("aria-expanded", "false"); };
  const show = (rows: string[]) => {
    close();
    const modal = doc.createElement("div");
    modal.className = "cx-select__options";
    modal.id = `${id}-cx-select__modal`;
    modal.innerHTML = `<div class="cx-select__list" role="grid" id="${id}-listbox">${rows.map((l, i) => `<div role="row"><div role="gridcell" id="${id}-listitem-${i}" class="cx-select__list-item"><span>${l}</span></div></div>`).join("")}</div>`;
    doc.body.appendChild(modal);
    box.setAttribute("aria-expanded", "true");
    modal.querySelectorAll<HTMLElement>("[role='gridcell']").forEach((c) => c.addEventListener("click", () => { box.value = c.textContent!.trim(); close(); }));
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  box.addEventListener("click", () => show(all.slice(0, 4)));
  box.addEventListener("input", () => {
    clearTimeout(timer);
    const typed = box.value.trim().toLowerCase();
    timer = setTimeout(() => show(all.filter((l) => l.toLowerCase().startsWith(typed))), wait);
  });
}

describe("Oracle Recruiting: the address lists", () => {
  function address(): Document {
    const doc = new JSDOM(`<!doctype html><title>Acme Careers</title><body><form>
      ${field("zip", "Postal Code")}
      ${field("city", "City")}
      ${field("county", "County/Borough")}
    </form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
    slowSelect(doc, "zip", ["00501, Holtsville, Suffolk, NY", "00544, Holtsville, Suffolk, NY", "00601, Adjuntas, Adjuntas, PR", "00602, Aguada, Aguada, PR", "94105, San Francisco, San Francisco, CA", "94107, San Francisco, San Francisco, CA"]);
    slowSelect(doc, "city", ["A and M College, Brazos, TX", "Aaronsburg, Centre, PA", "Abac, Tift, GA", "Abbeville, Abbeville, SC", "San Francisco, Costilla, CO", "San Francisco, San Francisco, CA"]);
    slowSelect(doc, "county", ["Alameda, CA", "Alpine, CA", "Amador, CA", "Butte, CA", "San Diego, CA", "San Francisco, CA", "San Joaquin, CA"]);
    return doc;
  }

  it("waits for the search, takes the town in the candidate's own state, and the county that goes with the ZIP", async () => {
    const doc = address();
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(find(r, /^Postal Code$/)).toMatchObject({ key: "postal_code", status: "filled", value: "94107, San Francisco, San Francisco, CA" });
    expect(find(r, /^City$/)).toMatchObject({ key: "city", status: "filled", value: "San Francisco, San Francisco, CA" });
    expect(find(r, /^County\/Borough$/)).toMatchObject({ status: "filled", value: "San Francisco, CA" });
  }, 30_000);

  it("does not pick a same-named town in another state when its own is not offered", async () => {
    const doc = new JSDOM(`<!doctype html><title>Acme Careers</title><body><form>${field("city", "City")}</form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
    slowSelect(doc, "city", ["A and M College, Brazos, TX", "Aaronsburg, Centre, PA", "Abac, Tift, GA", "Abbeville, Abbeville, SC", "San Francisco, Costilla, CO", "San Francisco, Starr, TX"]);
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(find(r, /^City$/).status).not.toBe("filled");
    expect((doc.getElementById("city") as HTMLInputElement).value).toBe("");
  }, 30_000);
});

describe("Oracle Recruiting: a required Middle Name", () => {
  it("is left empty and is not counted as a question for the candidate", async () => {
    const doc = new JSDOM(`<!doctype html><title>Acme Careers</title><body><form>
      <label for="fn">First Name</label><input id="fn" type="text" aria-required="true">
      <label for="mn">Middle Name</label><input id="mn" type="text" aria-required="true">
      <label for="ln">Last Name</label><input id="ln" type="text" aria-required="true">
    </form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(r.items.some((i) => /middle/i.test(i.label))).toBe(false);
    expect((doc.getElementById("mn") as HTMLInputElement).value).toBe("");
    expect((doc.getElementById("fn") as HTMLInputElement).value).toBe("Maya");
  });
});

describe("Oracle Recruiting: the address block that draws itself late", () => {
  it("waits for the Country list before filling (Photon, 8 Nov 2026)", async () => {
    const doc = new JSDOM(`<!doctype html><title>Acme Careers</title><body><form>
      <label for="fn">First Name</label><input id="fn" type="text">
      <address-form></address-form>
    </form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
    setTimeout(() => {
      doc.querySelector("address-form")!.innerHTML = `<label for="country">Country</label>
        <select id="country" required><option value=""></option><option>Canada</option><option>United States</option></select>`;
    }, 1500);
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect((doc.getElementById("country") as HTMLSelectElement | null)?.value).toBe("United States");
    expect(r.items.find((i) => i.label === "Country")).toMatchObject({ status: "filled" });
  }, 30_000);
});

describe("Oracle Recruiting: a Yes left in a number box", () => {
  it("empties Oracle's relocation length and reason when an earlier fill put Yes there (Photon)", async () => {
    const doc = new JSDOM(`<!doctype html><title>Acme Careers</title><body><form>
      <label for="len">Length of Willing to Relocate</label><input id="len" type="text" value="Yes">
      <label for="why">Relocation Reason</label><input id="why" type="text" value="Yes">
      <label for="note">Comments</label><input id="note" type="text" value="Yes">
    </form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
    await runAutofill({ doc, profile, answers, company: "Acme" });
    expect((doc.getElementById("len") as HTMLInputElement).value).toBe("");
    expect((doc.getElementById("why") as HTMLInputElement).value).toBe("");
    expect((doc.getElementById("note") as HTMLInputElement).value).toBe("Yes");
  });
});

describe("Oracle Recruiting: one town in several counties", () => {
  it("takes the county of the ZIP code, and guesses none without it", async () => {
    const rows = ["Abac, Tift, GA", "Abbeville, Wilcox, GA", "Aaronsburg, Centre, PA", "A and M College, Brazos, TX", "San Francisco, Marin, CA", "San Francisco, San Francisco, CA"];
    const make = (withZip: boolean) => {
      const doc = new JSDOM(`<!doctype html><title>Acme Careers</title><body><form>
        ${withZip ? field("zip", "Postal Code") : ""}${field("city", "City")}
      </form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
      if (withZip) slowSelect(doc, "zip", ["00501, Holtsville, Suffolk, NY", "00544, Holtsville, Suffolk, NY", "00601, Adjuntas, Adjuntas, PR", "00602, Aguada, Aguada, PR", "94107, San Francisco, San Francisco, CA"]);
      slowSelect(doc, "city", rows);
      return doc;
    };
    const a = make(true);
    const r = await runAutofill({ doc: a, profile, answers, company: "Acme" });
    expect(find(r, /^City$/)).toMatchObject({ status: "filled", value: "San Francisco, San Francisco, CA" });
    const b = make(false);
    await runAutofill({ doc: b, profile, answers, company: "Acme" });
    expect((b.getElementById("city") as HTMLInputElement).value).toBe("");
  }, 30_000);
});
