// @vitest-environment jsdom
import { expect, it } from "vitest";
import { startRun } from "./autopilot-harness";

/**
 * iCIMS's "Submit Profile" posts the profile and loads the application's next page ("The application will not be processed
 * until it is complete", ICE's login page). That page is a page of its own, with a Submit of its own: Autopilot carries on
 * there and presses it, once. Only the same Submit on the same page is never pressed again.
 */
const URL = "https://careers-ice.icims.com/jobs/13641/senior-manager%2c-product-management/questions?in_iframe=1";
const QUESTIONS = `<head><title>Questions | Intercontinental Exchange, Inc</title></head><body class="iCIMS_chrome">
  <form id="qf" class="iCIMS_Forms" method="post">
    <label for="q_first">First Name</label><input type="text" id="q_first" name="q_first">
    <label for="q_last">Last Name</label><input type="text" id="q_last" name="q_last">
    <label for="q_email">Email</label><input type="email" id="q_email" name="q_email">
    <input type="submit" value="Submit" class="iCIMS_PrimaryButton" id="qSubmit">
  </form></body>`;

it("carries on after Submit Profile and presses the next page's own Submit", async () => {
  let pressed = 0;
  const run = await startRun({
    url: URL, html: QUESTIONS,
    session: {
      "kestrel:ap-submitted": "run-1",
      "kestrel:ap-press": JSON.stringify({ run: "run-1", at: Date.now() - 90_000, path: "/jobs/13641/senior-manager%2c-product-management/candidate", label: "Submit Profile" }),
    },
    site: (doc) => {
      doc.addEventListener("submit", (e) => e.preventDefault(), true);
      doc.getElementById("qSubmit")!.addEventListener("click", () => {
        pressed++;
        setTimeout(() => { doc.body.innerHTML = "<h1>Thank you for applying!</h1><p>Your application has been received.</p>"; }, 40);
      });
    },
  });
  const r = await run.result;
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "submitted", stop: "submitted" });
  expect(pressed).toBe(1);
}, 60_000);
