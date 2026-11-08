// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";
import { INVISIBLE, URL, icims, profilePage } from "./autopilot-icims-site";

/**
 * Intercontinental Exchange (8 Nov 2026), with the invisible hCaptcha iCIMS uses elsewhere: "Submit Profile" is a step
 * (iCIMS's questions, EEO and the application's own Submit come after it), pressed once; the puzzle the check then raises
 * is the candidate's, and the run says so.
 */
it("presses iCIMS's Submit Profile once and stops at the CAPTCHA it raises", async () => {
  const ice = icims(true);
  const run = await startRun({ url: URL, html: profilePage(INVISIBLE), site: ice.site });
  const r = await run.result;
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "needs_you", stop: "captcha" });
  expect(r.reason).toMatch(/CAPTCHA/);
  expect(ice.pressed.submit).toBe(1);
}, 60_000);
