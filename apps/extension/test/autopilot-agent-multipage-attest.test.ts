// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";
import { WIZARD_HTML, WIZARD_URL, wizard } from "./autopilot-wizard-site";

/**
 * The same three steps, with an AI-use attestation beside Submit: neither the consent rule nor the agent ticks it, and the
 * run stops there for the candidate with the agent's answers in place (owner's rule: every consent but AI-use attestations).
 */
it("answers the questions but leaves the AI-use attestation, and stops before Submit", async () => {
  const { site, agent } = wizard({ attestation: true });
  const run = await startRun({ url: WIZARD_URL, html: WIZARD_HTML, site, agent });
  const r = await run.result;
  expect(run.agentCalls.map((c) => new URL(c.observation.url).pathname)).toEqual(["/apply/2", "/apply/2", "/apply/3", "/apply/3"]);
  const attest = run.agentCalls[2].observation.fields.find((f) => /certify/i.test(f.label));
  expect(attest).toMatchObject({ sensitive: true });
  expect(attest?.consent).toBeFalsy();
  expect((document.getElementById("attest") as HTMLInputElement).checked).toBe(false);
  expect((document.getElementById("cards") as HTMLSelectElement).value).toBe("Yes");
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "needs_you", stop: "blockers" });
  expect(r.reason).toMatch(/certify/i);
}, 60_000);
