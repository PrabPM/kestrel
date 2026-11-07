import { describe, expect, it } from "vitest";
import { ProfileSchema, classifyField, matchOption, resolveValue } from "../src";

const p = ProfileSchema.parse({ standing: { governmentEmployee: "no", conflictOfInterest: "no", previouslyEmployed: "no" } });
const ask = (label: string, options = ["Yes", "No"]) => {
  const key = classifyField({ label, choice: true }).key;
  const r = resolveValue(key, p);
  return { key, answer: r.kind === "value" ? options[matchOption(key, r.value, options)] : undefined };
};

describe("government employment and conflict of interest (HP, StepStone, 30 Oct 2026)", () => {
  it("answers No to government service, from the profile", () => {
    for (const q of [
      "1. Within the past 5 years, have you been employed by the federal government?",
      "Have you ever worked for the U.S. government or any federal agency?",
      "Do you currently, or have you in the last 10 years, worked for the US government (e.g., Congressional staffer, member of military, state, or federal agencies)?",
      "Are you a current or former government official?",
    ]) expect(ask(q)).toEqual({ key: "government_employee", answer: "No" });
  });
  it("answers No to conflict-of-interest yes/nos however worded", () => {
    expect(ask("Conflict of Interest Question 1: HP Policy prohibits employees from having a conflict of interest with HP's business. Do you have any such conflict?")).toEqual({ key: "conflict_of_interest", answer: "No" });
    expect(ask("Do you have a conflict of interest?")).toEqual({ key: "conflict_of_interest", answer: "No" });
  });
  it("leaves questions asking for details to the candidate", () => {
    expect(ask("If yes, please describe the conflict of interest").key).not.toBe("conflict_of_interest");
    expect(ask("If so, which agency did you work for in the government?").key).not.toBe("government_employee");
  });
  it("keeps 'worked for this company before' as it was", () => {
    expect(ask("Have you previously worked for Acme?").key).toBe("previous_employee");
  });
});

describe("a non-compete question labelled first (HP, 30 Oct 2026)", () => {
  it("is answered from the profile", () => {
    const q = ProfileSchema.parse({ standing: { nonCompete: "no" } });
    const label = "Non-compete Question: Have you signed or accepted any agreement with a current or former employer that restricts your work?";
    const key = classifyField({ label, choice: true }).key;
    expect(key).toBe("non_compete");
    const r = resolveValue(key, q);
    expect(r.kind === "value" ? matchOption(key, r.value, ["Yes", "No"]) : -1).toBe(1);
  });
});

describe("non-compete, as Repligen words it", () => {
  it("'Do you currently have a non compete agreement?' is the standing non-compete answer (30 Oct 2026)", () => {
    expect(classifyField({ label: "Do you currently have a non compete agreement?", choice: true }).key).toBe("non_compete");
  });
});

describe("non-competition, and agreements that include confidentiality", () => {
  it("'non-competition' is the non-compete question; one that also asks about confidentiality stays the candidate's (Acxiom, 30 Oct 2026)", () => {
    expect(classifyField({ label: "Are you subject to a non-competition agreement with a current or former employer?", choice: true }).key).toBe("non_compete");
    expect(classifyField({ label: "Are you subject to an agreement with your current or former employer that includes confidentiality, non-competition or other provisions?", choice: true }).key).not.toBe("non_compete");
  });
});
