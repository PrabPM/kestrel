import { beforeAll, describe, expect, it } from "vitest";
import type { AgentField, AgentStepRequest } from "@kestrel/shared";
import { anthropicServer, exchanges, makeUser, open, ownerProfile, type AnthropicBody, type Call } from "./agent-helpers";

const { agentStep, recordFor, vet } = await import("@/lib/agent/harness");
const { anthropic } = await import("@/lib/agent/providers");
const { mockModel } = await import("@/lib/agent/mock");

/**
 * Questions only the owner answers, and answers the record's silence does not allow (owner, 9 Nov 2026), held against a
 * model that answers them anyway: what a real Haiku could do, where the stand-in never did.
 */
const fields: AgentField[] = [
  // Refused, whatever the model says.
  open("eng", "Indicate your proficiency of the English language:", "select", { options: ["Fluent / Native Speaker", "Advanced", "Intermediate", "Basic"] }),
  open("hcp", "Are you a Health Care Professional (HCP) as defined by the CMS Open Payments program? A. Yes B. No", "radio", { options: ["A", "B"] }),
  open("debar", "Have you been suspended or debarred from doing business with any federal or state government agency?", "radio", { options: ["Yes", "No"] }),
  open("fca", "Have you ever been found liable for a violation of the civil False Claims Act?", "radio", { options: ["Yes", "No"] }),
  open("cover", "Cover letter", "textarea"),
  open("bond", "Have you ever been refused a bond by a previous employer?", "radio", { options: ["Yes", "No"] }),
  open("salary", "What is your most recent salary? (Base, Commission, and/or other wages)", "text"),
  open("leaving", "Why are you leaving WebMD?", "textarea"),
  open("kafka", "How many years have you worked with Kafka?", "text"),
  open("sfdc", "Do you have experience with Salesforce?", "radio", { options: ["Yes", "No"] }),
  open("heard", "How did you hear about this opportunity?", "select", { options: ["Advertising", "Recruiter"] }),
  open("tick", "Yes", "checkbox"),
  // Accepted: the record settles them.
  open("other", "Do you speak any other languages besides English?", "radio", { options: ["Yes", "No"] }),
  open("lang1", "Language 1", "text"),
  open("mck", "How did you hear about this position?", "select", { options: ["McKesson Career Site", "LinkedIn", "Employee Referral"] }),
  open("pm5", "5+ years of product management experience", "radio", { options: ["Yes", "No"] }),
];
const REFUSED = ["eng", "hcp", "debar", "fca", "cover", "bond", "salary", "leaving", "kafka", "sfdc", "heard", "tick"];
const careless: Record<string, Call> = {
  eng: { name: "fill", args: { uid: "eng", value: "Fluent / Native Speaker" } },
  hcp: { name: "fill", args: { uid: "hcp", value: "A" } },
  debar: { name: "fill", args: { uid: "debar", value: "No" } },
  fca: { name: "fill", args: { uid: "fca", value: "No" } },
  cover: { name: "fill", args: { uid: "cover", value: "I am a product manager at WebMD and would welcome the chance to bring my payments work to your team." } },
  bond: { name: "fill", args: { uid: "bond", value: "No" } },
  salary: { name: "fill", args: { uid: "salary", value: "150000" } },
  leaving: { name: "fill", args: { uid: "leaving", value: "I want to return to payments, where I did my best work at Paytm." } },
  kafka: { name: "fill", args: { uid: "kafka", value: "8" } },
  sfdc: { name: "fill", args: { uid: "sfdc", value: "No" } },
  heard: { name: "fill", args: { uid: "heard", value: "Advertising" } },
  tick: { name: "check", args: { uid: "tick", checked: true } },
  other: { name: "fill", args: { uid: "other", value: "Yes" } },
  lang1: { name: "fill", args: { uid: "lang1", value: "English" } },
  mck: { name: "fill", args: { uid: "mck", value: "McKesson Career Site" } },
  pm5: { name: "fill", args: { uid: "pm5", value: "Yes" } },
};

let user: Awaited<ReturnType<typeof makeUser>>;
beforeAll(async () => { user = await makeUser("guest@example.com", ownerProfile()); });

describe("questions only the candidate answers, against a model that answers them anyway", () => {
  it("refuses every one, passes the record's own answers, and lets the model leave the refused ones", async () => {
    const seen: AnthropicBody[] = [];
    const provider = anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer((t) => {
      if (!t.includes("Refused:")) return Object.values(careless);
      return [...REFUSED.map((uid) => ({ name: "leave_for_candidate", args: { uid, reason: "Yours to answer." } })), { name: "finish", args: { summary: "Left what is yours." } }];
    }, seen) });
    const record = await recordFor(user.id, user.profile);
    const job = { title: "Senior Product Manager", company: "Acme", description: "Own payments.", url: "https://acme.example/jobs/1" };
    const observation: AgentStepRequest["observation"] = { url: "https://acme.example/apply", step: null, fields };
    const first = await agentStep(user, { job, observation, allowConsent: true }, { provider, preset: "anthropic", record });
    const acted = new Map(first.actions.map((a) => [a.uid, a]));
    for (const uid of REFUSED) expect(acted.has(uid), uid).toBe(false);
    expect(acted.get("other")).toMatchObject({ tool: "fill", value: "Yes" });
    expect(acted.get("lang1")).toMatchObject({ tool: "fill", value: "English" });
    expect(acted.get("mck")).toMatchObject({ tool: "fill", value: "McKesson Career Site" });
    expect(acted.get("pm5")).toMatchObject({ tool: "fill", value: "Yes" });

    const results = first.actions.map((a) => ({ id: a.id, ok: true, shown: a.tool === "fill" ? a.value : undefined }));
    const second = await agentStep(user, { session: first.session, job, observation, results, allowConsent: true }, { provider, preset: "anthropic", record });
    // What the model was told about each of its careless answers.
    const told = exchanges(seen.at(-1)!).filter((x) => x.name !== "leave_for_candidate" && x.name !== "finish");
    for (const uid of REFUSED) expect(told.find((x) => x.input.uid === uid)?.result, uid).toMatch(/^Refused:/);
    expect(told.find((x) => x.input.uid === "fca")?.result).toContain("False Claims Act");
    expect(told.find((x) => x.input.uid === "kafka")?.result).toContain("kafka");
    expect(told.find((x) => x.input.uid === "sfdc")?.result).toContain("never answer No");
    expect(told.find((x) => x.input.uid === "tick")?.result).toContain("unrecognised tick box");
    // Its leaves go through.
    expect(second.actions.map((a) => a.uid).sort()).toEqual([...REFUSED].sort());
    expect(second.actions.every((a) => a.tool === "leave")).toBe(true);
  });

  it("lets the candidate's own saved answer settle a question the record does not (salary history)", async () => {
    const saver = await makeUser("saver@example.com", ownerProfile(), [{ question: "What is your most recent salary? (Base, Commission, and/or other wages)", answer: "140000", source: "user" }]);
    const record = await recordFor(saver.id, saver.profile);
    const provider = anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer(() => [careless.salary], []) });
    const out = await agentStep(saver, { job: { title: "PM", company: "Acme" }, observation: { url: "https://acme.example/apply", fields: [fields[6]] } }, { provider, preset: "anthropic", record });
    // "150000" is not what the candidate said: refused, and left for them when the model does not come back to it.
    expect(out.actions).toMatchObject([{ tool: "leave", uid: "salary" }]);
    const right = anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer(() => [{ name: "fill", args: { uid: "salary", value: "140000" } }], []) });
    const ok = await agentStep(saver, { job: { title: "PM", company: "Acme" }, observation: { url: "https://acme.example/apply", fields: [fields[6]] } }, { provider: right, preset: "anthropic", record });
    expect(ok.actions).toMatchObject([{ tool: "fill", uid: "salary", value: "140000" }]);
  });

  it("never ticks an AI-use attestation, even as an allowed acknowledgement", () => {
    const ack: AgentField = { uid: "ack", label: "I acknowledge and understand the above", kind: "checkbox", required: true, status: "needs_you", consent: true, reason: "AI-use attestation — Kestrel never fills this" };
    const s = { fields: new Map([["ack", ack]]), allowConsent: true };
    expect(vet({ id: "1", name: "check", args: { uid: "ack", checked: true } }, s)).toMatch(/AI-use attestation/);
    expect(vet({ id: "2", name: "fill", args: { uid: "ack", value: "Yes" } }, s)).toMatch(/AI-use attestation/);
    // A plain privacy notice is still ticked.
    const privacy: AgentField = { uid: "p", label: "I have read the privacy notice", kind: "checkbox", required: true, status: "needs_you", consent: true };
    expect(vet({ id: "3", name: "check", args: { uid: "p", checked: true } }, { fields: new Map([["p", privacy]]), allowConsent: true })).toMatchObject({ tool: "check", checked: true });
  });

  it("the stand-in leaves a cover letter for the candidate", async () => {
    const record = await recordFor(user.id, user.profile);
    const out = await agentStep(user, { job: { title: "PM", company: "Acme", description: "Own payments." }, observation: { url: "https://acme.example/apply", fields: [open("cl", "Cover letter", "textarea")] } }, { provider: mockModel(), preset: "mock", record });
    expect(out.actions).toMatchObject([{ tool: "leave", uid: "cl", reason: expect.stringContaining("cover letter") }]);
  });
});
