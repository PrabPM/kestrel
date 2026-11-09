// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";

/**
 * Questions the record does not settle (a bond refused, past pay, accommodation): the agent is never asked them, so it never
 * leaves them, and the backup drafter (told to answer everything, for the owner) had been sent them, its guesses then
 * inserted and submitted (review, 9 Nov 2026). They are not drafted: the run stops for the candidate.
 */
const URL = "https://careers.frost.example/jobs/12/apply";
const FORM = `<head><title>Frost - Senior Product Manager</title></head><body><form id="app">
  <div><label for="first">First name</label><input type="text" id="first" name="first" required></div>
  <div><label for="email">Email</label><input type="email" id="email" name="email" required></div>
  <div><label for="bond">Have you ever been refused a bond by a previous employer?</label>
    <select id="bond" name="bond" required><option value="">Select…</option><option>Yes</option><option>No</option></select></div>
  <div><label for="pay">What is your most recent salary? (Base, Commission, and/or other wages)</label><input type="text" id="pay" name="pay" required></div>
  <div><label for="ess">Are you able to perform the essential functions of the job with or without reasonable accommodation?</label>
    <select id="ess" name="ess" required><option value="">Select…</option><option>Yes</option><option>No</option></select></div>
  <button type="button" id="submit">Submit application</button>
</form></body>`;

it("drafts no question only the candidate answers, and stops for them", async () => {
  let pressed = 0;
  const run = await startRun({
    url: URL, html: FORM,
    settings: { autoDraft: true },
    site: (doc) => { doc.getElementById("submit")!.addEventListener("click", () => { pressed++; }); },
    agent: () => ({ session: "s1", actions: [], done: true, summary: "Nothing to do." }),
  });
  const r = await run.result;
  // Nothing on the page is the agent's to answer.
  expect(run.agentCalls).toHaveLength(0);
  const drafted = run.drafts.flatMap((d) => d.questions.map((q) => q.label));
  expect(drafted.filter((l) => /bond|salary|essential functions/i.test(l))).toEqual([]);
  expect((document.getElementById("bond") as HTMLSelectElement).value).toBe("");
  expect((document.getElementById("pay") as HTMLInputElement).value).toBe("");
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "needs_you", stop: "blockers" });
  expect(pressed).toBe(0);
}, 60_000);
