import { describe, expect, it } from "vitest";
import { panelCounts } from "../src/content/counts";

const item = (status: string, required: boolean) => ({ uid: String(Math.random()), label: "q", key: "custom", kind: "text", required, sensitive: false, status }) as never;

describe("the panel's counts", () => {
  it("counts a required question left empty or only suggested as 'need you' (Outset, Tailscale, UAT 30 Oct 2026)", () => {
    const items = [item("filled", true), item("unanswered", true), item("suggested", true), item("unanswered", false), item("needs_you", true)];
    const stats = { total: 5, filled: 1, kept: 0, needsYou: 1, suggested: 1, unanswered: 2, failed: 0 };
    expect(panelCounts({ stats, items })).toEqual({ filled: 1, needYou: 3, review: 1, failed: 0 });
  });
});
