import { expect, it } from "vitest";
import { matchOption } from "../src/values";
const o = ["Select One","HS","GED","A.A.","B.A.","B.S.","M.A.","M.S.","MBA","JD","PhD"];
/** A list with both arts and science rows at a level ("B.A.", "B.S."): the degree's own flavour. */
it("picks the science or arts row of the degree's level", () => {
  expect(o[matchOption("edu_degree","Bachelor of Technology",o)]).toBe("B.S.");
  expect(o[matchOption("edu_degree","Bachelor of Arts",o)]).toBe("B.A.");
  expect(o[matchOption("edu_degree","Master of Science",o)]).toBe("M.S.");
  expect(o[matchOption("edu_degree","Master of Arts",o)]).toBe("M.A.");
  expect(o[matchOption("edu_degree","Master of Business Administration",o)]).toBe("MBA");
  const plain = ["Bachelor's Degree", "Master's Degree"];
  expect(plain[matchOption("edu_degree", "Bachelor of Technology", plain)]).toBe("Bachelor's Degree");
  expect(o[matchOption("edu_degree","B.E.",o)]).toBe("B.S.");
});

/** NCR Voyix's gender list offers "Not disclosed" as its decline row. */
it("reads \"Not disclosed\" as declining", () => {
  const g = ["Select One", "Female", "Male", "Not disclosed"];
  expect(g[matchOption("gender", "decline", g)]).toBe("Not disclosed");
  expect(matchOption("hispanic", "decline", ["Select One", "Yes", "No"])).toBe(-1);
});
