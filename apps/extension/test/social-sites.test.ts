import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { socialSite } from "@kestrel/shared";
import { runAutofill } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * Facebook and X boxes a form requires, for a candidate with no such profile in the record: "facebook.com" and "x.com",
 * so the form's link check passes (owner, 9 Nov 2026). Workday refused "N/A" ("Error-Facebook Invalid URL", Q2), and
 * Mirantis requires both. Optional ones stay empty; a URL box gets the scheme it needs.
 */
const page = (boxes: string) => new JSDOM(`<!doctype html><title>Acme</title><body><form>
  <label for="fn">First name</label><input id="fn" name="firstName" required>
  ${boxes}
</form></body>`, { url: "https://jobs.example.com/acme/apply", pretendToBeVisual: true }).window.document;

describe("required Facebook and X boxes", () => {
  it("says facebook.com and x.com where the form requires them", async () => {
    const doc = page(`<label for="fb">Facebook *</label><input id="fb" name="q_fb" required>
      <label for="x">X (fka Twitter) *</label><input id="x" name="q_x" required>`);
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect((doc.getElementById("fb") as HTMLInputElement).value).toBe("facebook.com");
    expect((doc.getElementById("x") as HTMLInputElement).value).toBe("x.com");
    expect(r.items.filter((i) => i.required && i.status !== "filled" && i.status !== "kept")).toEqual([]);
  });

  it("leaves optional ones empty", async () => {
    const doc = page(`<label for="fb">Facebook</label><input id="fb" name="q_fb">
      <label for="x">Twitter</label><input id="x" name="q_x">`);
    await runAutofill({ doc, profile, answers, company: "Acme" });
    expect((doc.getElementById("fb") as HTMLInputElement).value).toBe("");
    expect((doc.getElementById("x") as HTMLInputElement).value).toBe("");
  });

  it("gives a URL box the scheme its own check wants", async () => {
    const doc = page(`<label for="fb">Facebook URL</label><input id="fb" type="url" name="q_fb" required>`);
    await runAutofill({ doc, profile, answers, company: "Acme" });
    expect((doc.getElementById("fb") as HTMLInputElement).value).toBe("https://facebook.com/");
  });

  it("enters the full address once the site has turned the bare one down", async () => {
    const doc = page(`<label for="fb">Facebook</label><input id="fb" name="q_fb" required value="facebook.com">`);
    await runAutofill({ doc, profile, answers, company: "Acme", redo: ["Facebook"] });
    expect((doc.getElementById("fb") as HTMLInputElement).value).toBe("https://facebook.com/");
  });

  it("is only for Facebook and X boxes, never a question about them or another network", () => {
    expect(socialSite("custom", "Facebook Profile URL")).toBe("facebook.com");
    expect(socialSite("twitter", "X (fka Twitter)")).toBe("x.com");
    expect(socialSite("twitter", "Twitter handle")).toBe("x.com");
    expect(socialSite("custom", "Do you have a Facebook account?")).toBeNull();
    expect(socialSite("twitter", "Do you have a Twitter account?")).toBeNull();
    expect(socialSite("custom", "Instagram")).toBeNull();
    expect(socialSite("custom", "How did you hear about us? (Facebook, LinkedIn…)")).toBeNull();
  });
});
