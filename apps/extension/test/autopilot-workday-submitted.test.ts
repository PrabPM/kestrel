// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";
import { CONGRATULATIONS, HOME, MY_INFORMATION, URL, workday } from "./autopilot-workday-site";

/**
 * Tempus (8 Nov 2026): Autopilot pressed Workday's Submit and the run ended "Filled. Review it and submit" on the careers
 * home page, with a "Close" button on screen. That is where Workday puts its "Congratulations!" dialog: the application
 * had gone. The run is now recorded as submitted, and Submit is pressed once.
 */
it("reads Workday's Congratulations dialog after Submit as the application sent", async () => {
  const wd = workday(`${HOME}${CONGRATULATIONS}`, "Congratulations - Tempus Careers");
  const run = await startRun({ url: URL, html: MY_INFORMATION, site: wd.site });
  const r = await run.result;
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "submitted", stop: "submitted" });
  expect(r.steps).toBe(1);
  expect(wd.pressed.submit).toBe(1);
  expect(run.sent.filter((t) => t === "autopilot:pressed")).toHaveLength(1);
}, 60_000);
