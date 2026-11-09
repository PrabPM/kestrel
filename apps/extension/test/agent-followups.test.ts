// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";

/**
 * The agent's answer opens a follow-up ("Other" → "If Other, which product?"), and says it is done in the same breath. The
 * page ended there: the follow-up was never shown to it, and the run stopped before Submit with the new box empty (agent,
 * 9 Nov 2026). The follow-up is now read (the filler first), and what is still open goes back to the agent.
 */
const URL = "https://careers.acme.example/jobs/123/apply";
const FORM = `<head><title>Acme - Senior Product Manager</title></head><body><form id="app">
  <div><label for="first">First name</label><input type="text" id="first" name="first" required></div>
  <div><label for="email">Email</label><input type="email" id="email" name="email" required></div>
  <div><label for="product">Which of our products have you used?</label>
    <select id="product" name="product" required><option value="">Select…</option><option>Acme Pay</option><option>Acme Cards</option><option>Other</option></select></div>
  <div id="more"></div>
  <button type="button" id="submit">Submit application</button>
</form></body>`;

it("shows the agent the follow-up its answer opened, and submits once it is answered", async () => {
  const run = await startRun({
    url: URL, html: FORM,
    site: (doc) => {
      doc.getElementById("product")!.addEventListener("change", (e) => {
        if ((e.target as HTMLSelectElement).value === "Other" && !doc.getElementById("which")) {
          doc.getElementById("more")!.innerHTML = `<label for="which">If Other, which product?</label><input type="text" id="which" name="which" required>`;
        }
      });
      doc.getElementById("submit")!.addEventListener("click", () => { doc.body.innerHTML = "<h1>Thank you for applying to Acme</h1>"; });
    },
    agent: (req, n) => {
      const uid = (label: RegExp) => req.observation.fields.find((f) => label.test(f.label))!.uid;
      if (n === 1) return { session: "s1", actions: [{ id: "a1", tool: "fill", uid: uid(/which of our products/i), value: "Other" }], done: true, summary: "Answered." };
      return { session: "s1", actions: [{ id: "a2", tool: "fill", uid: uid(/if other/i), value: "A competitor's wallet" }], done: true, summary: "Answered the follow-up." };
    },
  });
  const r = await run.result;
  expect(run.agentCalls).toHaveLength(2);
  const second = run.agentCalls[1];
  expect(second.session).toBe("s1");
  expect(second.results).toMatchObject([{ id: "a1", ok: true }]);
  expect(second.observation.fields.find((f) => /if other/i.test(f.label))).toMatchObject({ status: "unanswered", required: true });
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "submitted", stop: "submitted" });
}, 60_000);
