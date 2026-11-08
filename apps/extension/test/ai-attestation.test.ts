import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import { answers, profile } from "./profile";

// Makai Labs (Ashby, UAT 30 Oct 2026): the tick box says only "I acknowledge and understand the above"; the text above it
// forbids AI-written answers. Kestrel ticked it. A promise about AI use is the candidate's.
const page = (statement: string) => new JSDOM(`<!doctype html><body><form>
  <div class="q"><p>${statement}</p><label><input type="checkbox" name="ack" required> I acknowledge and understand the above</label></div>
  <div class="q"><label><input type="checkbox" name="privacy" required> I have read the privacy notice</label></div>
</form></body>`, { url: "https://jobs.ashbyhq.com/makai/x/application", pretendToBeVisual: true }).window.document;

describe("an acknowledgement about AI use", () => {
  it("is left to the candidate when the text it refers to forbids AI", async () => {
    const doc = page("We read every answer carefully. Please do not use ChatGPT or any other AI tools to write your responses.");
    const r = await runAutofill({ doc, profile: { ...profile, standing: { ...profile.standing, acknowledge: "yes" } }, answers, company: "Makai Labs" });
    const ack = r.items.find((i) => /acknowledge and understand/i.test(i.label));
    expect(ack?.status).toBe("needs_you");
    expect((doc.querySelector("input[name=ack]") as HTMLInputElement).checked).toBe(false);
    expect((doc.querySelector("input[name=privacy]") as HTMLInputElement).checked).toBe(true);
  });

  // Santander's kind (8 Nov 2026): a rule for the candidate's own interviews. Ticked only for a candidate who accepts such
  // rules as a standing answer; one covering the application itself never is.
  it("is ticked for an interview-only rule when the candidate accepts those, and only then", async () => {
    const rule = "Candidates are prohibited from recording interviews or using AI tools for notetaking or question-answering during interviews.";
    const yes = { ...profile, standing: { ...profile.standing, acknowledge: "yes" as const, aiPolicy: "yes" as const } };
    let doc = page(rule);
    await runAutofill({ doc, profile: yes, answers, company: "Santander" });
    expect((doc.querySelector("input[name=ack]") as HTMLInputElement).checked).toBe(true);
    doc = page(rule);
    const r = await runAutofill({ doc, profile: { ...profile, standing: { ...profile.standing, acknowledge: "yes" } }, answers, company: "Santander" });
    expect(r.items.find((i) => /acknowledge and understand/i.test(i.label))?.status).toBe("needs_you");
    doc = page("Do not use AI tools to complete your application or during interviews.");
    await runAutofill({ doc, profile: yes, answers, company: "Santander" });
    expect((doc.querySelector("input[name=ack]") as HTMLInputElement).checked).toBe(false);
  });

  it("is ticked as before when the text is about something else", async () => {
    const doc = page("Our hiring process includes two interviews and a short case study.");
    await runAutofill({ doc, profile: { ...profile, standing: { ...profile.standing, acknowledge: "yes" } }, answers, company: "Makai Labs" });
    expect((doc.querySelector("input[name=ack]") as HTMLInputElement).checked).toBe(true);
  });
});
