import { describe, expect, it } from "vitest";
import { classifyField, emptyProfile, matchOption, resolveValue } from "../src";

/** Hitachi's My Information asks it as "a prior employee": left for the owner as an unknown question (8 Nov 2026). */
describe("a former-employee question that says 'prior'", () => {
  const key = (label: string) => classifyField({ label, choice: true }).key;

  it("is the previous-employee question, answered from the standing answer", () => {
    expect(key("Are you a prior employee of a Hitachi Group company?")).toBe("previous_employee");
    expect(key("Are you a prior employee or contractor of Acme?")).toBe("previous_employee");
    const p = { ...emptyProfile(), standing: { ...emptyProfile().standing, previouslyEmployed: "no" as const } };
    const r = resolveValue("previous_employee", p);
    expect(r).toMatchObject({ kind: "value", value: "no" });
    expect(matchOption("previous_employee", "no", ["Yes", "No"])).toBe(1);
  });

  it("is not a question about someone else's employees", () => {
    expect(key("Were you referred by a prior employee of one of our clients?")).not.toBe("previous_employee");
    expect(key("Prior employer")).not.toBe("previous_employee");
  });
});
