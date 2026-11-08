import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * Gender declined, but Thrivent's required list offers only Male / Female (8 Nov 2026). The owner's answer for exactly
 * that case is used; an optional list, or one that offers a way to decline, is left as the profile says.
 */
describe("a required self-identification list with no way to decline", () => {
  const declined = { ...profile, demographics: { ...profile.demographics, gender: "decline" as const, genderIfRequired: "male" as const, hispanic: "decline" as const, hispanicIfRequired: "no" as const } };
  const page = (required: boolean, options: string[]) => new JSDOM(`<!doctype html><title>Thrivent</title><body><form>
      <label for="g">What is your gender?</label>
      <select id="g" ${required ? "required" : ""}><option value="">Select One</option>${options.map((o) => `<option>${o}</option>`).join("")}</select>
    </form></body>`, { url: "https://thrivent.wd5.myworkdayjobs.com/en-US/thrivent/job/1/apply/applyManually", pretendToBeVisual: true }).window.document;
  const pick = (doc: Document) => (doc.getElementById("g") as HTMLSelectElement).value;

  it("uses the owner's answer for that case when the list is required", async () => {
    const doc = page(true, ["Male", "Female"]);
    await runAutofill({ doc, profile: declined, answers, company: "Thrivent" });
    expect(pick(doc)).toBe("Male");
  });
  it("still declines where the list lets it", async () => {
    const doc = page(true, ["Male", "Female", "I prefer not to say"]);
    await runAutofill({ doc, profile: declined, answers, company: "Thrivent" });
    expect(pick(doc)).toBe("I prefer not to say");
  });
  it("leaves an optional list alone", async () => {
    const doc = page(false, ["Male", "Female"]);
    await runAutofill({ doc, profile: declined, answers, company: "Thrivent" });
    expect(pick(doc)).toBe("");
  });
  it("leaves it to the candidate when no answer for that case is set", async () => {
    const doc = page(true, ["Male", "Female"]);
    await runAutofill({ doc, profile: { ...declined, demographics: { ...declined.demographics, genderIfRequired: null } }, answers, company: "Thrivent" });
    expect(pick(doc)).toBe("");
  });
});
