// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";

/**
 * Makai Labs (Ashby, UAT 30 Oct 2026): a tick box that says only "I acknowledge and understand the above", under a statement
 * forbidding AI-written answers. The filler left it to the candidate, but reported it as an acknowledgement, and Autopilot's
 * consent rule then ticked every open acknowledgement: the promise was made for the candidate before any agent ran.
 */
const URL = "https://jobs.ashbyhq.com/makai/1f2e3d4c/application";
const FORM = `<head><title>Makai Labs - Product Manager</title></head><body><form>
  <div><label for="name">Full name</label><input type="text" id="name" name="name" required></div>
  <div><label for="email">Email</label><input type="email" id="email" name="email" required></div>
  <div class="q"><p>We read every answer carefully. Please do not use ChatGPT or any other AI tools to write your responses.</p>
    <label><input type="checkbox" name="ack" required> I acknowledge and understand the above</label></div>
  <div class="q"><label><input type="checkbox" name="privacy" required> I have read the privacy notice</label></div>
  <button type="button" id="submit">Submit Application</button>
</form></body>`;

it("never ticks an AI-use attestation under the consent rule, and stops for the candidate", async () => {
  let pressed = 0;
  const run = await startRun({ url: URL, html: FORM, site: (doc) => { doc.getElementById("submit")!.addEventListener("click", () => { pressed++; }); } });
  const r = await run.result;
  expect((document.querySelector("input[name=ack]") as HTMLInputElement).checked).toBe(false);
  expect((document.querySelector("input[name=privacy]") as HTMLInputElement).checked).toBe(true);
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "needs_you", stop: "blockers" });
  expect(r.reason).toContain("I acknowledge and understand the above");
  expect(pressed).toBe(0);
}, 60_000);
