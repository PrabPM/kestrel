import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { normalizeQuestion, type SavedAnswer } from "@kestrel/shared";
import { runAutofill, type FillReport, type ReportItem } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * Oracle fills its form from the résumé it parsed. The owner's résumé reads "Prabhjot S. A." and an older number, and
 * Photon was submitted with Last Name "A", that number, and Address Lines 2 and 3 holding the whole address from saved
 * answers (8 Nov 2026). Modeled page; the values are the fictional test candidate's.
 */
const page = (body: string) => new JSDOM(`<!doctype html><body><form>${body}</form></body>`, { url: "https://ehtl.fa.us6.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_2/job/19819/apply/section/1", pretendToBeVisual: true }).window.document;
const box = (id: string, label: string, value: string, required = true) => `<label for="${id}">${label}</label><input id="${id}" type="text" value="${value}"${required ? " required" : ""}>`;
const item = (r: FillReport, label: RegExp): ReportItem => {
  const it = r.items.find((i) => label.test(i.label));
  if (!it) throw new Error(`no field matching ${label}; have: ${r.items.map((i) => i.label).join(" | ")}`);
  return it;
};
const val = (doc: Document, id: string) => (doc.getElementById(id) as HTMLInputElement).value;
const whole = "500 Example Street, San Francisco, California 94107, United States";
const saved = (id: string, question: string): SavedAnswer => ({ id, question, normalized: normalizeQuestion(question), answer: whole, kind: "text", source: "user" });
const memory = [...answers, saved("l2", "Address Line 2"), saved("l3", "Address line 3")];

describe("what Oracle's résumé import put in the form", () => {
  it("is entered again from the profile where it disagrees", async () => {
    const doc = page(box("ln", "Last Name", "R") + box("fn", "First Name", "Maya") + box("ph", "Phone Number", "(650) 555-0199"));
    const r = await runAutofill({ doc, profile, answers, company: "ADI" });
    expect(item(r, /^Last Name/)).toMatchObject({ status: "filled", value: "Raman" });
    expect(item(r, /^First Name/)).toMatchObject({ status: "kept", value: "Maya" });
    expect(val(doc, "ln")).toBe("Raman");
    expect(val(doc, "ph").replace(/\D/g, "")).toBe("4155550134");
  });

  it("is kept where it is the profile's own, split or formatted differently", async () => {
    const split = { ...profile, basics: { ...profile.basics, firstName: "Maya Devi", lastName: "Raman" } };
    const doc = page(box("fn", "First Name", "Maya") + box("ln", "Last Name", "Devi Raman") + box("ph", "Phone Number", "+1 (415) 555-0134"));
    const r = await runAutofill({ doc, profile: split, answers, company: "GCI" });
    expect(item(r, /^First Name/).status).toBe("kept");
    expect(item(r, /^Last Name/).status).toBe("kept");
    expect(item(r, /^Phone/).status).toBe("kept");
  });

  it("never fills a later address line with a saved whole address", async () => {
    const doc = page(box("a1", "Address Line 1", "", true) + box("a2", "Address Line 2", "", false) + box("a3", "Address line 3", "", false) + box("c", "City", "", true));
    const r = await runAutofill({ doc, profile, answers: memory, company: "Photon" });
    expect(val(doc, "a1")).toBe("500 Example Street");
    expect([val(doc, "a2"), val(doc, "a3")]).toEqual(["", ""]);
    expect(item(r, /Address Line 2/).status).not.toBe("filled");
  });
});
