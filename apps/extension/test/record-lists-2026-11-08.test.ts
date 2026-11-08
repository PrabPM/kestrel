import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill, type FillReport, type ReportItem } from "../src/engine";
import { answers, profile } from "./profile";

/** Lists the owner's record settles but whose rows are not Yes / No (Muon Space, Defense Unicorns, 8 Nov 2026). */
const page = (body: string) => new JSDOM(`<!doctype html><body><form>${body}</form></body>`, { url: "https://job-boards.greenhouse.io/embed/job_app?for=muonspace", pretendToBeVisual: true }).window.document;
const item = (r: FillReport, label: RegExp): ReportItem => {
  const it = r.items.find((i) => label.test(i.label));
  if (!it) throw new Error(`no field matching ${label}; have: ${r.items.map((i) => i.label).join(" | ")}`);
  return it;
};
const select = (id: string, label: string, options: string[]) => `<label for="${id}">${label}</label><select id="${id}" required><option value="">Select...</option>${options.map((o, i) => `<option value="${i}">${o}</option>`).join("")}</select>`;
const PERSON = select("person", "U.S. Export Control laws require that access to certain technical information be limited to U.S. Persons (U.S. Citizens and Lawful Permanent Residents/Green Card Holders) and individuals granted appropriate export authorization. Which of the following applies to you?", ["US Citizen", "Lawful Permanent Resident", "Protected Person", "None"]);
const HOLD = select("hold", "Do you currently hold a security clearance?", ["Yes, I currently hold a SECRET or L Clearance", "Yes, I currently hold a Top Secret or Q Clearance", "Yes, I currently hold a TS/SCI Clearance", "Yes, but I currently hold a US Security Clearance not listed here", "No, but I held a US Security Clearance in the past 24 months", "No, I have no US Security Clearance or it was active longer than two years ago"]);
const LEVEL = select("level", "Do you hold an ACTIVE U.S. Government issued clearance? If so, what level? **Note: this position requires U.S. Citizenship.", ["None", "Interim Public Trust", "Public Trust", "Confidential", "Secret", "Top Secret", "TS/SCI"]);
const owner = { ...profile, eligibility: { ...profile.eligibility, usCitizen: "yes" as const, holdsClearance: "no" as const } };
const pick = (doc: Document, id: string) => (doc.getElementById(id) as HTMLSelectElement).value;

describe("status lists the record settles", () => {
  it("chooses the citizen's row and the plain no-clearance rows", async () => {
    const doc = page(PERSON + HOLD + LEVEL);
    const r = await runAutofill({ doc, profile: owner, answers, company: "Muon Space" });
    expect(item(r, /Export Control/)).toMatchObject({ key: "us_citizen", status: "filled", value: "US Citizen" });
    expect(item(r, /currently hold a security clearance/)).toMatchObject({ key: "clearance", status: "filled" });
    expect(item(r, /ACTIVE U\.S\. Government/)).toMatchObject({ key: "clearance", status: "filled", value: "None" });
    expect([pick(doc, "person"), pick(doc, "hold"), pick(doc, "level")]).toEqual(["0", "5", "0"]);
  });

  it("reads a U.S.-person list by its rows when they show only once opened", async () => {
    const label = "U.S. Export Control laws require that access to certain technical information be limited to U.S. Persons (U.S. Citizens and Lawful Permanent Residents/Green Card Holders) and individuals granted appropriate export authorization. Which of the following applies to you?";
    const { doc, btn } = openedList(label, ["Select One", "US Citizen", "Lawful Permanent Resident", "Protected Person", "None"]);
    const r = await runAutofill({ doc, profile: owner, answers, company: "Muon Space" });
    expect(item(r, /Export Control/)).toMatchObject({ key: "us_citizen", status: "filled", value: "US Citizen" });
    expect(btn.textContent).toBe("US Citizen");
  });

  it("reads a clearance-level list asked under a citizenship note when its rows show only once opened", async () => {
    const label = "Do you hold an ACTIVE U.S. Government issued clearance? If so, what level? **Note: this position requires U.S. Citizenship.";
    const { doc, btn } = openedList(label, ["Select One", "None", "Interim Public Trust", "Public Trust", "Confidential", "Interim Secret", "Secret", "Interim Top Secret", "Top Secret", "TS/SCI", "TS/SSBI"]);
    const r = await runAutofill({ doc, profile: owner, answers, company: "Defense Unicorns" });
    expect(item(r, /ACTIVE U\.S\. Government/)).toMatchObject({ key: "clearance", status: "filled", value: "None" });
    expect(btn.textContent).toBe("None");
  });

  it("leaves them to a candidate whose record does not say", async () => {
    const doc = page(PERSON + HOLD + LEVEL);
    const lpr = { ...profile, eligibility: { ...profile.eligibility, usCitizen: "no" as const, usPerson: "yes" as const } };
    await runAutofill({ doc, profile: lpr, answers, company: "Muon Space" });
    expect([pick(doc, "person"), pick(doc, "hold"), pick(doc, "level")]).toEqual(["", "", ""]);
  });
});

/** A list whose rows appear only once it is opened, as Workday's and Greenhouse's are. */
function openedList(label: string, rows: string[]) {
  const doc = new JSDOM(`<!doctype html><title>Apply</title><body><form>
    <div data-automation-id="formField-q"><label id="ql">${label}</label>
    <button type="button" aria-haspopup="listbox" aria-labelledby="ql" id="q">Select One</button></div>
  </form></body>`, { url: "https://acme.wd1.myworkdayjobs.com/en-US/careers/job/1/apply/applyManually", pretendToBeVisual: true }).window.document;
  const btn = doc.getElementById("q")!;
  btn.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Escape") doc.querySelector("[role='listbox']")?.remove(); });
  btn.addEventListener("click", () => {
    if (doc.querySelector("[role='listbox']")) return;
    const ul = doc.createElement("ul");
    ul.setAttribute("role", "listbox");
    for (const t of rows) {
      const li = doc.createElement("li");
      li.setAttribute("role", "option");
      li.textContent = t;
      li.addEventListener("click", () => { btn.textContent = t; ul.remove(); });
      ul.append(li);
    }
    doc.body.append(ul);
  });
  return { doc, btn };
}
