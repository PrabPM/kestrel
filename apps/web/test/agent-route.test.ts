import { describe, expect, it, vi } from "vitest";
import { emptyProfile, type AgentField, type AgentStepRequest } from "@kestrel/shared";

// The route alone: sign-in, plans and the harness stood in for, so what it hands the harness can be read.
vi.mock("@/lib/ext", () => {
  class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
  return { HttpError, ext: (handler: (user: unknown, req: Request) => Promise<unknown>) => (req: Request) => handler({ id: "u-1", email: "owner@example.com", profile: emptyProfile() }, req) };
});
vi.mock("@/lib/plans", () => ({ counted: async () => true, remaining: async () => null, spend: async () => {} }));
const handed: AgentStepRequest[] = [];
vi.mock("@/lib/agent/harness", () => ({
  agentFor: () => ({ provider: { name: "mock", model: "m" }, preset: "mock" }),
  agentStep: async (_u: unknown, req: AgentStepRequest) => { handed.push(req); return { session: "s", actions: [], done: true }; },
}));
const { POST } = await import("@/app/api/ext/agent/route");

describe("POST /api/ext/agent", () => {
  it("keeps the open fields of a long page, and caps each list at 400 rows", async () => {
    const filled: AgentField[] = Array.from({ length: 140 }, (_, i) => ({ uid: `f${i}`, label: `Filled ${i}`, kind: "text", required: false, status: "filled", value: "x" }));
    const openOnes: AgentField[] = Array.from({ length: 10 }, (_, i) => ({ uid: `o${i}`, label: `Open ${i}`, kind: "select", required: true, status: "unanswered", options: Array.from({ length: 500 }, (_, k) => `Row ${k}`) }));
    await POST(new Request("http://kestrel.test/api/ext/agent", { method: "POST", body: JSON.stringify({ job: { title: "PM", company: "Acme" }, observation: { url: "https://x.example", fields: [...filled, ...openOnes], earlier: Array.from({ length: 90 }, (_, i) => ({ label: `L${i}`, value: "v".repeat(300) })) } }) }), undefined as never);
    const req = handed.at(-1)!;
    expect(req.observation.fields).toHaveLength(120);
    for (let i = 0; i < 10; i++) expect(req.observation.fields.some((f) => f.uid === `o${i}`)).toBe(true);
    const o = req.observation.fields.find((f) => f.uid === "o0")!;
    expect(o.options).toHaveLength(400);
    expect(o.optionCount).toBe(500);
    expect(req.observation.earlier).toHaveLength(40);
    expect(req.observation.earlier![0].value.length).toBe(80);
  });
});
