import { describe, expect, it } from "vitest";
import { anthropicServer, exchanges, makeUser, open, ownerProfile, type AnthropicBody } from "./agent-helpers";

const { agentStep, recordFor } = await import("@/lib/agent/harness");
const { anthropic } = await import("@/lib/agent/providers");

/**
 * Saved answers as evidence: only the candidate's own words prove a figure (an AI-written answer saved earlier proves
 * nothing), and prose written for another employer is never this one's (Socure was offered Sardine's, 8 Nov 2026).
 */
const job = { title: "Senior PM", company: "Socure", description: "Identity verification." };
const WHY = open("why", "Why are you interested in Socure?", "textarea");
const GROWTH = open("growth", "Tell us about the payments growth you drove.", "textarea");
const say = (uid: string, value: string) => anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer(() => [{ name: "fill", args: { uid, value } }], []) });

describe("saved answers as evidence", () => {
  it("does not take an AI-written saved answer's figure as the candidate's", async () => {
    const u = await makeUser("ai@example.com", ownerProfile(), [{ question: "Tell us about the payments growth you drove.", answer: "At Paytm I grew payments revenue by 300% in a year.", source: "ai_accepted" }]);
    const out = await agentStep(u, { job, observation: { url: "https://x.example/apply", fields: [GROWTH] } }, { provider: say("growth", "At Paytm I grew payments revenue by 300% in a year."), preset: "anthropic", record: await recordFor(u.id, u.profile) });
    // Refused, and (the model never coming back to it) left for the candidate rather than to the drafter.
    expect(out.actions).toMatchObject([{ tool: "leave", uid: "growth", reason: expect.stringContaining("300%") }]);
  });

  it("takes the same figure from an answer the candidate wrote", async () => {
    const u = await makeUser("me@example.com", ownerProfile(), [{ question: "Tell us about the payments growth you drove.", answer: "At Paytm I grew payments revenue by 300% in a year.", source: "user" }]);
    const out = await agentStep(u, { job, observation: { url: "https://x.example/apply", fields: [GROWTH] } }, { provider: say("growth", "At Paytm I grew payments revenue by 300% in a year."), preset: "anthropic", record: await recordFor(u.id, u.profile) });
    expect(out.actions).toMatchObject([{ tool: "fill", uid: "growth" }]);
  });

  it("never offers another employer's motivation prose for this one", async () => {
    const u = await makeUser("sardine@example.com", ownerProfile(), [{ question: "Why are you interested in Sardine?", company: "Sardine", answer: "Sardine's fraud work is where my payments background is most useful: at Paytm I worked with risk on merchant onboarding, and I want to go deeper on it.", source: "user" }]);
    const seen: AnthropicBody[] = [];
    const p = anthropic({ apiKey: "k", model: "claude-haiku-5-5", fetcher: anthropicServer((t) => (t.includes("find_saved_answer") ? [{ name: "leave_for_candidate", args: { uid: "why", reason: "x" } }] : [{ name: "find_saved_answer", args: { question: "Why are you interested in Socure?" } }]), seen) });
    await agentStep(u, { job, observation: { url: "https://x.example/apply", fields: [WHY] } }, { provider: p, preset: "anthropic", record: await recordFor(u.id, u.profile) });
    const looked = exchanges(seen.at(-1)!).find((x) => x.name === "find_saved_answer");
    expect(looked?.result).toBe("No saved answer for this employer (the closest was written for another).");
    // …nor shown beside the field.
    expect(JSON.stringify(seen[0].messages)).not.toContain("fraud work");
  });
});
