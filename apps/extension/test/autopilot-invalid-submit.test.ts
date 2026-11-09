// @vitest-environment jsdom
import { expect, it } from "vitest";
import { boxed, startRun } from "./autopilot-harness";

/**
 * Greenhouse refuses a Submit by marking the field invalid (aria-invalid, with its message under it) and saying nothing in
 * an alert. Autopilot saw no error, waited 30 s for a confirmation, and stopped with "no confirmation appeared" (agent,
 * 9 Nov 2026). A field newly marked invalid is now the form's refusal: the agent is shown the field's own message, answers
 * again, and the run submits.
 */
const URL = "https://job-boards.greenhouse.io/acme/jobs/4012345";
const FORM = `<head><title>Job Application for Senior Product Manager at Acme</title></head><body><form id="application-form">
  <div><label for="first_name">First Name</label><input type="text" id="first_name" name="first_name" required></div>
  <div><label for="last_name">Last Name</label><input type="text" id="last_name" name="last_name" required></div>
  <div><label for="email">Email</label><input type="email" id="email" name="email" required></div>
  <div><label for="question_1">Tell us about a payments product you shipped</label>
    <textarea id="question_1" name="question_1" required aria-describedby="question_1-error"></textarea>
    <p id="question_1-error" class="helper-text"></p></div>
  <button type="button" id="submit">Submit application</button>
</form></body>`;

it("reads a field marked invalid at Submit as the form's refusal, and repairs it with the agent", async () => {
  const run = await startRun({
    url: URL, html: FORM,
    site: (doc) => {
      const q = doc.getElementById("question_1") as HTMLTextAreaElement;
      boxed(q, 400, 80);
      boxed(doc.getElementById("question_1-error")!, 400, 20);
      doc.getElementById("submit")!.addEventListener("click", () => {
        if (q.value.trim().length < 40) {
          q.setAttribute("aria-invalid", "true");
          doc.getElementById("question_1-error")!.textContent = "Please write at least 40 characters.";
          return;
        }
        doc.body.innerHTML = "<h1>Thank you for applying.</h1><p>Your application has been submitted.</p>";
      });
    },
    agent: (req) => {
      const f = req.observation.fields.find((x) => /payments product/i.test(x.label))!;
      if (!f.error) return { session: "s1", actions: [{ id: "a1", tool: "fill", uid: f.uid, value: "Paytm UPI." }], done: true };
      return { session: "s1", actions: [{ id: "a2", tool: "fill", uid: f.uid, value: "Paytm's UPI checkout, which I led from discovery to launch in 2021." }], done: true };
    },
  });
  const r = await run.result;
  const repair = run.agentCalls.find((c) => c.observation.fields.some((f) => f.error));
  expect(repair, "the agent was shown the refusal").toBeTruthy();
  expect(repair!.observation.errors).toMatch(/Not accepted: Tell us about a payments product/);
  expect(repair!.observation.fields.find((f) => /payments product/i.test(f.label))).toMatchObject({ status: "kept", value: "Paytm UPI.", error: expect.stringMatching(/at least 40 characters/) });
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "submitted", stop: "submitted" });
}, 60_000);
