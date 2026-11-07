import { describe, expect, it } from "vitest";
import { emptyProfile } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";
process.env.KESTREL_HOSTED = "1";
process.env.ANTHROPIC_API_KEY = "k";
process.env.KESTREL_AGENT_FOR = "all";

const { getDb, schema } = await import("@/lib/db");
const { eq } = await import("drizzle-orm");
const { autopilotSettings } = await import("@/lib/db/schema");
const { mintPersonalToken } = await import("@/lib/auth");
const { POST: next } = await import("@/app/api/ext/autopilot/next/route");
const { POST: agent } = await import("@/app/api/ext/agent/route");

describe("a public server waits for a confirmed email", () => {
  it("before Autopilot runs, or the agent works, for an account", async () => {
    const db = await getDb();
    const [u] = await db.insert(schema.users).values({ email: "new@example.com", passwordHash: "x", profile: emptyProfile(), families: [], autopilot: autopilotSettings(undefined), onboarded: true }).returning();
    const token = await mintPersonalToken(u.id, "test");
    const call = (h: typeof next, body: unknown) => h(new Request("http://x/", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }), undefined as never);
    const page = { job: {}, observation: { url: "x", fields: [] } };
    expect(await (await call(next, {})).json()).toMatchObject({ run: null, reason: expect.stringMatching(/Confirm your email/) });
    const a = await call(agent as typeof next, page);
    expect([a.status, (await a.json()).error]).toEqual([403, expect.stringMatching(/Confirm your email/)]);
    await db.update(schema.users).set({ emailVerifiedAt: new Date() }).where(eq(schema.users.id, u.id));
    expect(await (await call(next, {})).json()).toMatchObject({ run: null, reason: "Queue is empty" });
  });
});
