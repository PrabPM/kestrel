// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";

/**
 * The agent was called for a page whose only open items were a self-identification question the candidate's record does
 * not settle and an optional second address line (agent, 9 Nov 2026): one paid call to be told "leave both", and its leaves
 * then let the backup drafter write into the address line. Neither is the model's to answer: the run now stops for the
 * candidate without calling it.
 */
const URL = "https://careers.acme.example/jobs/77/apply";
const FORM = `<head><title>Acme - Senior Product Manager</title></head><body><form id="app">
  <div><label for="first">First name</label><input type="text" id="first" name="first" required></div>
  <div><label for="email">Email</label><input type="email" id="email" name="email" required></div>
  <div><label for="addr2">Address Line 2</label><input type="text" id="addr2" name="addr2"></div>
  <div><label for="trans">Do you identify as transgender?</label>
    <select id="trans" name="trans" required><option value="">Select…</option><option>Yes</option><option>No</option><option>I prefer not to say</option></select></div>
  <button type="button" id="submit">Submit application</button>
</form></body>`;

it("does not call the agent for what is the candidate's alone, and stops for them", async () => {
  let pressed = 0;
  const run = await startRun({
    url: URL, html: FORM,
    settings: { autoDraft: true },
    site: (doc) => { doc.getElementById("submit")!.addEventListener("click", () => { pressed++; }); },
    agent: () => ({ session: "s1", actions: [], done: true, summary: "Nothing for me." }),
  });
  const r = await run.result;
  expect(run.agentCalls).toHaveLength(0);
  expect(run.sent).not.toContain("agent:step");
  expect((document.getElementById("addr2") as HTMLInputElement).value).toBe("");
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "needs_you", stop: "blockers" });
  expect(r.reason).toMatch(/transgender/i);
  expect(pressed).toBe(0);
}, 60_000);
