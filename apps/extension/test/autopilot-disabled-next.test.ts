// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";

/**
 * A form that keeps Submit switched off until a question it does not mark required is answered (Rippling-style). The agent
 * had left it as optional, and the run stopped: "The form will not let Submit be pressed yet" (agent, 9 Nov 2026). The agent
 * is now told the button is off, once on the page, answers what the record settles, and the run goes on.
 */
const URL = "https://careers.acme.example/jobs/79/apply";
const FORM = `<head><title>Acme - Senior Product Manager</title></head><body><form id="app">
  <div><label for="first">First name</label><input type="text" id="first" name="first" required></div>
  <div><label for="last">Last name</label><input type="text" id="last" name="last" required></div>
  <div><label for="email">Email</label><input type="email" id="email" name="email" required></div>
  <div><label for="tool">Which payments tool have you used most?</label><input type="text" id="tool" name="tool"></div>
  <button type="button" id="submit" disabled>Submit application</button>
</form></body>`;

it("tells the agent the button is off, and submits once it has answered", async () => {
  const run = await startRun({
    url: URL, html: FORM,
    site: (doc) => {
      const tool = doc.getElementById("tool") as HTMLInputElement;
      const submit = doc.getElementById("submit") as HTMLButtonElement;
      const check = () => { submit.disabled = !tool.value.trim(); };
      tool.addEventListener("input", check);
      tool.addEventListener("change", check);
      submit.addEventListener("click", () => { doc.body.innerHTML = "<h1>Thank you for applying to Acme</h1>"; });
    },
    agent: (req) => {
      const f = req.observation.fields.find((x) => /payments tool/i.test(x.label))!;
      if (!req.observation.blocked) return { session: "s1", actions: [{ id: "l1", tool: "leave", uid: f.uid, reason: "Optional." }], done: true, summary: "Left an optional one." };
      return { session: "s1", actions: [{ id: "a1", tool: "fill", uid: f.uid, value: "Stripe Dashboard" }], done: true, summary: "Answered it." };
    },
  });
  const r = await run.result;
  const hinted = run.agentCalls.filter((c) => c.observation.blocked);
  expect(hinted).toHaveLength(1);
  expect(hinted[0].observation.blocked).toMatch(/Submit application.*switched off/);
  expect((document.body.textContent ?? "")).toMatch(/Thank you for applying/);
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "submitted", stop: "submitted" });
}, 60_000);
