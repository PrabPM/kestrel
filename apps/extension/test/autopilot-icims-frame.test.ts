// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun, until } from "./autopilot-harness";
import { URL, WRAPPER, contactValues } from "./autopilot-icims-wrapper-site";

/**
 * The page around iCIMS's frame waits for the frame to take the run up, then asks whether the run is still open. A run
 * still open was ended there as "no form", even while the frame was signing in or filling (iCIMS's pages take minutes).
 * The frame, on the same site, has pressed the posting's Apply for this run (kestrel:ap-opened, in the tab's storage it
 * shares): the page around it now leaves the run to the frame.
 */
it("leaves the run to iCIMS's frame once the frame has opened the form", async () => {
  const run = await startRun({ url: URL, html: WRAPPER, session: { "kestrel:ap-opened": "run-1" } });
  // The wait (20 s for a form, 40 s for a frame) passes in virtual time; give it ample real time.
  await until(() => run.sent.filter((t) => t === "autopilot:hello").length >= 2, 15_000);
  await new Promise((r) => setTimeout(r, 500));
  expect(run.results).toEqual([]);
  expect(contactValues(document)).toEqual([]);
}, 60_000);
