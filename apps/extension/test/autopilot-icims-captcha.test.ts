// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";
import { CHECKBOX, URL, icims, profilePage } from "./autopilot-icims-site";

/**
 * Intercontinental Exchange, twice (8 Nov 2026): the profile filled, then "Filled. Review it and submit" (no button found),
 * though the page showed "Submit Profile" and an hCaptcha. With hCaptcha's tick box on the page, the run now stops and
 * says CAPTCHA: ticking it is the candidate's, and Kestrel presses nothing.
 */
it("stops at hCaptcha's tick box and says CAPTCHA, pressing nothing", async () => {
  const ice = icims(false);
  const run = await startRun({ url: URL, html: profilePage(CHECKBOX), site: ice.site });
  const r = await run.result;
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "needs_you", stop: "captcha" });
  expect(r.reason).toMatch(/CAPTCHA/);
  expect(ice.pressed.submit).toBe(0);
  expect(r.pressedAt).toBeUndefined();
}, 60_000);
