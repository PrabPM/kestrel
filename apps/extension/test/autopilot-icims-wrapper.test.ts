// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";
import { URL, WRAPPER, contactValues } from "./autopilot-icims-wrapper-site";

/**
 * CAPTRUST (8 Nov 2026): Autopilot took the employer's "Send Message" contact form, on the page around iCIMS's frame, for
 * the application, typed the candidate's name and email into it, and ended "Filled. Review it and submit" with only
 * "Send Message" to press. On iCIMS the frame holds the application: the page around it is never filled. When no frame
 * takes the run up, it ends as "no form" (as any page without one does).
 */
it("never fills the employer's own forms around iCIMS's frame", async () => {
  const run = await startRun({ url: URL, html: WRAPPER });
  const r = await run.result;
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "failed", stop: "no_form" });
  expect(contactValues(document)).toEqual([]);
}, 60_000);
