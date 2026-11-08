import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * Sysco puts its veteran self-identification under the full VEVRAA notice (8 Nov 2026). The long legal text read as an
 * acknowledgement and the list was left; its options say what it is.
 */
describe("a self-identification list under a legal notice", () => {
  it("is read as the veteran question, not an acknowledgement", async () => {
    const label = "Sysco is a federal contractor subject to the Vietnam Era Veterans' Readjustment Assistance Act of 1974, as amended by the Jobs for Veterans Act of 2002, 38 U.S.C. 4212 (VEVRAA), which requires government contractors to take affirmative action to employ and advance in employment protected veterans. Please indicate below if you agree to the above.";
    const doc = new JSDOM(`<!doctype html><title>Sysco</title><body><form>
      <label for="v">${label}</label>
      <select id="v" required><option value="">Select One</option><option>I IDENTIFY AS ONE OR MORE OF THE CLASSIFICATIONS OF PROTECTED VETERAN LISTED ABOVE</option><option>I AM NOT A PROTECTED VETERAN</option><option>I CHOOSE NOT TO SELF IDENTIFY</option></select>
    </form></body>`, { url: "https://sysco.wd5.myworkdayjobs.com/en-US/syscocareers/job/1/apply/applyManually", pretendToBeVisual: true }).window.document;
    const r = await runAutofill({ doc, profile, answers, company: "Sysco" });
    const item = r.items.find((i) => i.label.startsWith("Sysco is a federal contractor"));
    expect(item?.key).toBe("veteran");
  });
});

/**
 * The same notice on Workday's own control: a button whose rows appear only once it is opened, so the label alone said
 * "acknowledgement" and the run left it, "Your saved answer does not match these options" (Sysco, 8 Nov 2026).
 */
describe("a self-identification list whose rows show only once opened", () => {
  it("is answered by what its rows ask once they are seen", async () => {
    const label = "Sysco is a federal contractor subject to the Vietnam Era Veterans' Readjustment Assistance Act of 1974, as amended by the Jobs for Veterans Act of 2002, 38 U.S.C. 4212 (VEVRAA), which requires government contractors to take affirmative action to employ and advance in employment protected veterans. Please indicate below if you agree to the above.";
    const doc = new JSDOM(`<!doctype html><title>Sysco</title><body><form>
      <div data-automation-id="formField-vevraa"><label id="vl">${label}</label>
      <button type="button" aria-haspopup="listbox" aria-labelledby="vl" id="v">Select One</button></div>
    </form></body>`, { url: "https://sysco.wd5.myworkdayjobs.com/en-US/syscocareers/job/1/apply/applyManually", pretendToBeVisual: true }).window.document;
    const btn = doc.getElementById("v")!;
    const rows = ["Select One", "I IDENTIFY AS ONE OR MORE OF THE CLASSIFICATIONS OF PROTECTED VETERAN LISTED ABOVE", "I AM NOT A PROTECTED VETERAN", "I CHOOSE NOT TO SELF IDENTIFY"];
    // Workday mounts the list on open and removes it on a pick or on Escape.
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
    const declined = { ...profile, standing: { ...profile.standing, acknowledge: "yes" as const }, demographics: { ...profile.demographics, veteran: "decline" as const } };
    const r = await runAutofill({ doc, profile: declined, answers, company: "Sysco" });
    const item = r.items.find((i) => i.label.startsWith("Sysco is a federal contractor"));
    expect(item).toMatchObject({ kind: "listbox_button", key: "veteran", status: "filled", value: "I CHOOSE NOT TO SELF IDENTIFY" });
  });
});
