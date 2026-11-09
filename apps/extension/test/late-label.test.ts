import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { applyAnswer, runAutofill } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * SmartRecruiters' application draws each box first and its label and required mark a moment later. Kestrel's second
 * look at the form took every box for a new question, so each was reported twice: once unlabelled ("Twitter / X", not
 * required), once as drawn ("X (fka Twitter)", required). The stand-in model's "N/A" for the required X box landed on
 * the first copy, and the second stayed "2 required questions need you: X (fka Twitter); City" (Mirantis, 8 Nov 2026).
 */
const URL_ = "https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/e8ddfa1e";
const BOXES: Array<[string, string, string]> = [
  ["fn", "firstName", "First name"], ["ln", "lastName", "Last name"], ["em", "email", "Email"],
  ["li", "linkedin", "LinkedIn"], ["tw", "twitter", "X (fka Twitter)"],
];

function page(): Document {
  return new JSDOM(`<!doctype html><title>Acme</title><body><form>
    ${BOXES.map(([id, name]) => `<div class="field"><label for="${id}"></label><input id="${id}" name="${name}" type="${name === "email" ? "email" : "text"}"></div>`).join("")}
  </form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
}
/** The labels and required marks arrive once the boxes are there (here: as soon as the first box is filled). */
function drawLate(doc: Document): () => void {
  let drawn = false;
  return () => {
    if (drawn) return;
    drawn = true;
    for (const [id, , label] of BOXES) {
      doc.querySelector(`label[for='${id}']`)!.textContent = `${label} *`;
      (doc.getElementById(id) as HTMLInputElement).required = true;
    }
  };
}

describe("a box whose label is drawn after it", () => {
  it("is one question, with the label and required mark it ends up with", async () => {
    const doc = page();
    const r = await runAutofill({ doc, profile, answers, company: "Acme", onItem: drawLate(doc) });
    const uids = r.items.map((i) => i.uid);
    expect(new Set(uids).size).toBe(uids.length);
    expect(r.items).toHaveLength(BOXES.length);
    expect(r.items.find((i) => i.key === "first_name")).toMatchObject({ label: "First name", required: true, status: "filled" });
    // Required once drawn, and the record has no X profile. SmartRecruiters' X box takes only a handle and turns down
    // "x.com" ("Please enter a valid X (fka Twitter) identifier.", Sportradar, 9 Nov 2026): the candidate's to fill.
    expect(r.items.find((i) => i.key === "twitter")).toMatchObject({ label: "X (fka Twitter)", required: true, status: "needs_you" });
  });

  it("takes the agent's answer on the one item there is, so no blocker is left behind", async () => {
    const doc = page();
    const r = await runAutofill({ doc, profile, answers, company: "Acme", onItem: drawLate(doc) });
    const x = r.items.find((i) => i.label === "X (fka Twitter)")!;
    // What agentPass does with the stand-in model's answer: find the item by its uid, write, mark it.
    const item = r.items.find((i) => i.uid === x.uid)!;
    const w = await applyAnswer(doc, x.uid, "N/A", undefined, item.key);
    expect(w.ok).toBe(true);
    Object.assign(item, { status: "filled" });
    expect(r.items.filter((i) => i.required && i.status !== "filled" && i.status !== "kept")).toEqual([]);
  });
});
