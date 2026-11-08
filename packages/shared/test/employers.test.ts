import { describe, expect, it } from "vitest";
import { companyExcluder } from "../src/employers";

describe("companyExcluder", () => {
  it("matches the same company however it is written", () => {
    const out = companyExcluder(["Gusto, Inc.", "oracle"]);
    expect(out("gusto")).toBe(true);
    expect(out("Oracle")).toBe(true);
    expect(out("Oracle Health")).toBe(false);
  });

  it("knows the short name JPMorgan Chase's careers site uses (JPMC run, 8 Nov 2026)", () => {
    const out = companyExcluder(["jpmorganchase", "chase"]);
    expect(out("JPMC")).toBe(true);
    expect(out("Jpmc")).toBe(true);
    expect(out("JPMorgan Chase & Co.")).toBe(true);
    expect(out("JPMorgan Chase and Co.")).toBe(true);
    expect(out("Chase")).toBe(true);
    expect(out("Chase Corporation")).toBe(true); // "corporation" is dropped, as before
    expect(out("Emerson")).toBe(false);
  });

  it("never matches on an empty list", () => {
    expect(companyExcluder([])("JPMC")).toBe(false);
  });
});
