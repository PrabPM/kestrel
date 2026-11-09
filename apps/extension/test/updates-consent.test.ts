import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { ProfileSchema } from "@kestrel/shared";
import { runAutofill } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * A required tick box labelled only "Yes", under "Would you like to receive updates about the interview process…?"
 * (Prosper, 9 Nov 2026): the run stopped on it as "Tick this yourself". The candidate's standing answer on updates and
 * marketing says whether it is ticked.
 */
const page = (question: string) => new JSDOM(`<!doctype html><title>Acme</title><body><form>
  <label for="fn">First name</label><input id="fn" name="firstName" required>
  <fieldset><legend>${question}</legend><label><input type="checkbox" id="yes" name="updates" required> Yes</label></fieldset>
</form></body>`, { url: "https://jobs.example.com/acme/apply", pretendToBeVisual: true }).window.document;
const Q = "Would you like to receive updates about the interview process via text message?";

describe("a lone required Yes under a question about updates", () => {
  it("is ticked when the candidate accepts updates", async () => {
    const doc = page(Q);
    const who = ProfileSchema.parse({ ...profile, standing: { ...profile.standing, acceptsMarketing: "yes" } });
    await runAutofill({ doc, profile: who, answers, company: "Acme" });
    expect((doc.getElementById("yes") as HTMLInputElement).checked).toBe(true);
  });

  it("is left to the candidate when they do not", async () => {
    const doc = page(Q);
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect((doc.getElementById("yes") as HTMLInputElement).checked).toBe(false);
    expect(r.items.find((i) => i.label === "Yes")?.status).toBe("needs_you");
  });

  it("is never ticked for an AI-use promise, an opt-out, or an eligibility question that mentions texts (review, 9 Nov 2026)", async () => {
    const who = ProfileSchema.parse({ ...profile, standing: { ...profile.standing, acceptsMarketing: "yes" } });
    for (const q of [
      "Acme does not permit the use of AI tools such as ChatGPT to write your application answers. Applications drafted with generative AI will not receive further updates. Do you confirm you have not used AI?",
      "Please confirm you did not use AI or ChatGPT to complete this application. We may send you messages to verify.",
      "Are you legally authorized to work in the US? We will send you updates by SMS.",
      "Would you like to opt out of text message communications from Acme?",
      "We will send you a text message to schedule. Do you consent to a background check?",
    ]) {
      const doc = page(q);
      await runAutofill({ doc, profile: who, answers, company: "Acme" });
      expect((doc.getElementById("yes") as HTMLInputElement).checked, q).toBe(false);
    }
  });

  it("is never ticked under some other question", async () => {
    const doc = page("Do you agree to a background check and drug test?");
    const who = ProfileSchema.parse({ ...profile, standing: { ...profile.standing, acceptsMarketing: "yes" } });
    await runAutofill({ doc, profile: who, answers, company: "Acme" });
    expect((doc.getElementById("yes") as HTMLInputElement).checked).toBe(false);
  });
});
