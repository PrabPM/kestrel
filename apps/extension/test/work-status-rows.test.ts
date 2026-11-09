import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { classifyField } from "@kestrel/shared";
import { runAutofill } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * Camunda (9 Nov 2026): "If you are eligible, please select the status that allows you to work and live in that Country",
 * over three rows about "the country where I plan to live/work from". Read as the Country box ("Your saved answer (United
 * States) is not one of this list's options"), it waited for the candidate. A U.S. citizen applying to a U.S. role is the
 * first row; anyone else, or a role elsewhere, still decides it themselves.
 */
const Q = "If you are eligible, please select the status that allows you to work and live in that Country";
const ROWS = [
  "I am a citizen / permanent resident of the country where I plan to live/work from.",
  "I have a work visa in the country where I plan to live/work from.",
  "I require sponsorship / employer support from Camunda in the country where I plan to live/work from.",
];
const page = () => new JSDOM(`<!doctype html><body><form><fieldset><legend>${Q} *</legend>
  ${ROWS.map((o, i) => `<label><input type="radio" name="q" value="${i}" required> ${o}</label>`).join("")}</fieldset></form></body>`,
  { url: "https://job-boards.greenhouse.io/camunda/jobs/1", pretendToBeVisual: true }).window.document;
const citizen = { ...profile, basics: { ...profile.basics, country: "United States" }, eligibility: { ...profile.eligibility, usCitizen: "yes" as const, authorizedToWork: "yes" as const, needsSponsorship: "no" as const } };
const checked = (doc: Document) => Array.from(doc.querySelectorAll<HTMLInputElement>("input[type=radio]")).findIndex((r) => r.checked);

describe("a status that allows you to work", () => {
  it("is the work-authorization question, not the Country box", () => {
    expect(classifyField({ label: Q, kind: "radio" } as never).key).toBe("work_authorization");
    expect(classifyField({ label: "Does your schedule allow you to work weekends?", kind: "radio" } as never).key).not.toBe("work_authorization");
  });

  it("is the citizen row for a U.S. citizen applying to a U.S. role", async () => {
    const doc = page();
    await runAutofill({ doc, profile: citizen, answers, company: "Camunda", jobLocation: "Remote, United States" });
    expect(checked(doc)).toBe(0);
  });

  it("stays the candidate's for a role in another country", async () => {
    const doc = page();
    await runAutofill({ doc, profile: citizen, answers, company: "Camunda", jobLocation: "Berlin, Germany" });
    expect(checked(doc)).toBe(-1);
  });
});

describe("roleAbroad", () => {
  it("is a role whose location names only other countries", async () => {
    const { roleAbroad } = await import("@kestrel/shared");
    expect(roleAbroad(citizen, "Berlin, Germany")).toBe(true);
    expect(roleAbroad(citizen, "Remote - US or Canada")).toBe(false);
    expect(roleAbroad(citizen, "Atlanta, GA")).toBe(false);
    expect(roleAbroad(citizen, "Remote")).toBe(false);
    expect(roleAbroad(citizen, "")).toBe(false);
  });
});
