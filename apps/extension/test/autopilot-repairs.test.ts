// @vitest-environment jsdom
import { expect, it } from "vitest";
import { boxed, startRun } from "./autopilot-harness";

/**
 * A three-step application whose every button is refused once ("Please review your answers") and taken on the second
 * press. One repair per run let the refusal on step 1 use it up, and the run stopped at step 2's refusal with "The form
 * reported…" (agent, 9 Nov 2026). Repairs are now counted per page (two) and per run (four).
 */
const URL = "https://careers.acme.example/apply/1";
const STEPS = [
  `<h2>Step 1 of 3: About you</h2>
   <div><label for="first">First name</label><input type="text" id="first" name="first" required></div>
   <div><label for="last">Last name</label><input type="text" id="last" name="last" required></div>
   <div><label for="email">Email</label><input type="email" id="email" name="email" required></div>
   <button type="button" class="go">Next</button>`,
  `<h2>Step 2 of 3: Contact</h2>
   <div><label for="phone">Phone</label><input type="tel" id="phone" name="phone" required></div>
   <button type="button" class="go">Next</button>`,
  `<h2>Step 3 of 3: Review</h2>
   <div><label for="city">City</label><input type="text" id="city" name="city" required></div>
   <button type="button" class="go">Submit application</button>`,
];

it("repairs a refusal on every step and reaches the confirmation", async () => {
  const refusals: number[] = [];
  let at = 0;
  const refused = new Set<number>();
  const run = await startRun({
    url: URL, html: `<head><title>Acme - Senior Product Manager</title></head><body><form id="app"></form><div id="msg"></div></body>`,
    site: (doc) => {
      const draw = () => { doc.getElementById("app")!.innerHTML = STEPS[at]; doc.getElementById("msg")!.innerHTML = ""; };
      draw();
      doc.addEventListener("click", (e) => {
        if (!(e.target as HTMLElement).classList?.contains("go")) return;
        if (!refused.has(at)) {
          refused.add(at);
          refusals.push(at + 1);
          doc.getElementById("msg")!.innerHTML = `<div role="alert">Please review your answers before continuing.</div>`;
          boxed(doc.querySelector("[role=alert]")!, 300, 20);
          return;
        }
        if (at === 2) { doc.body.innerHTML = "<h1>Thank you for applying to Acme</h1><p>Your application has been submitted.</p>"; return; }
        at++;
        history.pushState({}, "", `/apply/${at + 1}`);
        draw();
      });
    },
  });
  const r = await run.result;
  expect(refusals).toEqual([1, 2, 3]);
  expect({ state: r.state, stop: r.stop, reason: r.reason }).toEqual({ state: "submitted", stop: "submitted", reason: "" });
}, 60_000);
