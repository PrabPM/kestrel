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

// 9 Nov 2026 round: Tsys's degree list read as a graduation date; Availity's open-ended start row not understood.
describe("Tsys and Availity (9 Nov 2026)", () => {
  // The owner's record: an M.S. and an MBA, a B.Tech; earliest start 1 December 2026, two weeks' notice.
  const rec = ProfileSchema.parse({
    ...emptyProfile(),
    education: [
      { school: "Georgia Institute of Technology", degree: "Master of Science", field: "Computer Science", startDate: "2025-01", endDate: "2026-05" },
      { school: "FMS, University of Delhi", degree: "Master of Business Administration", field: "Marketing", startDate: "2020-09", endDate: "2022-04" },
      { school: "Delhi Technological University", degree: "Bachelor of Technology", field: "Information Technology", startDate: "2015-08", endDate: "2019-05" },
    ],
    extras: { earliestStart: "2026-12-01", noticePeriod: "2 weeks" },
  });
  it("reads Tsys's highest-degree list as the degree, and picks Masters", async () => {
    const { classifyField, matchOption, resolveValue } = await import("../src");
    const label = "As a condition of employment, Global Payments will verify your highest level of education completed, not attended. Please indicate your highest degree obtained. Future graduation dates do not apply.";
    const rows = ["GED", "High School", "Associates", "Bachelors", "Masters", "Doctorate"];
    expect(classifyField({ label, choice: true, options: rows }).key).toBe("degree");
    expect(classifyField({ label: "Expected graduation date", choice: false }).key).toBe("graduation_date");
    // Graduation dates that mention the highest degree are still graduation dates (review, 9 Nov 2026).
    for (const l of ["Graduation Date (Highest Degree)", "Graduation year of highest degree obtained", "Year of graduation for your highest degree", "Highest Degree Graduation Date"]) expect(classifyField({ label: l, choice: false }).key, l).toBe("graduation_date");
    const r = resolveValue("degree", rec);
    expect(r.kind).toBe("value");
    expect(rows[matchOption("degree", (r as { value: string }).value, rows)]).toBe("Masters");
  });

  it("picks Availity's open-ended row when the earliest start is beyond it, and the bounded row when it is not", async () => {
    const { resolveChoice } = await import("../src");
    const rows = ["Immediately", "2 weeks", "After 2 weeks"];
    const q = "When are you available to start work?";
    const at = (d: string) => rows[resolveChoice("start_date", q, rows, rec, { now: new Date(d) })];
        expect(at("2026-11-09")).toBe("After 2 weeks");
    expect(at("2026-11-25")).toBe("2 weeks");
    const pick = (opts: string[], d: string) => opts[resolveChoice("start_date", q, opts, rec, { now: new Date(d) })] ?? "none";
    expect(pick(["Immediately", "Within 30 days", "More than 30 days"], "2026-11-09")).toBe("Within 30 days");
    expect(pick(["Immediately", "Within 30 days", "More than 30 days"], "2026-10-01")).toBe("More than 30 days");
    expect(pick(["Immediately", "2 weeks", "4+ weeks"], "2026-10-01")).toBe("4+ weeks");
    // Several open rows: the latest bound the start passes (review, 9 Nov 2026).
    expect(pick(["1 week", "2+ weeks", "3+ weeks"], "2026-11-09")).toBe("3+ weeks");
    expect(pick(["Immediately", "Within 2 weeks", "After 2 weeks", "After 1 month", "After 2 months"], "2026-09-01")).toBe("After 2 months");
  });
});
