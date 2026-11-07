import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyProfile, type DraftResponse } from "@kestrel/shared";

// The route as the extension reaches it, with sign-in, plans and the database stood in for.
const USERS: Record<string, { id: string; email: string; profile: ReturnType<typeof emptyProfile> }> = {
  owner: { id: "u-owner", email: "owner@example.com", profile: { ...emptyProfile(), experience: [{ company: "Northwind", title: "Product Manager", location: "", startDate: "2020-01", endDate: "", current: true, bullets: ["Owned billing for 12,000 merchants"] }] } as never },
  guest: { id: "u-guest", email: "guest@example.com", profile: { ...emptyProfile(), experience: [{ company: "Contoso", title: "Analyst", location: "", startDate: "2021-01", endDate: "", current: true, bullets: ["Built the revenue dashboard"] }] } as never },
};
vi.mock("@/lib/ext", () => {
  class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
  return { HttpError, ext: (handler: (user: unknown, req: Request) => Promise<unknown>) => (req: Request) => handler(USERS[req.headers.get("x-user") ?? ""], req) };
});
vi.mock("@/lib/plans", () => ({ remaining: async () => null, spend: async () => {} }));
const contextFor = vi.fn(async (_id: string) => ({ documents: [{ id: "d", title: "Stories", kind: "work" as const, text: "## 1. Billing\n\nI rebuilt billing for 12,000 merchants and cut disputes by a third." }] }));
vi.mock("@/lib/llm/context", () => ({ draftContextFor: (id: string) => contextFor(id) }));

// Slow drafts are handed out as tickets kept in the database, which belong to real accounts.
process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";
const { getDb, schema } = await import("@/lib/db");
beforeAll(async () => {
  const db = await getDb();
  await db.insert(schema.users).values(Object.values(USERS).map((u) => ({ id: u.id, email: u.email, passwordHash: "x", profile: u.profile, families: [] })));
});

const { POST, GET } = await import("@/app/api/ext/draft/route");
const post = (user: string, questions: unknown[], job: object = { title: "PM", url: `https://jobs.test/${Math.random()}` }) =>
  POST(new Request("http://kestrel.test/api/ext/draft", { method: "POST", headers: { "x-user": user }, body: JSON.stringify({ questions, job }) }), undefined as never) as unknown as Promise<DraftResponse>;
const poll = (user: string, id: string) => GET(new Request(`http://kestrel.test/api/ext/draft?id=${id}`, { headers: { "x-user": user } }), undefined as never) as unknown as Promise<DraftResponse>;
const Q = [{ id: "f1", label: "Tell us about your billing experience.", kind: "text" }];

let modelCalls = 0;
function model(delayMs: number, answer = "I rebuilt billing for 12,000 merchants.") {
  modelCalls = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/models")) return new Response(JSON.stringify({ data: [] }));
    modelCalls++;
    const ids = (JSON.parse(String(init?.body)).messages[1].content.match(/"id":"([^"]+)"/g) ?? []).map((m: string) => m.slice(6, -1));
    await new Promise((r) => setTimeout(r, delayMs));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ drafts: ids.map((id: string) => ({ id, answer, grounded: true })) }) } }] }));
  }));
}

beforeEach(() => {
  vi.stubEnv("KESTREL_LLM", "openai-compatible");
  vi.stubEnv("KESTREL_LLM_BASE_URL", "https://gateway.test/v1");
  vi.stubEnv("KESTREL_LLM_MODELS", "m");
  vi.stubEnv("KESTREL_OWNER_EMAIL", "owner@example.com");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  contextFor.mockClear();
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("POST /api/ext/draft", () => {
  it("drafts for another account without the owner's model, and without reading that account's history into a prompt", async () => {
    model(0);
    const out = await post("guest", Q);
    expect(out.pending).toBeUndefined();
    expect(out.via).toBe("mock");
    expect(out.drafts).toHaveLength(1);
    expect(modelCalls).toBe(0);
    expect(contextFor).not.toHaveBeenCalled();
  });
  it("answers the owner at once when the model is quick", async () => {
    model(10);
    const out = await post("owner", Q);
    expect(out.pending).toBeUndefined();
    expect(out.drafts).toEqual([{ id: "f1", answer: "I rebuilt billing for 12,000 merchants.", grounded: true }]);
    expect(out.via).toBe("gateway.test:m");
    expect(contextFor).toHaveBeenCalledWith("u-owner");
  });
  it("hands the owner a ticket when the model is slow, and the drafts when they are ready", async () => {
    model(2200);
    const first = await post("owner", Q);
    expect(first.drafts).toEqual([]);
    expect(first.pending).toMatch(/^[0-9a-f-]{36}$/);
    expect((await poll("owner", first.pending!)).pending).toBe(first.pending);
    // Somebody else's ticket is nobody's business.
    await expect(poll("guest", first.pending!)).rejects.toMatchObject({ status: 404 });
    await new Promise((r) => setTimeout(r, 1200));
    const done = await poll("owner", first.pending!);
    expect(done.pending).toBeUndefined();
    expect(done.drafts[0]).toMatchObject({ id: "f1", grounded: true });
    // Collected once.
    await expect(poll("owner", first.pending!)).rejects.toMatchObject({ status: 404 });
  }, 10_000);
  it("does not ask the model twice for the same form within the hour", async () => {
    model(10);
    const job = { title: "PM", url: "https://jobs.test/same" };
    await post("owner", Q, job);
    const again = await post("owner", [{ ...Q[0], id: "other-id" }], job);
    expect(modelCalls).toBe(1);
    expect(again.drafts[0]).toMatchObject({ id: "other-id", answer: "I rebuilt billing for 12,000 merchants." });
  });
});
