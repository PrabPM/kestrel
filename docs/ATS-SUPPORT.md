# ATS support — what is verified, and how

Last run: 2026-10-09. "Filled" means written **and read back** from the page. All runs use a fictional candidate.

Three kinds of evidence appear below:

- **Fixture** — a unit test on markup cut from the vendor's real page (`apps/extension/test/fixtures`, `npm test`).
- **Live form** — the built extension in real Chromium on a real posting, every write request aborted (`npm run test:live`). Nothing typed can reach an employer; Next and Submit are never pressed.
- **Live gate** — on systems that put the form behind a sign-in, an email check, a consent notice or a bot check, the engine is run on that real page and must say which it is (`npm run test:gates`). It types nothing.

| ATS | Tier | Evidence | Result |
|---|---|---|---|
| **Greenhouse** | Verified | Fixture + live form (`job-boards.greenhouse.io`). | 21 of 25 filled, 0 failed. The rest: an essay, voluntary/identity questions left to the candidate. |
| **Lever** | Verified | Fixture + live form (`jobs.lever.co`). | 12 of 22 filled, 0 failed. The rest: essays, a language checklist, citizenship and consent questions (never filled). |
| **Ashby** | Verified | Fixture + live form (its read-only GraphQL queries allowed). | 6 of 14 filled, 0 failed. The rest are employer essays and the resume. |
| **Rippling** | Verified | Fixture + live form (`ats.rippling.com`, single page, no account). | 15 of 20 filled, 0 failed: contact fields, location typeahead, eligibility radios, all four EEO dropdowns, the text-message opt-out. The rest: resume (upload not exercised), pronouns, two employer questions, a citizenship-status question (never guessed). |
| **BambooHR** | Verified | Fixture + live form (`<employer>.bamboohr.com/careers/<id>`, single page, no account). | 12 of 14 filled, 0 failed, including its custom State dropdown. The rest: resume, and a date picker the profile has only words for. Its bot-trap field is left empty. |
| **Dayforce** | Verified (guest application, step 1 of 3) | Fixture + live form (`jobs.dayforcehcm.com`, "Apply without an account"). | 24 of 41 filled, 0 failed: personal details, both dialling codes, country and state (Ant Design selects), one education and one work block. The rest are optional fields, two required dropdowns the profile has no answer for, and dates the profile holds only as years. **Not verified:** steps 2–3 (they need a save), each block's own "Update" button, adding further blocks. Some employers require an account or show a privacy notice first; both are recognised (live gate). |
| **Jobvite** | Verified (step 1) | Fixture + live form (`jobs.jobvite.com/<employer>/job/<id>/apply`). | 4 of 5 filled, 0 failed; the fifth is the resume. **Not verified:** later steps (they need the upload). Employers that show a data-consent page first are recognised (live gate). |
| **SAP SuccessFactors** | Verified ("quick apply" tenants) | Fixture + live form (reached from the employer's `jobs.*` site; its read-only picklist queries allowed). | 19 of 25 filled, 0 failed: contact and address, screening radios, ethnicity / race / veteran picklists. The form creates an account as it goes: the two password boxes are never touched, and the panel says so. Tenants on the classic flow show a sign-in page first; that is recognised (live gate). |
| **Workday** | Modeled | Behavioural simulator under a `*.myworkdayjobs.com` URL (`npm run test:e2e`), all 5 steps plus the strict pass. Live gate on two tenants: the account chooser and the inline Create Account form. | Simulator: all checks pass. Real tenants: the gate is recognised and nothing is typed into it (its bot trap included). **The form itself has still never met a live tenant.** |
| **UKG** | General engine | UKG Ready (`*.saashr.com`): fixture + live form, first step of the apply dialog — 5 of 6 filled, 0 failed. UKG Pro (`recruiting.ultipro.com`): live gate. | UKG Ready's first step works; what follows Continue is not verified. UKG Pro's form is behind a sign-in and **not tested**. |
| **Taleo** | General engine | Taleo Business Edition: fixture of the full wizard (it ships every step in the page, hidden behind Register). Taleo Enterprise: live gate (sign-in; some employers offer a guest route that starts with an email). | Fixture: plain fields fill, passwords and the e-signature are left alone. **Not tested live** past the gate. |
| **iCIMS** | General engine | Live gate (email + consent + invisible hCaptcha, inside its content iframe). | Gate recognised. The application form is **not tested**. |
| **Oracle Recruiting** | General engine | Live gate (email + terms + invisible hCaptcha), including employers serving it from their own domain. | Gate recognised. The application form is **not tested**. |
| **ADP** | General engine | Live gate on both products: Workforce Now ("Tell us about yourself" identity step with reCAPTCHA) and Recruiting Management (`myjobs.adp.com`, email or phone). | Gates recognised. The application forms are **not tested**. |
| **SmartRecruiters** | General engine | Live gate. | An automated browser is refused before the form is served (DataDome: 403 headless, a slider CAPTCHA headed). Recognised as a bot check. The form is **not tested**, and cannot be by an unattended run. |
| **Workable** | General engine | Fixture + live form (`apply.workable.com`), without the resume upload. | 10 of 18 filled, 0 failed. |
| Paylocity, JazzHR, Teamtailor, Recruitee, Breezy, Personio | General engine | Host detection only. | **Not tested.** |
| LinkedIn | Blocked | — | Detected only to explain why Kestrel will not automate it. |
| Anything else | General engine | Toolbar → "Fill this page" (uses `activeTab`). | Not tested. |

### What "not tested" needs

Workday, iCIMS, Oracle, Taleo Enterprise, ADP, UKG Pro and classic SuccessFactors show their form only to a signed-in (or email-verified) candidate, and SmartRecruiters only to a browser it believes is a person's. Kestrel does not create accounts, type passwords, accept terms or pass bot checks, and neither do these tests. Closing the gap takes a person for two minutes per system:

```bash
npm run supervise -- workday "<a posting's /apply/applyManually URL>"
```

A visible browser opens with the extension loaded and a profile kept under `apps/extension/.profiles/<name>`, so the sign-in is remembered. Sign in (a throwaway account is fine), and from the first form page on the script fills each step with the fictional candidate, prints what happened and saves the step's markup under `apps/extension/e2e/captures/` for cutting fixtures. It never presses Submit; with `ADVANCE=1` it presses Next for you. See the header of `e2e/supervised.ts`.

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

- **Later steps of multi-step forms are untested without a sign-in.** The live smoke test blocks every write, so a wizard that saves between steps (Dayforce, Jobvite, UKG Ready) is verified on its first step only.
- **Whether a field is required is read from the page**, and some kits only say so in CSS. Rippling draws its asterisk with a pseudo-element; that case is handled, others may not be.
- **Resume upload on live sites is untested.** Uploads are POSTs, which the live smoke test aborts. On Workable an aborted upload leaves the form in an error state; with a real upload the ATS parses the file and re-renders, which the engine handles by uploading first, waiting for the DOM to settle, and re-discovering fields.
- **Account creation, sign-in, CAPTCHA:** never automated. Autopilot stops and hands over the tab.
- **Closed shadow roots and cross-origin iframes** other than the ATS's own are not reachable.
- **Selectors drift.** The durable hooks are ARIA roles, `name` and `data-automation-id` attributes. The fixtures under `apps/extension/test/fixtures` and the simulator are the regression harness; refresh the fixtures with `scripts/snapshot.mjs` + `scripts/make-fixture.ts` when a vendor changes its markup.

## Adding or deepening an ATS

1. Add the host to `src/engine/ats.ts` (this also updates the manifest).
2. Walk to the form and capture it: `node scripts/recon.mjs out <name> <url> --click "<selector>"` (read-only; it reports what is reachable without signing in and saves every frame). For a form behind a sign-in, `npm run supervise` saves each step instead.
3. Cut a fixture: `npx tsx scripts/make-fixture.ts out/<name>.html test/fixtures/<name>.html "<source>" "<form selector>"` (add `--gate` for a sign-in or consent page).
4. See what discovery makes of it: `npx tsx scripts/inspect.ts test/fixtures/<name>.html <url>`, and what the engine would do: `npx tsx scripts/plan.ts test/fixtures/<name>.html <url>`.
5. Fix labels in `discover.ts`, control behaviour in `drivers.ts`, vocabulary in `packages/shared/src/taxonomy.ts`; what only one system does (its wizard step, its upload slots) goes in `sites.ts`, its gate page in `gate.ts`. Add a test.
6. Check it live without writing anything: `npx tsx e2e/live.e2e.ts <name>=<url>`, or add it to the targets there.
