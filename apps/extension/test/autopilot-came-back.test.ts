// @vitest-environment jsdom
import { expect, it } from "vitest";
import { boxed, startRun } from "./autopilot-harness";

/**
 * A form that posts loads a new page after Submit. When that page is the same form again, with the same Submit, Autopilot
 * used to fill it and press Submit a second time: an application that may already have gone would be sent twice. It now
 * stops, with what the form says, and presses nothing. (Lever posts its form; Zoox is one of the 7 runs held as possible
 * duplicates, 8 Nov 2026.)
 */
const URL = "https://jobs.lever.co/zoox/4fcf2e08-0703-4246-a8f7-064cc221be3f/apply";
const FORM = `<head><title>Zoox - Manager, Technical Product Management</title></head><body class="application">
  <div class="error-message" role="alert">There was an error submitting your application. Please check the form and try again.</div>
  <form id="application-form" enctype="multipart/form-data" method="POST">
    <label for="name">Full name</label><input type="text" id="name" name="name">
    <label for="email">Email</label><input type="email" id="email" name="email">
    <label for="phone">Phone</label><input type="text" id="phone" name="phone">
    <button id="btn-submit" type="button" class="postings-btn template-btn-submit">Submit application</button>
  </form></body>`;

it("does not press a Submit again on the page that came back after it", async () => {
  let pressed = 0;
  const run = await startRun({
    url: URL, html: FORM,
    session: {
      "kestrel:ap-submitted": "run-1",
      "kestrel:ap-press": JSON.stringify({ run: "run-1", at: Date.now() - 60_000, path: new globalThis.URL(URL).pathname, label: "Submit application" }),
    },
    site: (doc) => {
      boxed(doc.querySelector("[role='alert']")!, 600, 40);
      doc.getElementById("btn-submit")!.addEventListener("click", () => { pressed++; });
    },
  });
  const r = await run.result;
  expect({ state: r.state, stop: r.stop }).toEqual({ state: "needs_you", stop: "errors_after_submit" });
  expect(r.reason).toMatch(/There was an error submitting your application/);
  expect(pressed).toBe(0);
  expect(r.pressedAt).toBeTypeOf("number");
}, 60_000);
