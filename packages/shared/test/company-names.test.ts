import { describe, expect, it } from "vitest";
import { bestMemoryMatch, normalizeQuestion, sameCompany } from "../src";

/**
 * Evercommerce (Workday, 8 Nov 2026): its page names it "EverCommerce Solutions Inc.", the queue "Evercommerce". The two
 * essays saved for it were taken for another employer's and left unused, so the run stopped on them.
 */
describe("one employer under its several names", () => {
  it("is the same employer with or without the words a legal name adds", () => {
    expect(sameCompany("EverCommerce Solutions Inc.", "Evercommerce")).toBe(true);
    expect(sameCompany("Acxiomllc", "Acxiom LLC")).toBe(true);
    expect(sameCompany("Texascapitalbank", "Texas Capital Bank")).toBe(true);
    expect(sameCompany("The Home Depot", "Home Depot")).toBe(true);
    expect(sameCompany("Copeland", "Copeland Corporation")).toBe(true);
    expect(sameCompany("AT&T", "AT and T")).toBe(true);
  });

  it("still tells different employers apart", () => {
    expect(sameCompany("Acme", "Acme Health")).toBe(false);
    expect(sameCompany("Stripe", "Strayer")).toBe(false);
    expect(sameCompany("Cisco", "Costco")).toBe(false);
    expect(sameCompany("", "")).toBe(false);
    expect(sameCompany("Inc.", "LLC")).toBe(false);
  });

  const essay = (company: string) => ({
    company, normalized: normalizeQuestion("What is your definition of success in this role?"), answer: `Success at ${company} means billers touch each claim less.`,
  });

  it("finds an answer saved under the page's legal name or the queue's name", () => {
    const hit = bestMemoryMatch("What is your definition of success in this role?", "EverCommerce Solutions Inc.", [essay("Evercommerce")]);
    expect(hit).toMatchObject({ score: 1, forThisCompany: true });
  });

  it("finds an answer saved under another name the employer goes by", () => {
    const saved = [essay("NCR")];
    expect(bestMemoryMatch("What is your definition of success in this role?", "NCR Voyix Corporation", saved)?.forThisCompany).toBe(false);
    expect(bestMemoryMatch("What is your definition of success in this role?", "NCR Voyix Corporation", saved, ["Ncr", undefined])?.forThisCompany).toBe(true);
  });

  it("prefers this employer's answer, by any of its names, to another's", () => {
    const hit = bestMemoryMatch("What is your definition of success in this role?", "Becton, Dickinson and Company", [essay("Acme"), essay("BDX")], ["BDX"]);
    expect(hit?.item.company).toBe("BDX");
    expect(hit?.forThisCompany).toBe(true);
  });

  it("reads the employer out of a question by whichever name it uses", () => {
    const saved = [{ company: "", normalized: normalizeQuestion("Have you worked for Acme before?", "Acme"), answer: "No" }];
    const hit = bestMemoryMatch("Have you worked for EverCommerce before?", "EverCommerce Solutions Inc.", saved, ["Evercommerce"]);
    expect(hit?.score).toBe(1);
  });
});
