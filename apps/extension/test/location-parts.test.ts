import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import { answers, profile } from "./profile";

/** "Where are located?" asked as a list of U.S. states (Cobalt, Greenhouse, 8 Nov 2026): the profile's state is the row. */
describe("a location asked as a list of states", () => {
  it("chooses the candidate's state", async () => {
    const states = ["Alabama", "Alaska", "Arizona", "California", "Colorado", "Georgia", "New York"];
    const doc = new JSDOM(`<!doctype html><title>Acme</title><body><form>
      <label for="loc">Where are located?</label>
      <select id="loc" name="loc" required><option value="">Select…</option>${states.map((s) => `<option>${s}</option>`).join("")}</select>
    </form></body>`, { url: "https://job-boards.greenhouse.io/acme/jobs/1", pretendToBeVisual: true }).window.document;
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    const item = r.items.find((i) => /located/.test(i.label))!;
    expect(item).toMatchObject({ key: "location", status: "filled", value: "California" });
  });
});
