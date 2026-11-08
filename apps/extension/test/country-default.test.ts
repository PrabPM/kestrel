import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * Workday sets Country (and the phone's country code) from the browser's locale. Kept, "India" made Workday demand a
 * 6-digit PIN for a U.S. ZIP code (HP, Csiweb, Walmart, 8 Nov 2026). A site's own country that is not the profile's is chosen again.
 */
describe("a country the site chose itself", () => {
  const page = (country: string, code: string) => new JSDOM(`<!doctype html><title>Acme</title><body><form>
      <label for="c">Country</label>
      <select id="c" required><option value=""></option><option>India</option><option>United States of America</option></select>
      <label for="pc">Country Phone Code</label>
      <select id="pc"><option value=""></option><option>India (+91)</option><option>United States of America (+1)</option></select>
    </form></body>`, { url: "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/1/apply/applyManually", pretendToBeVisual: true }).window.document;

  it("replaces India with the profile's United States", async () => {
    const doc = page("India", "India (+91)");
    (doc.getElementById("c") as HTMLSelectElement).value = "India";
    (doc.getElementById("pc") as HTMLSelectElement).value = "India (+91)";
    await runAutofill({ doc, profile, answers, company: "Acme" });
    expect((doc.getElementById("c") as HTMLSelectElement).value).toBe("United States of America");
    expect((doc.getElementById("pc") as HTMLSelectElement).value).toBe("United States of America (+1)");
  });

  it("keeps a country that already is the profile's", async () => {
    const doc = page("", "");
    (doc.getElementById("c") as HTMLSelectElement).value = "United States of America";
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(r.items.find((i) => i.label === "Country")).toMatchObject({ status: "kept" });
  });
});
