import { beforeAll, describe, expect, it } from "vitest";
import { ProfileSchema, emptyProfile } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";

const { getDb, schema } = await import("@/lib/db");
const { autopilotSettings } = await import("@/lib/db/schema");
const { agentStep, recordFor } = await import("@/lib/agent/harness");
const { mockModel } = await import("@/lib/agent/mock");

/** A made-up candidate with an address on record. */
let user: Awaited<ReturnType<typeof makeUser>>;
async function makeUser() {
  const db = await getDb();
  const base = emptyProfile();
  const profile = ProfileSchema.parse({ ...base, basics: { ...base.basics, firstName: "Maya", lastName: "Raman", email: "icims-owner@example.com", address: "500 Example Street", city: "Atlanta", region: "Georgia", country: "United States" } });
  const [u] = await db.insert(schema.users).values({ email: "icims-owner@example.com", passwordHash: "x", profile, families: [], onboarded: true, autopilot: autopilotSettings(undefined), resumeText: "" }).returning();
  return { ...u, profile: ProfileSchema.parse(u.profile), autopilot: autopilotSettings(u.autopilot) };
}
beforeAll(async () => { user = await makeUser(); });

describe("the stand-in model on iCIMS's profile (IDEMIA, 8 Nov 2026)", () => {
  it("gives Home as the Type of the candidate's own address, and leaves a Type it cannot place", async () => {
    const record = await recordFor(user.id, user.profile);
    const fields = [
      { uid: "addrType", label: "Type", kind: "select", required: true, status: "unanswered", options: ["", "Home", "Other"] },
      { uid: "odd", label: "Type", kind: "select", required: true, status: "unanswered", options: ["", "Permanent", "Temporary"] },
    ];
    const out = await agentStep(user, { job: { title: "Product Manager III", company: "IDEMIA" }, observation: { url: "https://uscareers-idemia.icims.com/jobs/8722/product-manager-iii/candidate", step: null, fields } }, { provider: mockModel(), preset: "mock", record });
    const by = Object.fromEntries(out.actions.map((a) => [a.uid, a]));
    expect(by.addrType).toMatchObject({ tool: "fill", value: "Home" });
    expect(by.odd?.tool).not.toBe("fill");
  });
});
