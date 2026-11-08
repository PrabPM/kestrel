import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import { discoverFields } from "../src/engine/discover";
import { writeChoice } from "../src/engine/drivers";
import { answers, profile } from "./profile";

/**
 * Copeland asks "School or University" as a Workday prompt over a world list of schools. The owner's second school is
 * "Faculty of Management Studies (FMS), University of Delhi": searched whole and then by its first words ("Faculty of"),
 * the list offered "Adam Mickiewicz University Faculty of Theology" and the required field was left (8 Nov 2026). The
 * list names the university. The prompt: Enter searches, a row is chosen by a click and drawn as a pill.
 */
const SCHOOLS = [
  "Adam Mickiewicz University Faculty of Theology", "Al Fateh University Faculty of Veterinary Medicine", "Delhi Technological University",
  "Faculty of Law, University of Delhi", "Georgia Institute of Technology", "University of Delhi",
];
const FMS = "Faculty of Management Studies (FMS), University of Delhi";

function page() {
  const id = "a1b2c3d4-0000-4000-8000-000000000001";
  const doc = new JSDOM(`<!doctype html><body>
    <div data-automation-id="progressBarActiveStep"><label>current step 2 of 5</label><label>My Experience</label></div>
    <div role="group" aria-labelledby="Education-section"><h4 id="Education-section">Education</h4>
      <div role="group" aria-labelledby="Education-2-panel"><h5 id="Education-2-panel">Education 2</h5>
        <div data-automation-id="formField-school" data-fkit-id="education-9--school">
          <label for="education-9--school"><span>School or University<abbr aria-hidden="true">*</abbr></span></label>
          <div data-automation-id="multiSelectContainer" id="${id}" data-uxi-widget-type="multiselect">
            <div data-automation-id="multiselectInputContainer">
              <input placeholder="Search" aria-required="true" autocomplete="off" data-uxi-widget-type="selectinput" data-uxi-multiselect-id="${id}" id="education-9--school" value="">
              <div data-automation-id="promptSelectionLabel"></div>
              <ul role="listbox" data-automation-id="selectedItemList" data-uxi-multiselect-id="${id}"></ul>
              <span data-automation-id="promptIcon"></span>
            </div>
          </div>
        </div>
      </div>
    </div></body>`, { url: "https://copeland.wd5.myworkdayjobs.com/en-US/copeland_external_careers_page/job/X/apply/applyManually", pretendToBeVisual: true }).window.document;
  const input = doc.getElementById("education-9--school") as HTMLInputElement;
  const chosen = doc.querySelector("[data-automation-id='selectedItemList']")!;
  const searched: string[] = [];
  const popup = () => doc.querySelector("[data-automation-widget='wd-popup']");
  input.addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key !== "Enter") return;
    const q = input.value.trim().toLowerCase();
    searched.push(q);
    setTimeout(() => {
      popup()?.remove();
      const p = doc.createElement("div");
      p.setAttribute("data-automation-widget", "wd-popup");
      const hits = SCHOOLS.filter((s) => s.toLowerCase().includes(q));
      p.innerHTML = hits.length ? hits.map((h) => `<div role="option"><div data-automation-id="promptLeafNode" data-uxi-multiselect-id="${id}"><div data-automation-id="promptOption">${h}</div><div data-automation-id="radioBtn"></div></div></div>`).join("") : `<div data-automation-id="noItems">No Items.</div>`;
      p.querySelectorAll<HTMLElement>("[data-automation-id='promptLeafNode']").forEach((o) => o.addEventListener("click", () => {
        chosen.innerHTML = `<li role="presentation" data-uxi-widget-type="selectinputlistitem"><div role="option" data-automation-id="selectedItem"><div data-automation-id="DELETE_charm"></div><p data-automation-id="promptOption">${o.textContent}</p></div></li>`;
        input.value = "";
        popup()?.remove();
      }));
      doc.body.append(p);
    }, 150);
  });
  doc.addEventListener("click", (e) => { const p = popup(); if (p && !p.contains(e.target as Node) && !doc.getElementById(id)!.contains(e.target as Node)) p.remove(); });
  const pills = () => Array.from(chosen.querySelectorAll("p")).map((p) => p.textContent);
  return { doc, pills, searched, field: () => discoverFields(doc).find((f) => f.label === "School or University")! };
}

describe("a school given as faculty and university, on a Workday school list", () => {
  it("searches for the university and chooses it", async () => {
    const { field, pills, searched } = page();
    expect(await writeChoice(field(), "edu_school", FMS)).toMatchObject({ ok: true, shown: "University of Delhi" });
    expect(pills()).toEqual(["University of Delhi"]);
    // The university is searched before the faculty's first words, whose hits are other schools' faculties.
    expect(searched.indexOf("university of delhi")).toBeGreaterThan(0);
    expect(searched).not.toContain("faculty of");
  }, 30_000);

  it("fills the owner's second school in the second Education block", async () => {
    const { doc, pills } = page();
    const owner = { ...profile, education: [profile.education[0], { ...profile.education[1], school: FMS }] };
    const r = await runAutofill({ doc, profile: owner, answers, company: "Copeland" });
    expect(r.items.find((i) => i.key === "edu_school")).toMatchObject({ status: "filled", value: "University of Delhi" });
    expect(pills()).toEqual(["University of Delhi"]);
  }, 60_000);

  it("still takes a school searched by its whole name", async () => {
    const { field, pills, searched } = page();
    expect(await writeChoice(field(), "edu_school", "Georgia Institute of Technology")).toMatchObject({ ok: true, shown: "Georgia Institute of Technology" });
    expect(pills()).toEqual(["Georgia Institute of Technology"]);
    expect(searched).toEqual(["georgia institute of technology"]);
  }, 30_000);
});
