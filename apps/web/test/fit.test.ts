import { describe, expect, it } from "vitest";
import { ProfileSchema, emptyProfile } from "@kestrel/shared";
import { countryOf, homeCountry } from "@/lib/jobs/place";
import { ceilingFor, scoreJob } from "@/lib/jobs/match";
import { withRating } from "@/lib/jobs/rate";
import { onePerPosting } from "@/lib/queries";

describe("the country a posting is in", () => {
  it.each([
    ["ATLANTA, GA, USA", "United States"],
    ["Palo Alto, California, United States of America", "United States"],
    ["Arlington, Virginia, United States", "United States"],
    ["Remote - US", "United States"],
    ["San Francisco, CA", "United States"],
    ["Athens, GA", "United States"],
    ["Dublin, CA", "United States"],
    ["Vancouver, Washington, United States of America", "United States"],
    ["Atlanta, GA, US", "United States"],
    ["Ensenada, Mexico - Transpeninsular", "Mexico"],
    ["Köln", "Germany"],
    ["Berlin, Germany", "Germany"],
    ["Berlin, Berlin, DE", "Germany"],
    ["Paris, France", "France"],
    ["Warsaw", "Poland"],
    ["Heerenveen, Nederland", "Netherlands"],
    ["Bengaluru, KA, IN", "India"],
    ["London", "United Kingdom"],
    ["São Paulo", "Brazil"],
    ["Bogotá", "Colombia"],
    ["Panama", "Panama"],
    ["Mauritius - RAPP", "Mauritius"],
    ["Algiers, Algeria", "Algeria"],
    ["Managua, Nicaragua", "Nicaragua"],
    ["LATAM (Remote)", "Latin America"],
    ["Ontario", "Canada"],
    ["Ontario, CA", "United States"],
    ["Perth", "Australia"],
    ["Perth Amboy, NJ", "United States"],
    ["Belo Horizonte, MG", "Brazil"],
  ])("%s → %s", (location, country) => expect(countryOf(location)).toBe(country));

  it("says nothing when the line does not say", () => {
    for (const l of ["Remote", "", "2 Locations", "CUMBERLAND PKWY OFFICE - 1147", "Hybrid"]) expect(countryOf(l)).toBeNull();
  });

  it("reads a German-language posting's gender note when the location is only 'Remote'", () => {
    expect(countryOf("Remote", "Senior Product Manager - ARR & Subscriptions (m/f/d)")).toBe("Germany");
    expect(countryOf("Remote, United States", "Product Manager (m/w/d)")).toBe("United States");
  });

  it("spells the candidate's own country the same way", () => {
    expect(homeCountry("United States")).toBe("United States");
    expect(homeCountry("USA")).toBe("United States");
    expect(homeCountry("Germany")).toBe("Germany");
    expect(homeCountry("")).toBeNull();
  });
});

const profile = ProfileSchema.parse({
  ...emptyProfile(),
  basics: { ...emptyProfile().basics, firstName: "Maya", lastName: "Raman", city: "Atlanta", country: "United States" },
  experience: [{ title: "Senior Product Manager", company: "Northwind", location: "", startDate: "2018-01", endDate: "", current: true, bullets: ["Owned payments pricing and checkout"] }],
  skills: ["Payments", "SQL", "A/B testing"],
  preferences: { ...emptyProfile().preferences, titles: ["Product Manager", "Senior Product Manager"], locations: ["Atlanta", "Remote"], workMode: "any" },
});
const job = (location: string, title = "Senior Product Manager, Payments", description = "Payments experience.", remote = false) =>
  ({ title, family: "product", level: 3, location, remote, description });

describe("fit scoring", () => {
  it("flags a role in another country and keeps it out of the good bands", () => {
    const home = scoreJob(job("Atlanta, GA"), profile, ["product"]);
    const abroad = scoreJob(job("Köln"), profile, ["product"]);
    expect(abroad.flags[0]).toBe("Based in Germany, outside United States");
    expect(abroad.score).toBeLessThanOrEqual(40);
    expect(home.score).toBeGreaterThan(abroad.score);
    expect(home.flags.join(" ")).not.toMatch(/outside/);
  });

  it("does the same for a remote role in another country, but not for one that names no country", () => {
    expect(scoreJob(job("Remote", "Senior Product Manager (m/f/d)", "Payments.", true), profile, ["product"]).flags[0]).toMatch(/^Based in Germany/);
    expect(scoreJob(job("Remote", "Senior Product Manager", "Payments.", true), profile, ["product"]).flags).toEqual([]);
  });

  it("leaves a foreign city alone when the candidate asked for it", () => {
    const p = ProfileSchema.parse({ ...profile, preferences: { ...profile.preferences, locations: ["Berlin", "Remote"] } });
    expect(scoreJob(job("Berlin, Germany"), p, ["product"]).flags).toEqual([]);
  });

  it("does not compare countries for a candidate who has not given one", () => {
    const p = ProfileSchema.parse({ ...profile, basics: { ...profile.basics, country: "" } });
    expect(scoreJob(job("Köln"), p, ["product"]).flags).toEqual([]);
  });

  it("treats '1 of 1' as thinner evidence than '7 of 8'", () => {
    const thin = scoreJob(job("Atlanta, GA", "Senior Product Manager", "Payments."), profile, ["product"]);
    const rich = scoreJob(job("Atlanta, GA", "Senior Product Manager", "Payments, SQL and A/B testing."), profile, ["product"]);
    expect([thin.matched.length, thin.missing.length]).toEqual([1, 0]);
    expect(rich.missing).toEqual([]);
    expect(rich.matched.length).toBeGreaterThan(thin.matched.length);
    expect(rich.score).toBeGreaterThan(thin.score);
  });

  it("words the clearance warning by what the candidate already has", () => {
    const d = "Payments. Must be a U.S. citizen. Active security clearance preferred.";
    const flag = (p: typeof profile) => scoreJob(job("Atlanta, GA", "Senior Product Manager", d), p, ["product"]).flags.join(" | ");
    const elig = (e: Partial<typeof profile.eligibility>) => ProfileSchema.parse({ ...profile, eligibility: { ...profile.eligibility, ...e } });
    expect(flag(elig({ usCitizen: "no" }))).toMatch(/Requires citizenship or a security clearance/);
    expect(flag(elig({ usCitizen: "yes", holdsClearance: "no" }))).toMatch(/May require a security clearance/);
    expect(flag(elig({ usCitizen: "yes", holdsClearance: "no" }))).not.toMatch(/citizenship/);
    expect(flag(elig({ usCitizen: "yes", holdsClearance: "yes" }))).not.toMatch(/clearance|citizenship/);
  });

  it("keeps a blocker's ceiling when a model rates the posting highly", () => {
    const abroad = scoreJob(job("Köln"), profile, ["product"]);
    expect(ceilingFor(abroad.flags)).toBe(40);
    expect(withRating(abroad, { score: 95, reason: "great fit" }).score).toBeLessThanOrEqual(40);
  });
});

describe("one card per posting", () => {
  const s = (id: string, company: string, title: string, location: string, state: "" | "queued" = "") => ({ id, job: { company, title, location }, state });
  it("drops repeats of the same employer, title and place, and keeps what the candidate did with any copy", () => {
    const out = onePerPosting([
      s("a", "Heartbeat AI GmbH", "Senior Product Manager - ARR & Subscriptions (m/f/d)", "Remote"),
      s("b", "Heartbeat AI GmbH", "Senior Product Manager - ARR & Subscriptions (m/f/d)", "Remote", "queued"),
      s("c", "Heartbeat AI GmbH", "Senior Product Manager - ARR & Subscriptions (m/f/d)", "Berlin"),
      s("d", "Exolaunch GmbH", "Technical Product Manager, Electronics (m/w/d)", "Berlin, Germany"),
    ]);
    expect(out.map((x) => [x.id, x.state])).toEqual([["a", "queued"], ["c", ""], ["d", ""]]);
  });
});
