import { describe, expect, it } from "vitest";
import { ProfileSchema, SENSITIVE_KEYS, classifyField, emptyProfile, matchOption, resolveValue } from "../src";

/** The owner's statements of 8 Nov 2026: "no regulatory history, US citizen only, no non competitive clauses, only know english, hindi". */
const key = (label: string, choice = true) => classifyField({ label, choice }).key;
const owner = ProfileSchema.parse({
  ...emptyProfile(),
  eligibility: { usCitizen: "yes", citizenship: "United States", otherCitizenship: "no" },
  standing: { regulatoryHistory: "no", nonCompete: "no" },
  extras: { languages: ["English", "Hindi"] },
});

describe("regulatory history", () => {
  const asked = [
    "Has the Federal Reserve Bank or any other regulatory agency prohibited you from working at any financial institution?",
    "Have you ever been investigated, disciplined, censured or fined by a regulator or regulatory body?",
    "Has FINRA or the SEC ever suspended or barred you?",
    // Barclays, word for word (8 Nov 2026).
    "Have you ever been subject to investigation by or disciplined/cautioned by a regulatory body?",
  ];
  it("is asked in the ways banks ask it, and answered from the candidate's own answer", () => {
    for (const q of asked) expect(key(q)).toBe("regulatory_history");
    expect(resolveValue("regulatory_history", owner)).toEqual({ kind: "value", value: "no" });
    expect(SENSITIVE_KEYS.has("regulatory_history")).toBe(true);
  });
  it("is never answered for a candidate who has not said, nor where details are asked", () => {
    expect(resolveValue("regulatory_history", emptyProfile()).kind).not.toBe("value");
    expect(key("If yes, please provide details of the regulatory action taken against you by FINRA", false)).not.toBe("regulatory_history");
  });
});

describe("citizenship of another country", () => {
  it("is asked as dual citizenship, or citizenship besides the U.S.", () => {
    for (const q of ["Are you also a citizen of another country?", "Do you hold dual citizenship?", "Are you a citizen of any country other than the United States?"]) {
      expect(key(q)).toBe("other_citizenship");
    }
    expect(resolveValue("other_citizenship", owner)).toEqual({ kind: "value", value: "no" });
  });
  it("answers a second-citizenship country list with its None row (TRM Labs, 8 Nov 2026)", () => {
    const q = "If you hold citizenship in a second country, please select it below. Otherwise, select None.";
    expect(key(q)).toBe("other_citizenship");
    const countries = ["Select...", "Afghanistan", "Canada", "India", "None", "United Kingdom"];
    expect(matchOption("other_citizenship", "no", countries)).toBe(4);
    expect(matchOption("other_citizenship", "no", ["Yes", "No"])).toBe(1);
    expect(matchOption("other_citizenship", "yes", countries)).toBe(-1);
  });
  it("leaves which countries, and U.S. citizenship itself, to their own questions", () => {
    expect(key("Which other countries are you a citizen of?", false)).not.toBe("other_citizenship");
    expect(key("Are you a U.S. citizen?")).toBe("us_citizen");
    expect(resolveValue("other_citizenship", emptyProfile()).kind).not.toBe("value");
  });
});

describe("languages", () => {
  it("are kept in the profile, and default to none", () => {
    expect(owner.extras.languages).toEqual(["English", "Hindi"]);
    expect(emptyProfile().extras.languages).toEqual([]);
  });
});
