// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";
import { WIZARD_HTML, WIZARD_URL, wizard } from "./autopilot-wizard-site";

/**
 * The agent across a three-step application (agent, 9 Nov 2026): called only on the steps with questions it may answer,
 * shown what earlier steps were answered with, and its answers saved before the page is left (they had been saved only
 * from the page Submit was pressed on). The run reaches the confirmation.
 */
it("answers each step's questions, carries earlier answers forward, and submits", async () => {
  const { site, agent } = wizard({ attestation: false });
  const run = await startRun({ url: WIZARD_URL, html: WIZARD_HTML, site, agent });
  const r = await run.result;
  // The harness's handshake on each page: its answers (done false), then the page after them, where it finishes.
  expect(run.agentCalls.map((c) => new URL(c.observation.url).pathname)).toEqual(["/apply/2", "/apply/2", "/apply/3", "/apply/3"]);
  expect(run.agentCalls.map((c) => [c.session ?? null, c.results?.length ?? 0])).toEqual([[null, 0], ["s1", 1], [null, 0], ["s2", 1]]);
  expect(run.agentCalls[1].results).toEqual([expect.objectContaining({ ok: true })]);
  const third = run.agentCalls[2];
  expect(third.observation.earlier).toEqual(expect.arrayContaining([
    { label: "First name", value: "Maya" },
    { label: "Why do you want to work on Acme's payments team?", value: expect.stringMatching(/^Acme's payments team/) },
  ]));
  // Step 2's answer was saved as the agent's before step 3 was asked about.
  const step2 = run.saved.find((s) => s.payload.items.some((i) => /why do you want/i.test(i.question)));
  expect(step2).toMatchObject({ afterAgentCalls: 2 });
  expect(step2!.payload.items.find((i) => /why do you want/i.test(i.question))).toMatchObject({ source: "ai_accepted" });
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "submitted", stop: "submitted" });
}, 60_000);
