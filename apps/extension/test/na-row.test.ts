import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { normalizeQuestion, type SavedAnswer } from "@kestrel/shared";
import { runAutofill, type FillReport, type ReportItem } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * The Federal Reserve's "If you were a previous employee or contractor of the Federal Reserve System…, do you recall your work
 * email address…?" offers Yes / No / N/A (Workday, 8 Nov 2026). Its saved answer N/A was picked, read back as the list's empty
 * placeholder, and the run stopped on "Could not select "N/A"".
 */
const page = (body: string) =>
  new JSDOM(`<!doctype html><title>Apply</title><body><form>${body}</form></body>`, { url: "https://rb.wd5.myworkdayjobs.com/en-US/FRS/job/x/apply/applyManually", pretendToBeVisual: true }).window.document;
const item = (r: FillReport, label: RegExp): ReportItem => {
  const it = r.items.find((i) => label.test(i.label));
  if (!it) throw new Error(`no field matching ${label}; have: ${r.items.map((i) => i.label).join(" | ")}`);
  return it;
};
const LABEL = "If you were a previous employee or contractor of the Federal Reserve System and/or Consumer Financial Protection Bureau (CFPB), do you recall your work email address, worker ID, primary work location and manager's name?";
const saved: SavedAnswer = { id: "fed", question: LABEL, normalized: normalizeQuestion(LABEL, "RB"), answer: "N/A", kind: "choice", source: "ai_accepted", company: "RB" };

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

describe("a list's N/A row", () => {
  it("is chosen and kept as the answer on Workday's list button", async () => {
    const doc = page(`<div data-automation-id="formField-q"><label id="ql">${LABEL}</label><button type="button" aria-haspopup="listbox" aria-labelledby="ql" id="q">Select One</button></div>`);
    listbox(doc, "q", ["Select One", "Yes", "No", "N/A"]);
    const r = await runAutofill({ doc, profile, answers: [...answers, saved], company: "Rb", companyAliases: ["RB"] });
    expect(item(r, /Federal Reserve/)).toMatchObject({ status: "filled", value: "N/A", source: "memory" });
    expect(doc.getElementById("q")!.textContent).toBe("N/A");
  });

  it("is chosen in a plain dropdown, whose own empty row is still no answer", async () => {
    const doc = page(`<label for="s">${LABEL}</label><select id="s" required><option value="">Select One</option><option value="y">Yes</option><option value="n">No</option><option value="na">N/A</option></select>`);
    const r = await runAutofill({ doc, profile, answers: [...answers, saved], company: "RB" });
    expect(item(r, /Federal Reserve/)).toMatchObject({ status: "filled", value: "N/A" });
    expect((doc.getElementById("s") as HTMLSelectElement).value).toBe("na");
  });

  it("is not taken for an answer when it is only the list's empty first row", async () => {
    const doc = page(`<label for="s">Preferred pronouns</label><select id="s"><option value="x">N/A</option><option value="1">She/her</option></select>`);
    const r = await runAutofill({ doc, profile, answers, company: "RB", write: false });
    expect(item(r, /pronouns/).status).not.toBe("kept");
  });
});
