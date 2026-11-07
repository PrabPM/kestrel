import { describe, expect, it } from "vitest";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";
const { lease, release, readState, writeState } = await import("@/lib/lease");

describe("leases between servers", () => {
  it("one holder at a time; renewable by its holder; free once released or lapsed", async () => {
    expect(await lease("job", 60_000, "a")).toBe(true);
    expect(await lease("job", 60_000, "b")).toBe(false);
    expect(await lease("job", 60_000, "a")).toBe(true);
    await release("job", "b"); // not b's to release
    expect(await lease("job", 60_000, "b")).toBe(false);
    await release("job", "a");
    expect(await lease("job", 1, "b")).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
    expect(await lease("job", 60_000, "c")).toBe(true); // b's lapsed
  });
  it("keeps shared state", async () => {
    await writeState("x", { running: true, done: 3 });
    expect((await readState<{ done: number }>("x"))!.value.done).toBe(3);
  });
});
