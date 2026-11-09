import type { AgentScript } from "./autopilot-harness";

/**
 * A three-step application on one page (each step at its own address, as single-page sites keep them): the candidate's
 * details, an employer question, then a second employer question with, optionally, an AI-use attestation, and Submit.
 */
export const WIZARD_URL = "https://careers.acme.example/apply/1";
export const WIZARD_HTML = `<head><title>Acme - Senior Product Manager</title></head><body><form id="app"></form></body>`;

export function wizard(opts: { attestation: boolean }) {
  const steps = [
    `<h2>Step 1 of 3: About you</h2>
     <div><label for="first">First name</label><input type="text" id="first" name="first" required></div>
     <div><label for="last">Last name</label><input type="text" id="last" name="last" required></div>
     <div><label for="email">Email</label><input type="email" id="email" name="email" required></div>
     <button type="button" class="go">Next</button>`,
    `<h2>Step 2 of 3: Questions</h2>
     <div><label for="why">Why do you want to work on Acme's payments team?</label><textarea id="why" name="why" required></textarea></div>
     <button type="button" class="go">Next</button>`,
    `<h2>Step 3 of 3: More questions</h2>
     <div><label for="cards">Have you worked on card issuing or acquiring?</label>
       <select id="cards" name="cards" required><option value="">Select…</option><option>Yes</option><option>No</option></select></div>
     ${opts.attestation ? `<div><label><input type="checkbox" id="attest" name="attest" required> I certify that I did not use AI tools to write any part of this application</label></div>` : ""}
     <button type="button" class="go">Submit application</button>`,
  ];
  let at = 0;
  const site = (doc: Document) => {
    const draw = () => { doc.getElementById("app")!.innerHTML = steps[at]; };
    draw();
    doc.addEventListener("click", (e) => {
      if (!(e.target as HTMLElement).classList?.contains("go")) return;
      if (at === 2) { doc.body.innerHTML = "<h1>Thank you for applying to Acme</h1><p>Your application has been submitted.</p>"; return; }
      at++;
      history.pushState({}, "", `/apply/${at + 1}`);
      draw();
    });
  };
  const agent: AgentScript = (req) => {
    const open = req.observation.fields.filter((f) => !f.sensitive && (f.status === "unanswered" || f.status === "failed"));
    const actions = open.flatMap((f, n) => {
      if (/why do you want/i.test(f.label)) return [{ id: `w${n}`, tool: "fill" as const, uid: f.uid, value: "Acme's payments team works on the problems I spent six years on at Paytm." }];
      if (/card issuing/i.test(f.label)) return [{ id: `c${n}`, tool: "fill" as const, uid: f.uid, value: "Yes" }];
      return [];
    });
    return { session: "s1", actions, done: true, summary: `Answered ${actions.length}.` };
  };
  return { site, agent };
}
