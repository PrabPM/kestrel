import { describe, expect, it } from "vitest";
import { companyExcluder } from "../src/employers";

describe("short names employers' own sites go by (8 Nov 2026)", () => {
  it("Ford's Oracle site ('Ford') is Ford Motor Company on the list", () => {
    const out = companyExcluder(["ford motor co", "ford motor company", "ford pro"]);
    expect(out("Ford")).toBe(true);
    expect(out("Ford Motor Company")).toBe(true);
    expect(out("Ford Foundation")).toBe(false);
    expect(out("Bradford")).toBe(false);
  });

  it("HPE's Workday tenant ('HPE') is Hewlett Packard Enterprise on the list", () => {
    const out = companyExcluder(["Hewlett Packard Enterprise"]);
    expect(out("HPE")).toBe(true);
    expect(out("Hpe")).toBe(true);
    expect(out("HP")).toBe(false);
  });

  it("a short name matches nothing when its employer is not on the list", () => {
    expect(companyExcluder(["Medtronic"])("Ford")).toBe(false);
    expect(companyExcluder(["Medtronic"])("HPE")).toBe(false);
  });
});
