import { afterEach, describe, expect, it } from "vitest";
import { emptyProfile } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";

const { getDb, schema } = await import("@/lib/db");
const { autopilotSettings } = await import("@/lib/db/schema");
const { CodeError, codeInbox, codeMessage, codeMode, codesLive, pushCode } = await import("@/lib/codes");

const user = async (email: string) => {
  const db = await getDb();
  return (await db.insert(schema.users).values({ email, passwordHash: "x", profile: emptyProfile(), families: [], onboarded: true, autopilot: autopilotSettings(undefined) }).returning())[0];
};

afterEach(() => { delete process.env.KESTREL_CODES; delete process.env.KESTREL_MOCK_CODE; });

describe("Kestrel's code inbox (8 Nov 2026)", () => {
  it("keeps a pushed code in the words the extension reads, tied to its site", () => {
    const m = codeMessage({ code: "482913", company: "Acme", host: "https://acme.wd5.myworkdayjobs.com/en-US/careers/login", source: "sms" });
    expect(m.from).toBe("Acme (sms) <codes@kestrel.local>");
    expect(m.text).toBe("Acme\nYour verification code: 482913\nSent for https://acme.wd5.myworkdayjobs.com/");
  });

  it("turns down what is not a code or a link", () => {
    expect(() => codeMessage({})).toThrow(CodeError);
    expect(() => codeMessage({ code: "12" })).toThrow(/4 to 12/);
    expect(() => codeMessage({ code: "abc def" })).toThrow(CodeError);
    expect(() => codeMessage({ link: "javascript:alert(1)" })).toThrow(/web address/);
  });

  it("hands a pushed code to its own account only, from the moment asked", async () => {
    const [a, b] = [await user("codes-a@example.com"), await user("codes-b@example.com")];
    const before = Date.now() - 10 * 60_000;
    await pushCode(a.id, { code: "111111", host: "acme.icims.com", receivedAt: before - 5 * 60_000 });
    const { id } = await pushCode(a.id, { code: "482913", company: "Acme", host: "acme.icims.com", source: "orchestrator" });
    const mine = await codeInbox(a.id, before);
    expect(mine.map((m) => m.id)).toEqual([id]);
    expect(await codeInbox(b.id, before)).toEqual([]);
  });

  it("answers with the stand-in's code in mock mode, only for a site of this machine", async () => {
    const a = await user("codes-mock@example.com");
    expect(codeMode()).toBe("inbox");
    expect(await codeInbox(a.id, Date.now(), "localhost")).toEqual([]);
    process.env.KESTREL_CODES = "mock";
    process.env.KESTREL_MOCK_CODE = "135790";
    const local = await codeInbox(a.id, 1_000, "localhost");
    expect(local).toHaveLength(1);
    expect(local[0]).toMatchObject({ id: "mock:localhost:1000", text: expect.stringContaining("Your verification code: 135790") });
    expect(await codeInbox(a.id, 1_000, "acme.wd5.myworkdayjobs.com")).toEqual([]);
  });

  it("is worth waiting on with no mailbox only when a service or orchestrator pushes codes", async () => {
    const a = await user("codes-live@example.com");
    expect(await codesLive(a.id)).toBe(false);
    process.env.KESTREL_CODES = "api";
    expect(await codesLive(a.id)).toBe(true);
  });
});
