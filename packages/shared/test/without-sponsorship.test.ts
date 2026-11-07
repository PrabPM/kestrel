import { describe, expect, it } from "vitest";
import { ProfileSchema, classifyField, resolveFor } from "../src";

const citizen = ProfileSchema.parse({ eligibility: { authorizedToWork: "yes", needsSponsorship: "no" } });
const needsVisa = ProfileSchema.parse({ eligibility: { authorizedToWork: "yes", needsSponsorship: "yes" } });

const answer = (label: string, p = citizen) => {
  const key = classifyField({ label, choice: true }).key;
  const r = resolveFor(key, label, p);
  return r.kind === "value" ? r.value : "";
};

describe("authorized to work without sponsorship", () => {
  it("is Yes for a candidate who needs no sponsorship (Rush Street Interactive, Greenhouse, 30 Oct 2026)", () => {
    expect(answer("Are you legally authorized to work in the U.S. without sponsorship now or in the future?")).toBe("yes");
    expect(answer("Are you able to work in the United States without requiring visa sponsorship?")).toBe("yes");
    expect(answer("Can you work for any employer in the US without the need for sponsorship?")).toBe("yes");
  });

  it("is No for one who will need sponsorship", () => {
    expect(answer("Are you legally authorized to work in the U.S. without sponsorship now or in the future?", needsVisa)).toBe("no");
  });

  it("leaves the plain questions as they were", () => {
    expect(answer("Will you now or in the future require sponsorship for employment visa status?")).toBe("no");
    expect(answer("Do you now, or will you ever, require employment sponsorship to work in the country where this job is located?")).toBe("no");
    expect(answer("Are you legally authorized to work in the country where this job is located?")).toBe("yes");
  });
});
