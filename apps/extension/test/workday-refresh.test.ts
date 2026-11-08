// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun, until } from "./autopilot-harness";
import { ASKS_REFRESH, URL } from "./workday-refresh-site";

/**
 * Right after signing in, Workday drew "Something went wrong. Please refresh the page" where My Information belongs, and
 * 38 runs stopped as "The step did not finish loading" (round 4, 8 Nov 2026). The page reloaded drew its step at once:
 * the run now reloads it, as Workday asks, and carries on there.
 */
it("reloads a Workday step that asks to be refreshed, instead of stopping", async () => {
  const run = await startRun({ url: URL, html: ASKS_REFRESH });
  expect(await until(() => sessionStorage.getItem("kestrel:ap-reloads") !== null, 20_000)).toBe(true);
  expect(JSON.parse(sessionStorage.getItem("kestrel:ap-reloads")!)).toEqual({ mark: "run-1", n: 1 });
  await new Promise((r) => setTimeout(r, 300));
  expect(run.results).toEqual([]);
}, 60_000);
