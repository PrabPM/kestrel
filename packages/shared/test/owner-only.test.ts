import { describe, expect, it } from "vitest";
import { classifyField, normText, ownerOnly, parseAnyDate, perPeriod } from "../src";

// Questions only the owner answers (owner, 9 Nov 2026), and those the record does not settle: labels from real forms.
describe("ownerOnly", () => {
  it.each([
    "Indicate your proficiency of the English language:",
    "Level of Proficiency 1",
    "How fluent are you in Hindi?",
    "Are you a Health Care Professional (HCP)?",
    "Are you licensed as a health care professional for purposes of Open Payments?",
    "Have you been suspended or debarred from doing business with any federal agency?",
    "Have you ever been found liable for a violation of the civil False Claims Act?",
    "Cover letter",
    "Please paste your cover letter here",
    "I certify that I did not use ChatGPT or any other AI tool to write my answers",
    "Enter the security code we emailed you",
    "Create a password",
    // However else a form asks how well (review, 9 Nov 2026).
    "Rate your English language skills",
    "What is your level of English?",
    "English level",
    "Spoken English",
    "How would you rate your Hindi?",
    "Language skills - English",
  ])("never answers %s", (label) => {
    expect(ownerOnly(label)).toMatchObject({ always: true });
  });

  it.each([
    "If you worked in the last 6 months for an organization who is a customer of CSI, you may need to obtain a waiver",
    "Are you able to perform the essential functions of the job with or without reasonable accommodation?",
    "Have you ever been issued an offer by Caris Life Sciences?",
    "Have you ever been refused a bond by a previous employer?",
    "What is your most recent salary? (Base, Commission, and/or other wages)",
    "Why are you leaving WebMD?",
    "Please list the companies where you have worked and your Reason for Leaving each one.",
    "Which church do you attend?",
    "Do you have the right to permanent residency in any other countries?",
    "Have you heard of Acme before?",
    "What is the most interesting paper or blog post you read this month?",
    "Make my profile visible to recruiters",
    "Do you live within 50 miles of our Atlanta office?",
  ])("leaves %s unless the candidate's own saved answer settles it", (label) => {
    expect(ownerOnly(label)).toMatchObject({ always: false });
  });

  it.each([
    "Language 1",
    "Do you speak any other languages besides English?",
    "What is your desired salary?",
    "What are your salary expectations?",
    "How did you hear about this position?",
    "How many years of relevant experience do you have?",
    "Why do you want to work at Acme?",
    "I have read and agree to the privacy notice",
    "What is your proficiency with SQL?",
    "What languages do you speak?",
    "Which languages do you speak fluently?",
    "Rate your programming language skills",
  ])("leaves %s to the record and the agent", (label) => {
    expect(ownerOnly(label)).toBeNull();
  });

  it("reads a language's name over rows that are levels as a proficiency question, and a skill's rows as a self-rating", () => {
    expect(ownerOnly("English", { options: ["Basic", "Intermediate", "Advanced", "Native"] })).toMatchObject({ always: true });
    expect(ownerOnly("Hindi", { options: ["A1", "A2", "B1", "B2", "C1", "C2"] })).toMatchObject({ always: true });
    expect(ownerOnly("Language 1", { options: ["English", "Hindi", "Spanish"] })).toBeNull();
    expect(ownerOnly("SQL", { options: ["Beginner", "Intermediate", "Advanced"] })).toBeNull();
  });

  it("names the candidate's languages when it leaves a proficiency question", () => {
    expect(ownerOnly("Indicate your proficiency of the English language:", { languages: ["English", "Hindi"] })?.reason).toContain("English, Hindi");
  });
});

describe("taxonomy", () => {
  it("reads a question about reading as a question, not a link (Netic, 9 Nov 2026)", () => {
    expect(classifyField({ label: "What is the most interesting paper or blog post you read this month?" }).key).toBe("custom");
    expect(classifyField({ label: "Personal website or blog" }).key).toBe("portfolio");
  });
});

describe("values helpers", () => {
  it("reads dates however they are written", () => {
    expect(parseAnyDate("2026-12-01")).toEqual({ year: "2026", month: "12", day: "01" });
    expect(parseAnyDate("12/01/2026")).toEqual({ year: "2026", month: "12", day: "01" });
    expect(parseAnyDate("Dec 1, 2026")).toEqual({ year: "2026", month: "12", day: "01" });
    expect(parseAnyDate("1st December 2026")).toEqual({ year: "2026", month: "12", day: "01" });
    expect(parseAnyDate("December 2026")).toEqual({ year: "2026", month: "12" });
    expect(parseAnyDate("12/2026")).toEqual({ year: "2026", month: "12" });
    expect(parseAnyDate("next month")).toBeNull();
    expect(parseAnyDate("13/40/2026")).toBeNull();
  });
  it("compares rows as lists do, and works pay out per period as the filler does", () => {
    expect(normText("I’m authorized")).toBe(normText("I'm Authorized."));
    expect(perPeriod(150000, "month")).toBe(12500);
    expect(perPeriod(150000, "hour")).toBe(72);
  });
});
