import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill, type FillReport, type ReportItem } from "../src/engine";
import { answers, profile } from "./profile";

/** Barclays' Application Questions, worded as its Workday page showed them on 8 Nov 2026 (read from the run's trace). */
const page = (body: string) => new JSDOM(`<!doctype html><title>Apply</title><body><form>${body}</form></body>`, { url: "https://barclays.wd3.myworkdayjobs.com/en-US/External_Career_Site_Barclays/job/x/apply/applyManually", pretendToBeVisual: true }).window.document;
const item = (r: FillReport, label: RegExp): ReportItem => {
  const it = r.items.find((i) => label.test(i.label));
  if (!it) throw new Error(`no field matching ${label}; have: ${r.items.map((i) => i.label).join(" | ")}`);
  return it;
};
/** Workday's list button: its rows are mounted when it is opened and removed on a pick. */
function listbox(doc: Document, id: string, rows: string[]): void {
  const btn = doc.getElementById(id)!;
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
}
const field = (id: string, label: string) => `<div data-automation-id="formField-${id}"><label id="${id}l">${label}<abbr>*</abbr></label><button type="button" aria-haspopup="listbox" aria-labelledby="${id}l" id="${id}">Select One</button></div>`;
const REG = "Have you ever been subject to investigation by or disciplined/cautioned by a regulatory body?";
const SCREEN = "If your application is successful Barclays undertakes people screening as part of its recruitment process, these include; criminal records, address verification, academic qualifications, employment dates and employer references — are you happy to continue with your application?";
const owner = { ...profile, standing: { ...profile.standing, regulatoryHistory: "no" as const, backgroundCheck: "yes" as const } };

describe("Barclays' regulatory and screening questions", () => {
  it("are answered from the owner's record: no regulatory history, and yes to the screening", async () => {
    const doc = page(field("r", REG) + field("s", SCREEN));
    listbox(doc, "r", ["Select One", "Yes", "No"]);
    listbox(doc, "s", ["Select One", "Yes", "No"]);
    const r = await runAutofill({ doc, profile: owner, answers, company: "Barclays" });
    expect(item(r, /regulatory body/)).toMatchObject({ key: "regulatory_history", status: "filled", value: "No" });
    expect(item(r, /people screening/)).toMatchObject({ key: "background_check", status: "filled", value: "Yes" });
  });

  it("are left to a candidate whose record says nothing of them", async () => {
    const doc = page(field("r", REG) + field("s", SCREEN));
    listbox(doc, "r", ["Select One", "Yes", "No"]);
    listbox(doc, "s", ["Select One", "Yes", "No"]);
    const none = { ...profile, standing: { ...profile.standing, regulatoryHistory: null, backgroundCheck: null } };
    const r = await runAutofill({ doc, profile: none, answers, company: "Barclays" });
    expect(item(r, /regulatory body/).status).toBe("needs_you");
    expect(item(r, /people screening/).status).not.toBe("filled");
  });
});
