// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";
import { MY_INFORMATION, URL, workday } from "./autopilot-workday-site";

/**
 * After Submit the page left the form, and nothing on the new page reads as a confirmation; something on it reads as
 * an alert. Tempus's run took such an alert ("Search for Jobs page is loaded") for the form refusing, filled the home
 * page "again", and ended "Filled. Review it and submit" (8 Nov 2026): a run anyone would try again, for an application
 * that had gone. Such a run now ends "no confirmation" (held for the candidate to check), and Submit is pressed once.
 */
it("never reports a pressed Submit as 'filled, ready' once the page has left the form", async () => {
  const home = `<header data-automation-id="header"><button data-automation-id="utilityButtonSignIn">Sign In</button></header>
    <div role="alert">We use cookies to improve your experience on our site.</div>
    <main><h2>Introduce Yourself</h2><form><label for="q">Search for jobs or keywords</label><input id="q" type="search"></form><button>Read More</button></main>`;
  const wd = workday(home, "Careers");
  const run = await startRun({ url: URL, html: MY_INFORMATION, site: wd.site });
  const r = await run.result;
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "needs_you", stop: "no_confirmation" });
  expect(r.reason).toMatch(/Submit was pressed/);
  expect(r.pressedAt).toBeTypeOf("number");
  expect(wd.pressed.submit).toBe(1);
}, 60_000);
