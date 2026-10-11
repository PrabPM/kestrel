import { describe, expect, it } from "vitest";
import { cautions, cut, guards, passages, retrieve, tokens, withhold, type Doc } from "@/lib/llm/knowledge";

const WORK = `# Story bank

## Start here

I owned merchant payments platform problems end to end: onboarding, pricing, billing and compliance. Reach me at asha@example.com or +1 404 555 0100.

## Story finder

| If they ask about | Lead with | Backups |
| --- | --- | --- |
| Most impactful project; execution | S1 | S2 |
| Ambiguity | S2 | S1 |
| A failure or a failed product | S3 | |

| ID | Story | Headline numbers |
| --- | --- | --- |
| S1 | Invoicing automation | 99M invoices a month |

# Part I — Stories

## 1. Invoicing automation

### Headline

I designed the invoicing system that produced 10M invoices a month and cut cycle time from 9 days to 1 day.

### The full story

Finance ran invoicing by hand with a team of 50. I mapped the process, defined the rules engine with engineering and moved the team to exception handling. The team went from 50 to 5.

### Limits and what not to claim

- Say "designed" and "defined", not "built".

## 2. Device retention

### Headline

Merchants were returning card machines and nobody knew why. I found the cause and tested a fix on 9M devices that lifted retention 1.3%.

### The full story

I interviewed merchants, segmented returns by tenure and found the rental charge timing was the cause. We tested a retry rule at T+24h.

> [!WARNING]
> **Your fact needed:** the formula behind the monthly revenue figure.

CAUTION: the pilot dates are not confirmed.

## 3. Compliance rollout

### Headline

A screening step I added without telling compliance first had to be rolled back. I rebuilt it with them and it then caught 35,000 bad profiles.

## 9. Facts to reconcile

| Claim | What the sources say | What this book uses |
| --- | --- | --- |
| Device counts | Story: 9M active. Elsewhere: 10 million automated | V1 |
| Retention lift | Story: 1.3% improvement. Guide: 1.3 points | 1.3% |
| Invoice volume | Story: 10M a month, in two places | Both kept |

### Check before saying

- **Rules engine.** One source says engineering defined it.

## 10. Your facts needed

| Where | What to supply |
| --- | --- |
| S3 | The month of the rollback |
`;
const PROJECT = `# Side projects

## 1. PayLens

A payments analytics prototype I built on synthetic card data. It answers merchant payment questions from six deterministic agents.

### Risks, limits and what it is not

- Synthetic data only. No production users.

## 2. ClauseCheck

A contract review prototype with three agents and a human approving every rewrite.

### Next bets

Add clause citations and a redline export for contract lawyers.
`;
const work: Doc = { id: "w", title: "Story bank", kind: "work", text: WORK };
const project: Doc = { id: "p", title: "Side projects", kind: "project", text: PROJECT };
const paths = (ps: Array<{ path: string }>) => ps.map((p) => p.path.split(" › ").slice(-2).join(" › "));

describe("reading a document", () => {
  it("cuts it into passages by heading and keeps contact details out", () => {
    const ps = passages(work);
    expect(ps[0]).toMatchObject({ path: "Story bank › Start here", lead: true, kind: "work" });
    expect(ps[0].text).toContain("[email]");
    expect(ps[0].text).toContain("[phone]");
    expect(ps.map((p) => p.text).join(" ")).not.toContain("asha@example.com");
    expect(ps.find((p) => p.path.endsWith("1. Invoicing automation › Headline"))?.lead).toBe(true);
  });
  it("never treats the finder, the limits or the unsettled list as evidence", () => {
    const all = passages(work).map((p) => `${p.path} ${p.text}`).join("\n");
    for (const hidden of ["99M", "Lead with", "not \"built\"", "formula behind", "pilot dates", "10 million automated", "1.3 points", "engineering defined it", "month of the rollback"]) expect(all).not.toContain(hidden);
  });
  it("reads cautions into the chapter they sit in", () => {
    const c = cut(work);
    const of = (n: number) => [...c.chapters.values()].find((x) => x.number === n)!.cautions;
    expect(of(1)).toEqual(['Say "designed" and "defined", not "built".']);
    expect(of(2)).toEqual(["Not established, do not state it: the formula behind the monthly revenue figure.", "the pilot dates are not confirmed."]);
    expect(cautions(work)).toBe(3);
  });
  it("reads the unsettled facts, and which figures each one disputes", () => {
    const g = Object.fromEntries(guards(work).map((x) => [x.topic, x]));
    // One source preferred over another: both figures are in dispute.
    expect(g["Device counts"].held.sort()).toEqual(["10000000", "9000000"]);
    // A wording is given: only the figure the wording does not use.
    expect(g["Retention lift"]).toMatchObject({ held: ["1.3"], line: "Retention lift: the candidate's own records disagree. Put it only this way: 1.3%" });
    // Both kept: nothing is ruled out.
    expect(g["Invoice volume"].held).toEqual([]);
    expect(g["Rules engine"].line).toBe("Check before saying. Rules engine. One source says engineering defined it.");
    expect(g["S3"]).toMatchObject({ refs: [3], line: "S3: not established, do not state it. Missing: The month of the rollback" });
  });
  it("tokenises the way questions are asked", () => {
    expect(tokens("Have you launched a 0 to 1 product?")).toEqual(["launch", "zerotoone", "product"]);
    expect(tokens("What is your experience working at this company?")).toEqual([]);
  });
});

describe("finding what a question is answered from", () => {
  const find = (q: string, opts = {}) => retrieve([work, project], [q], opts);
  it("follows the candidate's own finder, also for a question in other words", () => {
    expect(paths(find("Tell us about a time you handled ambiguity.").passages)).toEqual(["2. Device retention › Headline", "2. Device retention › The full story"]);
    expect(paths(find("What are you most proud of?").passages)[0]).toBe("1. Invoicing automation › Headline");
    expect(paths(find("Tell us about a time you failed.").passages)).toEqual(["3. Compliance rollout › Headline"]);
  });
  it("finds a story by what it is about when no finder row names the question", () => {
    expect(paths(find("Describe your experience with invoicing and billing systems.").passages)[0]).toBe("1. Invoicing automation › Headline");
  });
  it("answers from work first, and from a personal project when asked for one", () => {
    // Both documents speak of merchant payments. The job comes first.
    expect(find("What is your experience with merchant payments?").passages[0]).toMatchObject({ kind: "work", path: "Story bank › Start here" });
    // Only the project speaks of card data: with no work story to tell, the project answers.
    expect(find("Have you worked with synthetic card data?").passages[0]).toMatchObject({ kind: "project" });
    const side = find("Describe a side project you have built.", { context: "Product Manager, Payments" });
    expect(side.passages[0]).toMatchObject({ kind: "project", path: "Side projects › 1. PayLens" });
    expect(side.boundaries).toContain("[1. PayLens] Synthetic data only. No production users.");
  });
  it("marks an idea as an idea, and prefers what was done", () => {
    const bets = passages(project).find((p) => p.path.endsWith("Next bets"))!;
    expect(bets.proposed).toBe(true);
    expect(passages(project).filter((p) => p.proposed)).toHaveLength(1);
    const f = find("Describe a side project about contract review.");
    expect(f.passages[0]).toMatchObject({ path: "Side projects › 2. ClauseCheck", proposed: false });
    // What they would do is answered from what they said they would do, never from what they did.
    expect(find("What would you add to a contract review tool for lawyers?").passages.map((p) => p.proposed)).toEqual([true]);
    expect(find("What would you change about our invoicing product?").passages).toEqual([]);
  });
  it("returns nothing when the record says nothing, and ignores the employer's own name", () => {
    expect(find("Why do you want to work at Northwind?", { ignore: "Northwind" }).passages).toEqual([]);
    expect(find("What is your favourite colour?").passages).toEqual([]);
  });
  it("brings the limits that bind the chapters it used, and only those", () => {
    const f = find("Tell us about a time you handled ambiguity.");
    expect(f.boundaries).toEqual([
      "[2. Device retention] Not established, do not state it: the formula behind the monthly revenue figure.",
      "[2. Device retention] the pilot dates are not confirmed.",
      "Device counts: the candidate's own records disagree. Leave the figure, date or detail out.",
      "Retention lift: the candidate's own records disagree. Put it only this way: 1.3%",
    ]);
    expect(f.held.map((h) => h.figure).sort()).toEqual(["1.3", "10000000", "9000000"]);
    expect(find("Tell us about a time you failed.").boundaries).toEqual(["S3: not established, do not state it. Missing: The month of the rollback"]);
  });
  it("gives every question on a long form a share of the evidence", () => {
    const f = retrieve([work, project], ["Tell us about a time you handled ambiguity.", "What are you most proud of?", "Tell us about a time you failed."], { budget: 600 });
    expect(new Set(f.passages.map((p) => p.chapter)).size).toBe(3);
    expect([...new Set(f.asked.flat())].sort()).toEqual([0, 1, 2]);
    expect(f.asked[0]).toEqual([0]);
    expect(f.passages.reduce((n, p) => n + p.text.split(/\s+/).length, 0)).toBeLessThanOrEqual(600);
  });
});

describe("holding back a disputed figure", () => {
  const held = [{ figure: "10000000", near: ["devic"] }, { figure: "300000", near: [] }];
  it("removes the sentence that states it next to its subject, and only that", () => {
    const answer = "I designed the invoicing system that produced 10M invoices a month. The retry rule then ran across 10 million devices. Returns fell in the next quarter.";
    expect(withhold(answer, held)).toEqual({ text: "I designed the invoicing system that produced 10M invoices a month. Returns fell in the next quarter.", removed: ["10000000"] });
  });
  it("removes a figure with no subject wherever it is said", () => {
    expect(withhold("It reached 300,000 a month. I then wrote the runbook for the support team and trained them on it.", held).removed).toEqual(["300000"]);
  });
  it("gives nothing rather than a stub", () => {
    expect(withhold("It reached 300K a month. Good result.", held).text).toBe("");
    expect(withhold("Nothing disputed here.", held)).toEqual({ text: "Nothing disputed here.", removed: [] });
  });
});
