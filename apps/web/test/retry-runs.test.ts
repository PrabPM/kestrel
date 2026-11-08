import { describe, expect, it } from "vitest";
import { emptyProfile } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";

const { getDb, schema } = await import("@/lib/db");
const { autopilotSettings } = await import("@/lib/db/schema");
const { retryRuns } = await import("@/lib/ops");

describe("trying several runs again at once", () => {
  it("re-queues only the caller's finished runs, never a submitted one", async () => {
    const db = await getDb();
    const mk = async (email: string) => (await db.insert(schema.users).values({ email, passwordHash: "x", profile: emptyProfile(), families: [], onboarded: true, autopilot: autopilotSettings(undefined) }).returning())[0];
    const [a, b] = [await mk("a@example.com"), await mk("b@example.com")];
    const run = async (userId: string, jobId: string, state: "needs_you" | "submitted" | "failed") =>
      (await db.insert(schema.autopilotRuns).values({ userId, jobId, url: "https://x.example", title: "PM", company: "X", state, reason: "stuck" }).returning())[0].id;
    const stuck = await run(a.id, "j1", "needs_you");
    const failed = await run(a.id, "j2", "failed");
    const sent = await run(a.id, "j3", "submitted");
    const theirs = await run(b.id, "j4", "needs_you");
    expect(await retryRuns(a.id, [stuck, failed, sent, theirs])).toBe(2);
    const states = Object.fromEntries((await db.select().from(schema.autopilotRuns)).map((r) => [r.id, r.state]));
    expect([states[stuck], states[failed], states[sent], states[theirs]]).toEqual(["queued", "queued", "submitted", "needs_you"]);
  });
});
