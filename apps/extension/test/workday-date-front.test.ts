import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { inFront, type Front } from "../src/content/front";
import { workdayDateToType } from "../src/engine/workday";

/**
 * Recar's Self Identify (Workday, 8 Nov 2026): its signature "Date" was typed in a background tab. Workday takes a date only
 * when focus leaves its box, focus does not move in a tab Chrome is not drawing, and the step was refused twice with "The
 * field Date is required and must have a value." A step with a date to type is now filled with the tab in front.
 */
const page = (month = "", day = "", year = "") => new JSDOM(`<!doctype html><body><div data-automation-id="applyFlowSelfIdentifyPage">
  <div data-automation-id="formField-name"><label for="n">Name</label><input id="n" value=""></div>
  <div data-automation-id="formField-dateSignedOn"><label>Date</label><div data-automation-id="dateInputWrapper">
    <input data-automation-id="dateSectionMonth-input" aria-label="Month" value="${month}">
    <input data-automation-id="dateSectionDay-input" aria-label="Day" value="${day}">
    <input data-automation-id="dateSectionYear-input" aria-label="Year" value="${year}">
  </div></div>
</div></body>`, { url: "https://recar.wd1.myworkdayjobs.com/en-US/careers/job/x/apply/applyManually", pretendToBeVisual: true }).window.document;

/** Autopilot's tab: hidden until brought forward, and drawn then only if its window is on screen. */
function tab(window: "on screen" | "covered", grants = true) {
  let vis: "hidden" | "visible" = "hidden";
  const asked: boolean[] = [];
  const front: Front = {
    ask: async (on) => { asked.push(on); if (!grants) return false; vis = on && window === "on screen" ? "visible" : "hidden"; return true; },
    hidden: () => vis === "hidden",
  };
  return { front, asked, seen: () => vis };
}

describe("a Workday date to type", () => {
  it("is found on a step whose date is empty, or whose typed date was refused", () => {
    expect(workdayDateToType(page())).toBe(true);
    expect(workdayDateToType(page("11", "8", "2026"))).toBe(false);
    expect(workdayDateToType(page("11", "8", "2026"), true)).toBe(true);
    const none = new JSDOM(`<!doctype html><body><input id="n"></body>`).window.document;
    expect(workdayDateToType(none, true)).toBe(false);
  });

  it("is typed with the tab in front, and the window is given back", async () => {
    const t = tab("on screen");
    const during = await inFront(t.front, async () => t.seen());
    expect(during).toBe("visible");
    expect(t.asked).toEqual([true, false]);
    expect(t.seen()).toBe("hidden");
  });

  it("is still typed, and the window still given back, when Chrome's window is covered or the tab cannot come forward", async () => {
    const covered = tab("covered");
    expect(await inFront(covered.front, async () => "typed")).toBe("typed");
    expect(covered.asked).toEqual([true, false]);
    const refused = tab("on screen", false);
    expect(await inFront(refused.front, async () => "typed")).toBe("typed");
    expect(refused.asked).toEqual([true]);
  });

  it("gives the window back even when the typing fails", async () => {
    const t = tab("on screen");
    await expect(inFront(t.front, async () => { throw new Error("gone"); })).rejects.toThrow("gone");
    expect(t.asked).toEqual([true, false]);
  });
});
