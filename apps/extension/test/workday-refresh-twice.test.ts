// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";
import { ASKS_REFRESH, URL } from "./workday-refresh-site";

/** Reloaded twice already in this run, and Workday still asks: the run stops, and says what Workday said. */
it("stops naming Workday's error once two reloads have not helped", async () => {
  const run = await startRun({ url: URL, html: ASKS_REFRESH, session: { "kestrel:ap-reloads": JSON.stringify({ mark: "run-1", n: 2 }) } });
  const r = await run.result;
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "needs_you", stop: "stuck" });
  expect(r.reason).toMatch(/Something went wrong\. Please refresh the page/);
  expect(r.reason).toMatch(/after two reloads/);
}, 60_000);
