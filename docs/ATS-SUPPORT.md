# ATS support — what is verified, and how

Last run: 2026-10-09. "Filled" means written **and read back** from the page. All runs use a fictional candidate.

| ATS | Tier | Evidence | Result |
|---|---|---|---|
| **Workday** | Modeled | Real Chromium + the built extension, on the behavioural simulator (`apps/web/public/practice/workday.html`) served under a `*.myworkdayjobs.com` URL. `npm run test:e2e`. | All checks pass across 5 wizard steps, including a "strict" pass where synthetic events are ignored and the page-world bridge must be used. |
| **Greenhouse** | Verified | Fixture cut from a real form (unit test) **and** a live `job-boards.greenhouse.io` posting with its real JavaScript, all non-GET requests aborted. | 21 of 24 fields filled, 0 failed, ~5 s. The rest: one essay (offered from memory), two voluntary/identity questions left to the candidate. |
| **Lever** | Verified | Real-markup fixture + live `jobs.lever.co` posting, writes aborted. | 13 of 22 filled, 0 failed. The rest: essays, a language checklist, citizenship and consent questions (never filled). |
| **Ashby** | Verified | Rendered-DOM fixture + live `jobs.ashbyhq.com` posting (its read-only GraphQL queries allowed, everything else aborted). | 7 of 14 filled, 0 failed. The rest are employer essays. |
| **Workable** | General engine | Rendered-DOM fixture + live `apply.workable.com` posting, without the resume upload. | 9 of 17 filled, 0 failed. |
| SmartRecruiters, iCIMS, Oracle Recruiting, Taleo, SuccessFactors, BambooHR, Jobvite, ADP, UKG, Rippling, Paylocity, Dayforce, JazzHR, Teamtailor, Recruitee, Breezy, Personio | General engine | Host detection only. | **Not tested.** SmartRecruiters and Jobvite pages would not render for a headless browser (bot wall / consent interstitial); the others sit behind sign-in. |
| LinkedIn | Blocked | — | Detected only to explain why Kestrel will not automate it. |
| Anything else | General engine | Toolbar → "Fill this page" (uses `activeTab`). | Not tested. |

## Runs with a real profile on real forms

2026-10-09, the built extension in Chromium, signed in to a real seeded account, **all requests allowed** (so the resume really uploads), Submit never pressed (`e2e/real.ts fill`):

| Posting | ATS | Result | What was left |
|---|---|---|---|
| Senior Product Manager, Consumer Credit Card — Mercury | Greenhouse | 10 of 12 filled, 0 failed; every required field filled | Two optional link fields the profile has no value for |
| Product Manager, International — Ramp | Ashby | 10 of 11 filled, 0 failed, including two written answers prepared for this employer and a follow-up question that only appears after the location is chosen | A SQL exercise embedded in the form, which is left to the candidate by design |
| Associate Product Manager — Veeva | Lever | 10 of 14 filled, 0 failed | A required acknowledgement box (the candidate's to tick) and three optional self-identification questions the profile leaves unset |
| Senior Product Manager, Merchant Growth — Affirm | Greenhouse | 14 of 22 filled, 0 failed | A required pronouns field the profile has no value for; optional links and self-identification |

### Real submissions through Autopilot (submit mode)

Same setup, Autopilot pressing Submit, 2026-10-09/10:

| Posting | ATS | Outcome |
|---|---|---|
| Innovation Product Manager — Harvey | Ashby | **Submitted.** 14 of 15 fields filled (the 15th is an optional "if Other, explain" box); the employer's "Thank You for Applying" email arrived in the candidate's mailbox about a minute later. |
| Associate Product Manager — Veeva | Lever | Filled 14 of 14 and pressed Submit; the site then showed a CAPTCHA. Autopilot stopped and left the tab. Not submitted. |
| Senior PM — Mercury | Greenhouse | Pressed Submit; the site asked for a security code it emailed to the candidate. Autopilot stopped. Not submitted. (This employer was on the candidate's exclusion list, which had not yet been imported — it now is, and excluded employers cannot be queued or opened.) |

Both stops come from running in an automated browser, which those sites score as a bot. Autopilot never solves a CAPTCHA and does not read mail; in the candidate's own Chrome these checks usually pass silently, and when they do not, the tab is left filled for the candidate to finish.

Bugs these runs found, all fixed and covered by tests: Autopilot pressed a header "Apply" link instead of the form's Submit; a one-box "Legal First and Last Name" field received only the last name; an office question whose true answer began with "No" ("not based here but willing to relocate") was left blank; a form dropped an answer after a later one landed and the report still said "filled" (there is now a final read-back that re-enters it or reports the failure, and Autopilot re-checks before pressing Submit); and the extension was inserting its panel while server-rendered pages were still hydrating, which made them re-render.

This run found two engine bugs that the fixtures had not, both fixed and now covered by tests: a question revealed by an earlier answer was never reported, and checkboxes belonging to one question but carrying different `name`s were treated as unrelated optional boxes and dropped.

## What "Modeled" means for Workday

A real Workday application form sits behind an account on each employer's tenant. Creating accounts on employers' systems to test against them is not something this project does, so Workday support was built from:

- the hooks the open-source Workday fillers rely on (`data-automation-id="formField-*"`, `multiSelectContainer`, `selectedItemList`, `promptOption`, `dateSectionMonth-input`, `file-upload-input-ref`, `progressBarActiveStep`, `pageFooterNextButton`);
- the live pre-sign-in page of a real tenant, which confirmed `applyFlowPage`, `progressBar` and `progressBarActiveStep`;
- a simulator that reproduces the *behaviour* that makes Workday hard: controlled inputs that revert on blur unless the framework heard an input event; listboxes rendered in a body-level popup; type-Enter-pick prompt fields; keystroke-driven date spinbuttons; repeatable blocks behind an Add button; validation from framework state, not the DOM.

The simulator is not Workday. Expect tenant-specific differences — custom questions, different section ids, older markup generations — and budget for a supervised pass on real tenants before claiming Workday accuracy publicly.

## Known limits

- **Resume upload on live sites is untested.** Uploads are POSTs, which the live smoke test aborts. On Workable an aborted upload leaves the form in an error state; with a real upload the ATS parses the file and re-renders, which the engine handles by uploading first, waiting for the DOM to settle, and re-discovering fields.
- **Account creation, sign-in, CAPTCHA:** never automated. Autopilot stops and hands over the tab.
- **Closed shadow roots and cross-origin iframes** other than the ATS's own are not reachable.
- **Selectors drift.** The durable hooks are ARIA roles, `name` and `data-automation-id` attributes. The fixtures under `apps/extension/test/fixtures` and the simulator are the regression harness; refresh the fixtures with `scripts/snapshot.mjs` + `scripts/make-fixture.ts` when a vendor changes its markup.

## Adding or deepening an ATS

1. Add the host to `src/engine/ats.ts` (this also updates the manifest).
2. Capture a form: `node scripts/snapshot.mjs out.html <url>`, then `npx tsx scripts/make-fixture.ts out.html test/fixtures/<name>.html "<source>"`.
3. See what discovery makes of it: `npx tsx scripts/inspect.ts test/fixtures/<name>.html <url>`.
4. Fix labels in `discover.ts`, control behaviour in `drivers.ts`, vocabulary in `packages/shared/src/taxonomy.ts`; add a test.
5. Check it live without writing anything: `npx tsx e2e/live.e2e.ts <name>=<url>`.
