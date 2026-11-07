import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import type { Bridge } from "../src/engine/drivers";
import { answers, profile } from "./profile";

/**
 * BambooHR's State select only mounts its menu on a page Chrome is drawing, so in Autopilot's background tab it
 * never opens. Kestrel then chooses the row through the component itself (the page helper reads its rows and calls
 * its onChange): here a stand-in bridge plays the page helper.
 */
describe("a select whose menu will not open", () => {
  const page = () => new JSDOM(`<!doctype html><body><form>
    <label for="fn">First name</label><input id="fn" name="firstName">
    <div><label id="st-l">State</label><div><button type="button" id="st" aria-haspopup="true" aria-label="State –Select–" aria-labelledby="st-l" data-menu-id="menu-st">–Select–</button></div></div>
  </form></body>`, { url: "https://acme.bamboohr.com/careers/1", pretendToBeVisual: true }).window.document;

  const bridge = (doc: Document, picked: string[]): Bridge => ({
    reactSet: async () => false, reactKey: async () => false, reactFiles: async () => false,
    reactItems: async () => ["Alabama", "California", "Georgia", "New York"],
    reactPick: async (_uid, text) => { picked.push(text); const b = doc.getElementById("st")!; b.textContent = text; b.setAttribute("aria-label", `State ${text}`); return true; },
  });

  it("chooses the profile's state through the component", async () => {
    const doc = page();
    const picked: string[] = [];
    const p = { ...profile, basics: { ...profile.basics, region: "Georgia" } };
    const r = await runAutofill({ doc, profile: p, answers, company: "Acme", bridge: bridge(doc, picked) });
    expect(picked).toEqual(["Georgia"]);
    expect(r.items.find((i) => i.label === "State")).toMatchObject({ status: "filled" });
  });

  it("still says the list did not open when there is no page helper", async () => {
    const doc = page();
    const p = { ...profile, basics: { ...profile.basics, region: "Georgia" } };
    const r = await runAutofill({ doc, profile: p, answers, company: "Acme" });
    expect(r.items.find((i) => i.label === "State")).toMatchObject({ status: "failed" });
  });
});
