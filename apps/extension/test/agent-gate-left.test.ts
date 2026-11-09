// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";

/**
 * The agent leaves an employer question for the candidate ("the record does not settle it"). Its leave was then drafted
 * over by the backup drafter, with the cover letter beside it (agent, 9 Nov 2026). A leave is a decision: the drafter
 * skips it, a cover letter is never drafted in Autopilot, and the run stops for the candidate after one call.
 */
const URL = "https://careers.acme.example/jobs/78/apply";
const FORM = `<head><title>Acme - Senior Product Manager</title></head><body><form id="app">
  <div><label for="first">First name</label><input type="text" id="first" name="first" required></div>
  <div><label for="email">Email</label><input type="email" id="email" name="email" required></div>
  <div><label for="socure">Which Socure product would you most like to work on, and why?</label><textarea id="socure" name="socure" required></textarea></div>
  <div><label for="cover">Cover Letter</label><textarea id="cover" name="cover"></textarea></div>
  <button type="button" id="submit">Submit application</button>
</form></body>`;

it("calls the agent once, keeps its leave, and drafts neither the left question nor a cover letter", async () => {
  let pressed = 0;
  const run = await startRun({
    url: URL, html: FORM,
    settings: { autoDraft: true },
    site: (doc) => { doc.getElementById("submit")!.addEventListener("click", () => { pressed++; }); },
    agent: (req) => {
      const f = req.observation.fields.find((x) => /socure/i.test(x.label))!;
      return { session: "s1", actions: [{ id: "a1", tool: "leave", uid: f.uid, reason: "Your record does not say which product you would pick." }], done: true, summary: "Left one for you." };
    },
  });
  const r = await run.result;
  expect(run.agentCalls).toHaveLength(1);
  // The cover letter was not put to the model either.
  expect(run.agentCalls[0].observation.fields.find((f) => /cover letter/i.test(f.label))?.status).not.toBe("filled");
  const drafted = run.drafts.flatMap((d) => d.questions.map((q) => q.label));
  expect(drafted.filter((l) => /socure|cover letter/i.test(l))).toEqual([]);
  expect((document.getElementById("socure") as HTMLTextAreaElement).value).toBe("");
  expect((document.getElementById("cover") as HTMLTextAreaElement).value).toBe("");
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "needs_you", stop: "blockers" });
  expect(r.reason).toMatch(/socure/i);
  expect(pressed).toBe(0);
}, 60_000);
