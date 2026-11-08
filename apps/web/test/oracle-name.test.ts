import { describe, expect, it } from "vitest";
import { oracleCopyright, oracleSiteName } from "@/lib/jobs/sources";

// The page titles of the Oracle sites Autopilot met on 8 Nov 2026, whose queue said "CX 1", "CX 2", "CX 45001", "Jpmc", "Hdjq".
describe("oracleSiteName", () => {
  it("reads the employer from an Oracle careers site's title", () => {
    expect(oracleSiteName("Ford Global Career Site")).toBe("Ford");
    expect(oracleSiteName("ADI")).toBe("ADI");
    expect(oracleSiteName("Emerson Career Site")).toBe("Emerson");
    expect(oracleSiteName("JPMC Candidate Experience page")).toBe("JPMC");
    expect(oracleSiteName("Oracle")).toBe("Oracle");
    expect(oracleSiteName("Careers at Acme &amp; Sons")).toBe("Acme & Sons");
    expect(oracleSiteName("Staples Careers")).toBe("Staples");
    // and the rest of the 212 boards renamed that day
    expect(oracleSiteName("Careers | BXP")).toBe("BXP");
    expect(oracleSiteName("Jobs @ Carmeuse")).toBe("Carmeuse");
    expect(oracleSiteName("Linamar Career Site - New")).toBe("Linamar");
    expect(oracleSiteName("DTCC Candidate Experience Site")).toBe("DTCC");
    expect(oracleSiteName("BCBSM Career Section")).toBe("BCBSM");
    expect(oracleSiteName("WTW External")).toBe("WTW");
    expect(oracleSiteName("Molina Talent Acquisition")).toBe("Molina");
    expect(oracleSiteName("Fife Council Jobs and Careers")).toBe("Fife Council");
    expect(oracleSiteName("UT Health San Antonio Staff Positions")).toBe("UT Health San Antonio");
  });
  it("gives nothing for a title that names nobody", () => {
    for (const t of ["", "Careers", "Candidate Experience", "Candidate Experience site", "Page not found", "CX_1", "Oracle Cloud", "Jobs"]) expect(oracleSiteName(t)).toBe("");
  });

  it("names no one for a site called after its audience, and reads the employer from the footer (Goldman Sachs)", () => {
    expect(oracleSiteName("Candidate Experience Site - Lateral")).toBe("");
    expect(oracleCopyright(`<div><span>&copy; 2024 Goldman Sachs. All rights reserved. </span></div>`)).toBe("Goldman Sachs");
    expect(oracleCopyright(`<p>Copyright © 2025 Acme Holdings, Inc. All rights reserved.</p>`)).toBe("Acme Holdings");
    expect(oracleCopyright(`<p>Copyright © 2024, Oracle and/or its affiliates. All rights reserved.</p>`)).toBe("");
    expect(oracleCopyright(`<p>No footer here</p>`)).toBe("");
  });
});
