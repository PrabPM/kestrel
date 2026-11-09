// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";
import { WIZARD_HTML, WIZARD_URL, wizard } from "./autopilot-wizard-site";

/** The same three steps with a server that answers a page and finishes in one reply: one call per page, and submitted. */
it("also goes through with a server that answers and finishes in one reply", async () => {
  const { site, agent } = wizard({ attestation: false, shape: "oneShot" });
  const run = await startRun({ url: WIZARD_URL, html: WIZARD_HTML, site, agent });
  const r = await run.result;
  expect(run.agentCalls.map((c) => new URL(c.observation.url).pathname)).toEqual(["/apply/2", "/apply/3"]);
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "submitted", stop: "submitted" });
}, 60_000);
