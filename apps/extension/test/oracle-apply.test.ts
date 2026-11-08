import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill, type FillReport, type ReportItem } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * Oracle Recruiting's address block (address-form-v2), as its own script draws it (static.oracle.com …/oj-hcm-ce/
 * 2607.26…/main-minimal.js, read 8 Nov 2026). State, County, City and Postal Code are one hierarchy:
 * - a list searches only among rows under what its parents hold (the City's "Atlanta, Clayton" narrows the ZIP list to Clayton);
 * - choosing a row empties every list below it (onChange → clearChildFormElements);
 * - choosing a row fills the empty lists above it, each after a lookup of its own, drawn meanwhile as a
 *   "cx-select--loading" skeleton in place of the box (setParentFormElements, isPreValueLoading);
 * - a box whose text was emptied loses its choice on blur, and so do the lists below it;
 * - each chosen list has a "Remove value for the … field" button.
 * Nokia's Postal Code offered only "30320, Atlanta, Clayton" and Hilton's and ADI's only "30030, Atlanta, Dekalb": a town and
 * county kept from an earlier attempt hid the candidate's own ZIP code, and the runs stopped on it (8 Nov 2026).
 */
const URL_ = "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1/apply/section/1";

type Level = "state" | "county" | "city" | "zip";
const LEVELS: Level[] = ["state", "county", "city", "zip"];
const LABEL: Record<Level, string> = { state: "State", county: "County", city: "City", zip: "Postal Code" };
const ROWS: Record<Level, string[]> = {
  state: ["Arizona", "California", "New York"],
  county: ["Maricopa, AZ", "Alameda, CA", "Marin, CA", "San Francisco, CA", "Suffolk, NY"],
  city: ["Phoenix, Maricopa, AZ", "Oakland, Alameda, CA", "San Francisco, Marin, CA", "San Francisco, San Francisco, CA", "San Rafael, Marin, CA", "Holtsville, Suffolk, NY"],
  zip: ["00501, Holtsville, Suffolk, NY", "00544, Holtsville, Suffolk, NY", "11742, Holtsville, Suffolk, NY", "85001, Phoenix, Maricopa, AZ", "94107, San Francisco, San Francisco, CA", "94108, San Francisco, San Francisco, CA", "94601, Oakland, Alameda, CA", "94901, San Rafael, Marin, CA", "94903, San Rafael, Marin, CA", "94965, San Francisco, Marin, CA"],
};
const STATES: Record<string, string> = { CA: "California", NY: "New York", AZ: "Arizona" };

/** The rows above a row: "94107, San Francisco, San Francisco, CA" → its city, county and state. */
function above(level: Level, row: string): Partial<Record<Level, string>> {
  const p = row.split(",").map((s) => s.trim());
  const st = p[p.length - 1];
  if (level === "zip") return { city: p.slice(1).join(", "), county: `${p[2]}, ${st}`, state: STATES[st] };
  if (level === "city") return { county: `${p[1]}, ${st}`, state: STATES[st] };
  if (level === "county") return { state: STATES[st] };
  return {};
}

interface Block { value: Record<Level, string>; box: Record<Level, HTMLInputElement> }

function address(order: Level[], preset: Partial<Record<Level, string>> = {}, lookup = 700, debounce = 500): { doc: Document; block: Block } {
  const row = (l: Level) => `
    <div class="input-row input-row--has-picker geo-hierarchy-form-element">
      <label class="input-row__label cx-select__label" for="geo-${l}"><span class="input-row__label-text">${LABEL[l]}<span aria-hidden="true">*</span></span></label>
      <div class="input-row__control-container"><div class="cx-select-container"><div class="input-field-container">
        <div class="input-field-container__left"><input id="geo-${l}" name="${l}" class="cx-select-input" type="text" role="combobox" aria-autocomplete="list"
          aria-haspopup="grid" aria-controls="geo-${l}-listbox" aria-expanded="false" aria-required="true"></div>
        <div class="input-field-container__right"><button type="button" id="geo-${l}-reset-button" aria-label="Remove value for the ${LABEL[l]} field" hidden></button></div>
      </div></div></div>
    </div>`;
  const doc = new JSDOM(`<!doctype html><title>Acme Careers</title><body><form>
    <address-form-v2><div class="address-form">${order.map(row).join("")}</div></address-form-v2>
  </form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
  const box = Object.fromEntries(LEVELS.map((l) => [l, doc.getElementById(`geo-${l}`) as HTMLInputElement])) as Record<Level, HTMLInputElement>;
  const value = { state: "", county: "", city: "", zip: "" } as Record<Level, string>;
  const block: Block = { value, box };

  const show = (l: Level) => {
    box[l].value = value[l];
    const reset = doc.getElementById(`geo-${l}-reset-button`)!;
    if (value[l]) reset.removeAttribute("hidden"); else reset.setAttribute("hidden", "");
  };
  const close = (l: Level) => { doc.getElementById(`geo-${l}-cx-select__modal`)?.remove(); box[l].setAttribute("aria-expanded", "false"); };
  const isOpen = (l: Level) => !!doc.getElementById(`geo-${l}-cx-select__modal`);
  const set = (l: Level, v: string) => {
    value[l] = v;
    show(l);
    // Everything below is emptied…
    for (const c of LEVELS.slice(LEVELS.indexOf(l) + 1)) { value[c] = ""; show(c); }
    // …and every empty list above is looked up and filled, drawn as a skeleton meanwhile.
    if (!v) return;
    const up = above(l, v);
    for (const p of LEVELS.slice(0, LEVELS.indexOf(l))) {
      if (value[p] || !up[p]) continue;
      const input = box[p];
      const skeleton = doc.createElement("div");
      skeleton.className = "skeleton cx-select--loading";
      skeleton.setAttribute("role", "progressbar");
      skeleton.setAttribute("aria-busy", "true");
      setTimeout(() => {
        input.replaceWith(skeleton);
        setTimeout(() => { value[p] = up[p]!; skeleton.replaceWith(input); show(p); }, lookup);
      }, 150);
    }
  };
  /** The rows a list may offer: those under what its parents hold. */
  const allowed = (l: Level) => ROWS[l].filter((r) => {
    const up = above(l, r);
    return LEVELS.slice(0, LEVELS.indexOf(l)).every((p) => !value[p] || up[p] === value[p]);
  });
  const open = (l: Level, rows: string[] | null) => {
    close(l);
    const modal = doc.createElement("div");
    modal.className = "cx-select__options";
    modal.id = `geo-${l}-cx-select__modal`;
    modal.innerHTML = rows
      ? `<div class="cx-select__list" role="${rows.length ? "grid" : "status"}" id="geo-${l}-listbox">${rows.map((r, i) => `<div role="row"><div role="gridcell" tabindex="-1" id="geo-${l}-listitem-${i}" class="cx-select__list-item"><span class="cx-select__list-item--content">${r}</span></div></div>`).join("")}${rows.length ? "" : `<div class="cx-select__list-item--no-results">No results found</div>`}</div>`
      : `<div class="cx-select__list" role="status" aria-busy="true" id="geo-${l}-listbox"><div class="cx-select__list-item--loading"><span></span></div></div>`;
    doc.body.appendChild(modal);
    box[l].setAttribute("aria-expanded", "true");
    modal.querySelectorAll<HTMLElement>("[role='gridcell']").forEach((c) => c.addEventListener("click", () => { close(l); set(l, c.textContent!.trim()); }));
  };
  for (const l of LEVELS) {
    const b = box[l];
    let timer: ReturnType<typeof setTimeout> | undefined;
    b.addEventListener("click", () => open(l, allowed(l).slice(0, 4)));
    // A search: the old page stays on screen through the debounce, then the list loads, then the server's rows.
    b.addEventListener("input", () => {
      clearTimeout(timer);
      const typed = b.value.trim().toLowerCase();
      timer = setTimeout(() => {
        open(l, null);
        timer = setTimeout(() => open(l, allowed(l).filter((r) => r.toLowerCase().startsWith(typed))), 300);
      }, debounce);
    });
    b.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key !== "Escape") return;
      if (isOpen(l)) close(l); else if (value[l]) set(l, "");
    });
    // Text that is not the chosen row's does not stay: emptied, the choice goes with it.
    b.addEventListener("blur", () => setTimeout(() => {
      if (isOpen(l) || b.value === value[l]) return;
      if (!b.value.trim()) set(l, ""); else show(l);
    }, 0));
    doc.getElementById(`geo-${l}-reset-button`)!.addEventListener("click", () => set(l, ""));
  }
  for (const l of LEVELS) { if (preset[l]) value[l] = preset[l]!; show(l); }
  return { doc, block };
}

const find = (r: FillReport, label: string): ReportItem => {
  const item = r.items.find((i) => i.label === label);
  if (!item) throw new Error(`no field ${label}; have: ${r.items.map((i) => i.label).join(" | ")}`);
  return item;
};
const RIGHT = { state: "California", county: "San Francisco, CA", city: "San Francisco, San Francisco, CA", zip: "94107, San Francisco, San Francisco, CA" };

describe("Oracle Recruiting: the address block", () => {
  it("clears a town and county an earlier attempt left, when they hide the candidate's ZIP code (Nokia, 8 Nov 2026)", async () => {
    const { doc, block } = address(["city", "county", "state", "zip"], { state: "California", county: "Marin, CA", city: "San Francisco, Marin, CA" });
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(block.value).toEqual(RIGHT);
    expect(find(r, "Postal Code")).toMatchObject({ key: "postal_code", status: "filled", value: RIGHT.zip });
    for (const l of ["City", "County", "State"]) expect(["kept", "filled"]).toContain(find(r, l).status);
  }, 60_000);

  it("does the same with the ZIP code first on the page (Hilton, ADI)", async () => {
    const { doc, block } = address(["zip", "city", "state", "county"], { state: "California", county: "Marin, CA", city: "San Francisco, Marin, CA" });
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(block.value).toEqual(RIGHT);
    expect(find(r, "Postal Code").status).toBe("filled");
  }, 60_000);

  it("chooses the ZIP code before the town above it, and lets Oracle fill the town, county and state", async () => {
    const { doc, block } = address(["city", "county", "state", "zip"]);
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(block.value).toEqual(RIGHT);
    for (const l of ["City", "County", "State", "Postal Code"]) expect(["kept", "filled"]).toContain(find(r, l).status);
  }, 60_000);

  it("does not choose a town while Oracle is still filling it from the ZIP code, which would empty the ZIP code", async () => {
    const { doc, block } = address(["zip", "city", "state", "county"], {}, 1500);
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(block.value).toEqual(RIGHT);
    expect(find(r, "Postal Code")).toMatchObject({ status: "filled", value: RIGHT.zip });
  }, 60_000);

  it("waits for a search that a background tab holds back, rather than reading the first page (Subaru, 8 Nov 2026)", async () => {
    // In a tab Chrome is not drawing, Oracle's half-second pause and its redraw each take about a second.
    const { doc, block } = address(["zip", "city", "state", "county"], {}, 700, 2500);
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(find(r, "Postal Code")).toMatchObject({ status: "filled", value: RIGHT.zip });
    expect(block.value).toEqual(RIGHT);
  }, 60_000);

  it("on a retry Oracle asked for, enters the address afresh from the ZIP code, never by choosing the town again", async () => {
    // What Oracle refused: a town and county that do not go with each other's ZIP (an earlier attempt's).
    const { doc, block } = address(["city", "county", "state", "zip"], { state: "California", county: "Marin, CA", city: "San Francisco, Marin, CA", zip: "94965, San Francisco, Marin, CA" });
    await runAutofill({ doc, profile, answers, company: "Acme", redo: ["City", "Postal Code"] });
    expect(block.value).toEqual(RIGHT);
  }, 60_000);
});

/**
 * Oracle's e-signature block: "Full Name", checked against the Last Name the form holds (its validator: some word of the
 * signature, lowercased, is a word of that last name; the server then checks it again). Photon refused one: "The
 * e-signature isn't valid. Enter the correct information." (8 Nov 2026).
 */
describe("Oracle Recruiting: the e-signature", () => {
  const page = (first: string, last: string, signed = "") => new JSDOM(`<!doctype html><title>Acme Careers</title><body><form>
    <div class="input-row input-row--text"><label for="fn">First Name</label><input id="fn" class="input-row__control" type="text" aria-required="true" value="${first}"></div>
    <div class="input-row input-row--text"><label for="ln">Last Name</label><input id="ln" class="input-row__control" type="text" aria-required="true" value="${last}"></div>
    <div class="esign-form"><div class="input-row input-row--text"><label for="sig">Full Name</label><input id="sig" class="input-row__control" type="text" autocomplete="off" aria-required="true" value="${signed}"></div></div>
  </form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
  const sig = (doc: Document) => (doc.getElementById("sig") as HTMLInputElement).value;

  // The profile's names, split across the boxes as the form holds them ("Maya" + "Devi Raman").
  const devi = { ...profile, basics: { ...profile.basics, firstName: "Maya Devi", lastName: "Raman" } };

  it("signs with the names as the form holds them", async () => {
    const doc = page("Maya", "Devi Raman");
    await runAutofill({ doc, profile: devi, answers, company: "Acme" });
    expect(sig(doc)).toBe("Maya Devi Raman");
  });

  it("signs again when what is there shares no word with the form's last name", async () => {
    const doc = page("Maya", "Devi Raman", "Maya");
    const r = await runAutofill({ doc, profile: devi, answers, company: "Acme" });
    expect(sig(doc)).toBe("Maya Devi Raman");
    expect(find(r, "Full Name").status).toBe("filled");
  });

  it("signs with the profile's last name where the résumé import left another (Photon, \"Prabhjot A\", 8 Nov 2026)", async () => {
    const doc = page("Maya", "R", "Maya R");
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect((doc.getElementById("ln") as HTMLInputElement).value).toBe("Raman");
    expect(sig(doc)).toBe("Maya Raman");
    expect(find(r, "Full Name").status).toBe("filled");
  });

  it("keeps a signature that has the last name, and signs from the profile on an empty form", async () => {
    const kept = page("Maya", "Raman", "Maya Raman");
    expect(find(await runAutofill({ doc: kept, profile, answers, company: "Acme" }), "Full Name").status).toBe("kept");
    const empty = page("", "");
    await runAutofill({ doc: empty, profile, answers, company: "Acme" });
    expect(sig(empty)).toBe("Maya Raman");
  });

  it("signs again on the retry when Oracle named it", async () => {
    const doc = page("Maya", "Raman", "Maya Raman");
    const r = await runAutofill({ doc, profile, answers, company: "Acme", redo: ["Full Name"] });
    expect(find(r, "Full Name")).toMatchObject({ status: "filled", value: "Maya Raman" });
  });
});

describe("Oracle Recruiting: the email's \"Use for communication\"", () => {
  it("ticks it: the email the candidate applies with is the channel Oracle writes to (Emerson, 8 Nov 2026)", async () => {
    // Oracle's checkbox-form-element, with the class its email row gives it.
    const doc = new JSDOM(`<!doctype html><title>Acme Careers</title><body><form>
      <div class="input-row input-row--checkbox email-preferred-channel--checkbox" aria-labelledby="lbl-pref">
        <input type="checkbox" class="input-row__hidden-control" id="af-checkbox-pref" aria-labelledby="lbl-pref" aria-required="true">
        <div class="input-row__control-container"><label role="status" class="apply-flow-input-checkbox" for="af-checkbox-pref">
          <span class="apply-flow-input-checkbox__button"></span><span id="lbl-pref" class="apply-flow-input-checkbox__label">Use for communication</span>
        </label></div>
      </div>
      <div class="input-row input-row--checkbox"><input type="checkbox" id="af-checkbox-other" aria-labelledby="lbl-other" aria-required="true">
        <label for="af-checkbox-other"><span id="lbl-other">I hold a commercial pilot licence</span></label></div>
    </form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect((doc.getElementById("af-checkbox-pref") as HTMLInputElement).checked).toBe(true);
    expect(find(r, "Use for communication").status).toBe("filled");
    // Any other box stays the candidate's.
    expect((doc.getElementById("af-checkbox-other") as HTMLInputElement).checked).toBe(false);
  });
});
