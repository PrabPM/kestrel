// @vitest-environment jsdom
import { expect, it } from "vitest";
import { normalizeQuestion, type SavedAnswer } from "@kestrel/shared";
import { startRun } from "./autopilot-harness";
import { answers } from "./profile";

/**
 * An answer the agent wrote on an earlier form, entered again from memory by the filler, is saved as the agent's
 * (ai_accepted), not as the candidate's own words (review, 9 Nov 2026): saved as "user", it would let the agent repeat it
 * for questions only the candidate answers. The candidate's own saved answer stays theirs.
 */
const URL = "https://careers.acme.example/jobs/5/apply";
const FORM = `<head><title>Acme - Senior Product Manager</title></head><body><form id="app">
  <div><label for="first">First name</label><input type="text" id="first" name="first" required></div>
  <div><label for="email">Email</label><input type="email" id="email" name="email" required></div>
  <div><label for="size">What size of team do you prefer working in?</label>
    <select id="size" name="size" required><option value="">Select…</option><option>Small</option><option>Medium</option><option>Large</option></select></div>
  <div><label for="team">Which team would you most like to join?</label>
    <select id="team" name="team" required><option value="">Select…</option><option>Payments</option><option>Risk</option></select></div>
  <button type="button" id="submit">Submit application</button>
</form></body>`;
const saved = (id: string, question: string, answer: string, source: SavedAnswer["source"]): SavedAnswer => ({ id, question, normalized: normalizeQuestion(question), answer, kind: "choice", source });

it("saves a memory fill of the agent's answer as the agent's, and the candidate's as theirs", async () => {
  const run = await startRun({
    url: URL, html: FORM,
    answers: [...answers, saved("ai1", "What size of team do you prefer working in?", "Small", "ai_accepted"), saved("u1", "Which team would you most like to join?", "Payments", "user")],
    site: (doc) => { doc.getElementById("submit")!.addEventListener("click", () => { doc.body.innerHTML = "<h1>Thank you for applying</h1><p>Your application has been submitted.</p>"; }); },
  });
  const r = await run.result;
  expect(r.state).toBe("submitted");
  const items = run.saved.flatMap((s) => s.payload.items);
  expect(items.length).toBeGreaterThan(0);
  for (const i of items.filter((x) => /size of team/i.test(x.question))) expect(i).toMatchObject({ answer: "Small", source: "ai_accepted" });
  for (const i of items.filter((x) => /which team/i.test(x.question))) expect(i).toMatchObject({ answer: "Payments", source: "user" });
  expect(items.some((x) => /which team/i.test(x.question))).toBe(true);
}, 60_000);
