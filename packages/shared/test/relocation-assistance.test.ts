import { describe, expect, it } from "vitest";
import { ProfileSchema, classifyField, matchOption, resolveValue } from "../src";

const p = ProfileSchema.parse({ extras: { willingToRelocate: "yes", needsRelocationAssistance: "no" } });
const pick = (label: string, options = ["Yes", "No"]) => {
  const key = classifyField({ label, choice: true }).key;
  const r = resolveValue(key, p);
  return { key, answer: r.kind === "value" ? options[matchOption(key, r.value, options)] : undefined };
};

describe("relocation assistance is its own question", () => {
  it("answers No to needing assistance, for a candidate willing to move", () => {
    for (const q of [
      "Will you require relocation assistance?",
      "Do you need a relocation package?",
      "Would you need assistance with relocation to Austin?",
      "Are you expecting relocation expenses to be covered?",
    ]) expect(pick(q)).toEqual({ key: "relocation_assistance", answer: "No" });
  });
  it("keeps Yes for being willing to relocate", () => {
    expect(pick("Are you willing to relocate to New York?")).toEqual({ key: "relocate", answer: "Yes" });
  });
});
