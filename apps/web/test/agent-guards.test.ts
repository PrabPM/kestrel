import { beforeAll, describe, expect, it } from "vitest";
import type { AgentField, AgentStepRequest } from "@kestrel/shared";
import { anthropicServer, makeUser, open, ownerProfile } from "./agent-helpers";

const { vet, profileView, evidenceFor, agentStep, recordFor } = await import("@/lib/agent/harness");
const { anthropic } = await import("@/lib/agent/providers");

/**
 * What a careless model could still get past the checks (review of the Haiku harness, 9 Nov 2026), each held now: a past
 * date the record does not give, the posting's pay as the candidate's, another question's saved answer as the key to an
 * owner-only one, a level for English, the owner's phone in a contact's box, a piece of the record's link, and a refused
 * answer left for the drafter to write.
 */
const profile = ownerProfile();
const evidence = evidenceFor(JSON.stringify(profileView(profile)));
type S = Parameters<typeof vet>[1];
const run = (f: AgentField, value: string | boolean, extra: Partial<S> = {}) => {
  const call = typeof value === "boolean" ? { id: "c", name: "check", args: { uid: f.uid, checked: value } } : { id: "c", name: "fill", args: { uid: f.uid, value } };
  return vet(call, { fields: new Map([[f.uid, f]]), allowConsent: true, evidence, held: [], ...extra }, { profile, company: "Acme" });
};

describe("dates at the precision the field asks", () => {
  const grad = open("grad", "Graduation date", "text", { format: "date", placeholder: "MM/YYYY" });
  const year = open("yr", "Graduation year", "text", { format: "date", placeholder: "YYYY" });
  it("keeps a month and year a month and year, and a year a year", () => {
    expect(run(grad, "05/2020")).toMatchObject({ tool: "fill", value: "2020-05" });
    expect(run(year, "2020")).toMatchObject({ tool: "fill", value: "2020" });
  });
  it("asks a type=date box for a whole date, and a type=month box for a month", () => {
    expect(run(open("d", "Desired start date", "text", { inputType: "date" }), "2026-12")).toMatch(/whole date/);
    expect(run(open("m", "Desired start month", "text", { inputType: "month" }), "2026-12-01")).toMatchObject({ value: "2026-12" });
  });
  it("refuses a past date the record does not give, and passes the record's", () => {
    const started = open("st", "When did you start at your current employer?", "text", { inputType: "date" });
    expect(run(started, "2014-03-17")).toMatch(/past date comes only from the record/);
    expect(run(started, "2026-08-01")).toMatchObject({ tool: "fill", value: "2026-08-01" });
    expect(run(grad, "06/2019")).toMatch(/past date/);
  });
  it("lets a start or availability date be the candidate's", () => {
    expect(run(open("av", "Earliest date you are available to start", "date_parts"), "2027-01-04")).toMatchObject({ value: "2027-01-04" });
  });
});

describe("the posting's figures are not the candidate's", () => {
  const pay = open("pay", "Desired annual salary (numbers only)", "text");
  const travel = open("tr", "What % of travel are you open to?", "text");
  it("refuses the posting's pay, passes the record's", () => {
    expect(run(pay, "260000", { travel: 10 })).toMatch(/not in anything you were shown/);
    expect(run(pay, "150000")).toMatchObject({ tool: "fill", value: "150000" });
  });
  it("lets a travel answer state the posting's travel figure, or the rules' 25%", () => {
    expect(run(travel, "Up to 10%", { travel: 10 })).toMatchObject({ tool: "fill" });
    expect(run(travel, "Up to 25%")).toMatchObject({ tool: "fill" });
    expect(run(travel, "Up to 40%", { travel: 10 })).toMatch(/not in anything you were shown/);
  });
});

describe("only this question's own saved answer speaks for it", () => {
  const bond = open("bond", "Have you ever been refused a bond by a previous employer?", "radio", { options: ["Yes", "No"] });
  const tick = open("tick", "I will relocate at my own expense", "checkbox");
  it("another question's No or Yes unlocks nothing", () => {
    const others = { savedByUid: { frost: "No", other: "Yes" } };
    expect(run(bond, "No", others)).toMatch(/refused a bond/);
    expect(run(tick, true, others)).toMatch(/unrecognised tick box/);
  });
  it("the candidate's saved answer to this very question does", () => {
    expect(run(bond, "No", { savedByUid: { bond: "No" } })).toMatchObject({ tool: "fill", value: "No" });
    expect(run(tick, true, { savedByUid: { tick: "Yes" } })).toMatchObject({ tool: "check", checked: true });
  });
});

describe("formats that pointed the model the wrong way", () => {
  it("a level of English, however worded, is the owner's", () => {
    expect(run(open("e1", "What is your level of English?", "select", { options: ["Basic", "Intermediate", "Native"] }), "Native")).toMatch(/choose the level yourself/);
    expect(run(open("e2", "Rate your English language skills", "text"), "C2")).toMatch(/choose the level yourself/);
    expect(run(open("e3", "English", "select", { options: ["A1", "A2", "B1", "B2", "C1", "C2"] }), "C2")).toMatch(/choose the level yourself/);
  });
  it("leaves a contact's phone, rather than giving the owner's", () => {
    const v = run(open("em", "Emergency contact phone number", "text"), "4706312844");
    expect(v).toMatch(/someone else's phone number/);
    expect(v).not.toMatch(/use the record's number/);
    expect(run(open("ref", "Reference 1 phone", "text", { inputType: "tel" }), "404-555-7777")).toMatch(/someone else's/);
    expect(run(open("mine", "Your phone number", "text"), "(470) 631-2844")).toMatchObject({ tool: "fill" });
  });
  it.each(["X (formerly Twitter) profile", "X Profile URL", "X / Twitter", "Link to your Facebook profile", "Facebook Profile URL"])("the owner's required-social rule for %s", (label) => {
    const want = /facebook/i.test(label) ? "facebook.com" : "x.com";
    expect(run(open("s", label, "text", { inputType: "url" }), want)).toMatchObject({ tool: "fill", value: want });
    expect(run(open("s", label, "text", { inputType: "url" }), `https://${want}/someone`)).toMatch(/not in the candidate's record/);
  });
  it("a link must be the record's whole link, not a piece of it", () => {
    const li = open("li", "LinkedIn Profile", "text");
    expect(run(li, "https://linkedin.com/in/prabhjot")).toMatch(/not in the candidate's record/);
    expect(run(li, "linkedin.com")).toMatch(/not in the candidate's record/);
    expect(run(li, "linkedin.com/in/prabhjot-ahluwalia/")).toMatchObject({ tool: "fill" });
    expect(run(open("em", "Email", "text", { inputType: "email" }), "owner@example.com")).toMatchObject({ tool: "fill" });
    expect(run(open("em", "Email", "text", { inputType: "email" }), "owner@example.co")).toMatch(/not in the candidate's record/);
  });
});

describe("a refused answer the model does not come back to", () => {
  let user: Awaited<ReturnType<typeof makeUser>>;
  beforeAll(async () => { user = await makeUser("guards@example.com", ownerProfile()); });

  it("is left for the candidate when the model finishes, so the drafter does not write it", async () => {
    const fields = [
      open("bond", "Have you ever been refused a bond by a previous employer?", "radio", { options: ["Yes", "No"] }),
      open("kafka", "How many years have you worked with Kafka?", "text"),
      open("lang", "Language 1", "text"),
    ];
    // The model answers all three, is refused two, and finishes without leaving them.
    const provider = anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer((t) => t.includes("Refused:")
      ? [{ name: "finish", args: { summary: "Done." } }]
      : [{ name: "fill", args: { uid: "bond", value: "No" } }, { name: "fill", args: { uid: "kafka", value: "4" } }, { name: "fill", args: { uid: "lang", value: "English" } }], []) });
    const record = await recordFor(user.id, user.profile);
    const job = { title: "PM", company: "Frost", description: "Own payments." };
    const observation: AgentStepRequest["observation"] = { url: "https://frost.example/apply", fields };
    const first = await agentStep(user, { job, observation }, { provider, preset: "anthropic", record });
    expect(first.actions).toMatchObject([{ tool: "fill", uid: "lang", value: "English" }]);
    expect(first.done).toBe(false);
    const after = { ...observation, fields: fields.map((f) => (f.uid === "lang" ? { ...f, status: "filled" as const, value: "English" } : f)) };
    const second = await agentStep(user, { session: first.session, job, observation: after, results: [{ id: first.actions[0].id, ok: true, shown: "English" }] }, { provider, preset: "anthropic", record });
    expect(second.done).toBe(true);
    expect(second.actions.map((a) => [a.tool, a.uid]).sort()).toEqual([["leave", "bond"], ["leave", "kafka"]]);
    expect(second.actions.find((a) => a.uid === "bond")).toMatchObject({ reason: expect.stringContaining("refused a bond") });
  });
});
