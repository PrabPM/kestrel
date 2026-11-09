import { beforeAll, describe, expect, it, vi } from "vitest";
import { emptyProfile } from "@kestrel/shared";

// The route as the extension reaches it, with sign-in stood in for.
vi.mock("@/lib/ext", () => {
  class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
  return { HttpError, ext: (handler: (user: unknown, req: Request) => Promise<unknown>) => (req: Request) => handler({ id: "u-1", email: "owner@example.com", profile: emptyProfile() }, req) };
});
process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";
const { getDb, schema } = await import("@/lib/db");
const { eq } = await import("drizzle-orm");
const { POST } = await import("@/app/api/ext/answers/route");

beforeAll(async () => {
  const db = await getDb();
  await db.insert(schema.users).values({ id: "u-1", email: "owner@example.com", passwordHash: "x", profile: emptyProfile(), families: [] });
});
type Item = { question: string; answer: string; kind: "text" | "choice"; source: "user" | "ai_accepted" };
const save = (items: Item[], company = "Acme") => POST(new Request("http://kestrel.test/api/ext/answers", { method: "POST", body: JSON.stringify({ company, items }) }), undefined as never) as unknown as Promise<{ saved: number }>;
const rows = async () => (await getDb()).select().from(schema.answers).where(eq(schema.answers.userId, "u-1"));

describe("POST /api/ext/answers", () => {
  it("keeps the candidate's own answer over a later AI-written one, and lets AI answers replace each other", async () => {
    await save([{ question: "Why payments?", answer: "Payments is where I have done my best work.", kind: "text", source: "user" }], "");
    await save([{ question: "Why payments?", answer: "An AI-written answer.", kind: "text", source: "ai_accepted" }], "");
    let r = (await rows()).filter((x) => x.question === "Why payments?");
    expect(r).toMatchObject([{ answer: "Payments is where I have done my best work.", source: "user" }]);
    await save([{ question: "Preferred team size?", answer: "Small", kind: "text", source: "ai_accepted" }]);
    await save([{ question: "Preferred team size?", answer: "Medium", kind: "text", source: "ai_accepted" }]);
    r = (await rows()).filter((x) => x.question === "Preferred team size?");
    expect(r).toMatchObject([{ answer: "Medium", source: "ai_accepted" }]);
    // The candidate's own answer replaces an AI one, and says so.
    await save([{ question: "Preferred team size?", answer: "Large", kind: "text", source: "user" }]);
    expect((await rows()).filter((x) => x.question === "Preferred team size?")).toMatchObject([{ answer: "Large", source: "user" }]);
  });

  it("does not keep what says nothing on its own, or what only the candidate answers", async () => {
    await save([
      { question: "Select from the options below.", answer: "Yes", kind: "choice", source: "ai_accepted" },
      { question: "Cover letter", answer: "Dear team…", kind: "text", source: "user" },
      { question: "Indicate your proficiency of the English language:", answer: "Fluent", kind: "choice", source: "user" },
    ]);
    const qs = (await rows()).map((x) => x.question);
    expect(qs).not.toContain("Select from the options below.");
    expect(qs).not.toContain("Cover letter");
    expect(qs).not.toContain("Indicate your proficiency of the English language:");
  });

  it("keeps an answer about this posting's own place for this employer (Xsolla)", async () => {
    await save([{ question: "This role is based in Espoo, Finland. Are you willing to relocate?", answer: "No", kind: "choice", source: "ai_accepted" }], "Xsolla");
    expect((await rows()).find((x) => /Espoo/.test(x.question))).toMatchObject({ company: "Xsolla" });
  });
});

describe("POST /api/ext/answers: whose an answer is", () => {
  it("keeps an AI-written answer the AI's when it comes back unchanged labelled the candidate's, and makes a changed one theirs", async () => {
    const q = "Have you ever been refused a bond by a previous employer?";
    await save([{ question: q, answer: "No", kind: "choice", source: "ai_accepted" }]);
    // The filler re-entered it from memory on another form, and the page was saved with it as "user".
    await save([{ question: q, answer: "No", kind: "choice", source: "user" }]);
    expect((await rows()).filter((x) => x.question === q)).toMatchObject([{ answer: "No", source: "ai_accepted", uses: 2 }]);
    // The candidate changed it: now it is theirs.
    await save([{ question: q, answer: "Yes", kind: "choice", source: "user" }]);
    expect((await rows()).filter((x) => x.question === q)).toMatchObject([{ answer: "Yes", source: "user" }]);
  });
});
