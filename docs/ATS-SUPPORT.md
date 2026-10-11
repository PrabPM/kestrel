# ATS support — what is verified, and how

Last run: 2026-10-10. "Filled" means written **and read back** from the page. All runs use a fictional candidate.

## The ten largest systems

By how many employers run their hiring on them. Workday alone is over 40% of the Fortune 500 and about 30% of the 800 top-rated employers; SuccessFactors is second among the Fortune 500 at 12%; Greenhouse is second among top-rated employers at 22%; then Ashby, Lever, iCIMS, SmartRecruiters and Oracle (with Taleo, which is shrinking). ADP and UKG serve the mid-market in very large numbers. Sources: [Jobscan's 2026 Fortune 500 survey](https://jobscan.co/blog/fortune-500-use-applicant-tracking-systems/), [ResumeGeni's 2026 count over 800 employers](https://resumegeni.com/research/ats-market-share-2026).

What a discovered posting leads to on each, and how far an unattended run gets. The numbers are the dry run of 2026-10-10 (`npm run dryrun`, run `top10`): the product's own discovery, ranking and Autopilot in submit mode, a fictional candidate, every write aborted in the browser.

| System | Employers read | Postings found | What a posting leads to | Postings run | How far an unattended run got |
|---|--:|--:|---|--:|---|
| **Workday** | 92 | 6,499 | Sign in or create an account, per employer. A few employers take applications without one. | 92 | **gate reached and recognised on 80 of 92**; 12 ask for no account and start by opening a draft on the employer's side, which a dry run stops |
| **SAP SuccessFactors** | 29 | 2,068 | Sign in (classic flow), or the form itself where the employer uses quick apply. | 29 | **gate reached and recognised on 20 of 29**; 7 showed the form itself (quick apply): filled, stopped on a required question; 2 showed neither (a posting taken down, an error page, or no Apply control found) |
| **Oracle Recruiting** | 41 | 3,712 | An email check and a terms box, then (not seen) a code by email. | 41 | **gate reached and recognised on 41 of 41** |
| **iCIMS** | 11 | 731 | An email check with consent boxes and an invisible bot check, inside the posting's frame. | 11 | **gate reached and recognised on 11 of 11** |
| **Greenhouse** | 142 | 19,431 | The form. | 284 | form reached on 284 of 284; **70 (25%) sent**: Submit pressed and the application stopped on its way out; 214 stopped on a required question; none refused at Submit |
| **Lever** | 28 | 7,954 | The form. | 56 | form reached on 56 of 56; **20 (36%) Submit pressed**, the form called its bot check before sending; 36 stopped on a required question; none refused at Submit |
| **Ashby** | 115 | 13,036 | The form. | 230 | form reached on 230 of 230; **75 (33%) Submit pressed**, the form called its bot check before sending; 155 stopped on a required question; none refused at Submit |
| **SmartRecruiters** | 66 | 5,780 | A bot check that refuses an automated browser before the form is served. | 66 | **gate reached and recognised on 65 of 66**; 1 showed neither (a posting taken down, an error page, or no Apply control found) |
| **ADP Workforce Now** | 41 | 743 | A privacy notice on some employers, then name, email and phone with a bot check. | 41 | **gate reached and recognised on 39 of 41**; 2 showed neither (a posting taken down, an error page, or no Apply control found) |
| **UKG Pro** | 41 | 2,957 | Sign in, on UKG's own sign-in host. | 41 | **gate reached and recognised on 40 of 41**; 1 showed neither (a posting taken down, an error page, or no Apply control found) |

"Gate reached" means Autopilot opened the posting, pressed its Apply where the form was behind one, met the sign-in (or email check, or bot check), said which it was, and typed nothing. With **Profile → Employer-site accounts** on it goes on from there by itself (see "Accounts on employers' sites" below); a dry run never does, because passing a gate is a write.

## How each system is evidenced

Five kinds of evidence appear below:

- **Dry run** — the whole journey on real postings, as above: `npm run dryrun`. It is the only one of the five that starts from discovery and ends with Submit pressed, and the only one run on hundreds of forms. What it cannot show is anything behind a real write: a sign-in, a later step of a wizard that saves, an upload arriving.

- **Fixture** — a unit test on markup cut from the vendor's real page (`apps/extension/test/fixtures`, `npm test`).
- **Live form** — the built extension in real Chromium on a real posting, every write request aborted (`npm run test:live`). Nothing typed can reach an employer; Next and Submit are never pressed. Where a page gives up when a request fails (Paylocity reloads itself), the test answers that one request itself, so it still never leaves the browser.
- **Supervised run** — for a form that only a signed-in candidate sees: a person signs in in a visible browser, and from the first form page the extension does everything itself, watched and logged by `npm run supervise`. Requests are not blocked here (a signed-in wizard cannot move without saving), so each step is saved as a draft under that account, with the fictional candidate. Submit is never pressed.
- **Live gate** — on systems that put the form behind a sign-in, an email check, a consent notice or a bot check, the engine is run on that real page and must say which it is (`npm run test:gates`). It types nothing.

| ATS | Tier | Evidence | Result |
|---|---|---|---|
| **Greenhouse** | Verified | Fixture + live form (`job-boards.greenhouse.io`) + dry run on 284 postings. | Live form: 21 of 25 filled, 0 failed. Dry run: see the table above. Its education and employment blocks (numbered controls, month and year apart) are read as such. |
| **Lever** | Verified | Fixture + live form (`jobs.lever.co`) + dry run on 56 postings. | Live form: 12 of 22 filled, 0 failed. The rest: essays, a language checklist, citizenship and consent questions (never filled). |
| **Ashby** | Verified | Fixture + live form (its read-only GraphQL queries allowed) + dry run on 230 postings. | Live form: 6 of 14 filled, 0 failed. The rest are employer essays and the resume. Ashby saves each answer to its server as it is typed; in a dry run those saves are stopped and the form carries on. |
| **Rippling** | Verified | Fixture + live form (`ats.rippling.com`, single page, no account). | 15 of 20 filled, 0 failed: contact fields, location typeahead, eligibility radios, all four EEO dropdowns, the text-message opt-out. The rest: resume (upload not exercised), pronouns, two employer questions, a citizenship-status question (never guessed). |
| **BambooHR** | Verified | Fixture + live form (`<employer>.bamboohr.com/careers/<id>`, single page, no account). | 12 of 14 filled, 0 failed, including its custom State dropdown. The rest: resume, and a date picker the profile has only words for. Its bot-trap field is left empty. |
| **Dayforce** | Verified (guest application, step 1 of 3) | Fixture + live form (`jobs.dayforcehcm.com`, "Apply without an account"). | 24 of 41 filled, 0 failed: personal details, both dialling codes, country and state (Ant Design selects), one education and one work block. The rest are optional fields, two required dropdowns the profile has no answer for, and dates the profile holds only as years. **Not verified:** steps 2–3 (they need a save), each block's own "Update" button, adding further blocks. Some employers require an account or show a privacy notice first; both are recognised (live gate). |
| **Jobvite** | Verified (step 1) | Fixture + live form (`jobs.jobvite.com/<employer>/job/<id>/apply`). | 4 of 5 filled, 0 failed; the fifth is the resume. **Not verified:** later steps (they need the upload). Employers that show a data-consent page first are recognised (live gate). |
| **SAP SuccessFactors** | Verified ("quick apply" tenants) | Fixture + live form (reached from the employer's `jobs.*` site; its read-only picklist queries allowed). | 19 of 25 filled, 0 failed: contact and address, screening radios, ethnicity / race / veteran picklists. The form creates an account as it goes: the two password boxes are never touched, and the panel says so. Tenants on the classic flow show a sign-in page first; that is recognised (live gate). |
| **Workday** | Verified (one live tenant, all 5 steps) | Supervised run on a live tenant (`nvidia.wd5.myworkdayjobs.com`, 2026-10-10): the extension filled each step and pressed Save and Continue itself. Fixtures cut from every step and from its Sign In page. The behavioural simulator (`npm run test:e2e`). Live gate on two tenants. | **My Information** 12 of 13 (the 13th is an optional phone extension), including the two-level "How Did You Hear About Us?" menu. **My Experience** 27 of 28: two jobs and two degrees each in its own block, every date, the resume uploaded; skills left. **Application Questions** 2 of 2. **Voluntary Disclosures** 3 of 4 for a candidate who keeps acknowledgements to themselves (the extension stops at the Terms box); 4 of 4 and on to the next step for one who lets Kestrel tick them. **Review**: the button is recognised as Submit and not pressed. 0 failed. Nothing is typed on the Sign In or Create Account page. **Not verified:** any other tenant (questions and lists are set per employer), "Autofill with Resume", a Self Identify step (this tenant has none). |
| **UKG** | General engine | UKG Ready (`*.saashr.com`): fixture + live form, first step of the apply dialog — 5 of 6 filled, 0 failed. UKG Pro (`recruiting.ultipro.com`): live gate. | UKG Ready's first step works; what follows Continue is not verified. UKG Pro's form is behind a sign-in and **not tested**. |
| **Taleo** | General engine | Taleo Business Edition: fixture of the full wizard (it ships every step in the page, hidden behind Register). Taleo Enterprise: live gate (sign-in; some employers offer a guest route that starts with an email). | Fixture: plain fields fill, passwords and the e-signature are left alone. **Not tested live** past the gate. |
| **iCIMS** | General engine | Live gate (email + consent + invisible hCaptcha, inside its content iframe). | Gate recognised. The application form is **not tested**. |
| **Oracle Recruiting** | General engine | Live gate (email + terms + invisible hCaptcha), including employers serving it from their own domain. | Gate recognised. The application form is **not tested**. |
| **ADP** | General engine | Live gate on both products: Workforce Now ("Tell us about yourself" identity step with reCAPTCHA) and Recruiting Management (`myjobs.adp.com`, email or phone). | Gates recognised. The application forms are **not tested**. |
| **SmartRecruiters** | General engine | Live gate. | An automated browser is refused before the form is served (DataDome: 403 headless, a slider CAPTCHA headed). Recognised as a bot check. The form is **not tested**, and cannot be by an unattended run. |
| **Workable** | General engine | Fixture + live form (`apply.workable.com`), without the resume upload. | 10 of 18 filled, 0 failed. |
| **Paylocity** | Verified (step 1 of 4) | Fixture + live form (`recruiting.paylocity.com/Recruiting/Jobs/Apply/<id>`, no account). | 14 of 20 filled, 0 failed: contact fields, the text-message permission and State dropdowns (two different custom kits), address, "How did you hear" matched to the form's own wording. The rest: resume, optional fields, and a required County the profile has no slot for. **Not verified:** steps 2–4 (they need a save). |
| **JazzHR** | Verified | Fixture + live form (`<employer>.applytojob.com/apply/<id>/<title>`, single page, no account). | 5 of 15 filled, 0 failed: every contact field. The rest are the resume and nine employer essays. A reCAPTCHA box sits above Submit: Autopilot stops there and hands over the tab. |
| **Teamtailor** | Verified | Fixture + live form (the application overlay on `career.teamtailor.com/jobs/<id>`; most employers serve it from their own domain, recognised by markup). | 7 of 17 filled, 0 failed: contact fields, phone with its dialling code, the location box, work authorisation. Its two consent boxes are left to the candidate and the text-message box stays unticked, as the profile says. The rest are employer questions, the resume and an optional video. |
| **Recruitee** | Verified | Fixture + live form (`<employer>.recruitee.com/o/<role>/c/new`, single page, no account). | 4 of 13 filled, 0 failed: name, email, country (a radio per country), salary. The rest are the resume and eight employer questions. Submitting runs an hCaptcha check: Autopilot stops if it shows a challenge. |
| **Breezy HR** | Verified | Fixture + live form (`<employer>.breezy.hr/p/<id>/apply`, single page, no account). | 7 of 10 filled, 0 failed, the whole address on its one address line. The rest: resume, an experience summary, a cover letter. Its bot-trap field is left empty. |
| **Personio** | Verified | Fixture + live form (`<employer>.jobs.personio.de/job/<id>/apply`, single page, no account). | 6 of 8 filled, 0 failed. The rest: the resume, and a required office list with no office near the candidate (never guessed). |
| LinkedIn | Blocked | — | Detected only to explain why Kestrel will not automate it. |
| Anything else | General engine | Toolbar → "Fill this page" (uses `activeTab`). | Not tested. |

### Accounts on employers' sites

Workday, iCIMS, Oracle, Taleo, classic SuccessFactors, UKG Pro and ADP show their form only to a candidate with an account (or a confirmed email) on that employer's site. A candidate can let Kestrel deal with that page (Profile → Employer-site accounts, asked for at registration; the password is saved in the extension and never leaves the browser). Then, on the pages candidates apply through and nowhere else, the extension:

- takes "Sign in with email" on a page of sign-in buttons, never Google or LinkedIn;
- creates the account the first time (email, the password twice, the terms box if the candidate lets it tick acknowledgements) and signs in after that; it remembers per site that an account exists;
- on an email check (iCIMS, Oracle, ADP's guest step) enters the email and the name, ticks the consent boxes on the same condition, and presses the page's own Next once the page switches it on;
- tries each thing once. A refused password is not typed again: it tries to create the account instead, once, and then stops and says what the site said;
- stops where the site says it has emailed a link or a code, at any CAPTCHA, and at anything it cannot read.

| Evidence | What it covers |
|---|---|
| `test/account.test.ts`, on the sign-in pages captured from the live sites in the second session (`test/fixtures/gates`) | Workday (chooser, Sign In, Create Account), iCIMS, Oracle, SuccessFactors, Taleo (sign-in and guest email), UKG, ADP: the right boxes are found and filled, the page's own button is pressed (Workday's through the layer that takes its clicks), the bot trap and the CAPTCHA's answer box stay empty, nothing is tried twice, the password never appears in a message. |
| `e2e/account.e2e.ts`, real Chromium and the built extension on the practice Workday form with its account pages (`?account=1`) | First visit creates the account and fills the form; second visit signs in; the chooser; Autopilot opening the posting itself, creating the account and walking the steps behind it; a wrong saved password (one try each way, then it stops and says why); an account that has to be confirmed by email. |
| A live site | **None.** No account has been created or signed in to on a real employer's site by this code. That run is a person's, in their own browser. |

### What "not tested" needs

iCIMS, Oracle, Taleo Enterprise, ADP, UKG Pro and classic SuccessFactors show their form only to a signed-in (or email-verified) candidate, and SmartRecruiters only to a browser it believes is a person's. Kestrel does not create accounts, type passwords, accept terms or pass bot checks, and neither do these tests. Closing the gap takes a person to sign in once per system, the way Workday was done:

```bash
ADVANCE=1 npm run supervise -- icims "<a posting's URL>"
```

A visible browser opens with the extension loaded and a profile kept under `apps/extension/.profiles/<name>` (the Workday sign-in outlived several restarts of the script that day, though not the first). The person signs in; a throwaway account is the right one, because each step is saved as a draft under it. From the first form page the extension fills each step with the fictional candidate and, with `ADVANCE=1`, presses Next itself. The script only watches: every report goes to `apps/extension/e2e/captures/<name>/run.log`, and each step's markup is saved beside it for cutting fixtures. Nothing is filled or saved on a sign-in page, and Submit is never pressed.

While it runs, one line written to `e2e/captures/<name>/cmd` is carried out in the open window: `probe <label>` records what a dropdown offers, `engine` then `run` re-fill the step with the engine as it is on disk (so a fix can be tried without signing in again), `next` / `back` move through the form, `choose <label> = <option>` puts one answer right. See the header of `e2e/supervised.ts`.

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

## Workday: what a live tenant showed that the simulator had not

Workday support was first built from the hooks the open-source Workday fillers rely on and a simulator that reproduces the behaviour that makes Workday hard (controlled inputs, popups rendered at body level, keystroke-driven date parts, repeatable blocks). The first supervised run on a real tenant found the model right about the controls and wrong about much around them. Each of these is fixed and has a test on markup from that tenant:

- **The step name.** The progress bar carries two labels per step, the first for screen readers ("current step 1 of 5"). Reading only the first gave no step at all, so nothing that depends on the step worked: filling each new step, and moving on.
- **A value box behind every dropdown**, the site's own Settings menu and an unlabelled text-message box were all reported as questions, the last under the label of a question elsewhere on the page.
- **A chosen value is drawn as a pill with `role="option"`.** The country phone code's pill was being read as the rows of other lists.
- **"How Did You Hear About Us?" is a menu with branches** ("Website" › "NVIDIA.COM"), not an index to search. "Company careers page" now follows the branch and takes the row that names the employer.
- **Phone type** was offered as "Home" or "Home Cellular": "Mobile" has to find the cellular row.
- **Blocks are named by a heading inside themselves** ("Work Experience 2"), and "I currently work here" has the same `name` in every block. Both jobs were being filled with the first job, and the two boxes treated as one question.
- **An empty date part announces its placeholder** ("MM", "YYYY"), which was taken for a date already entered.
- **The upload takes the file and empties the input**, so a successful upload was reported as failed.
- **A master's degree was matched to "MBA"**, and a bachelor's would have been too ("MBA" ends in "BA").
- **"Will you require employer support to obtain or maintain authorization to work…?"** is the sponsorship question without the word. It was read as "are you authorized to work?" and answered Yes. This one was saved on the draft before it was caught; it was corrected there afterwards.
- **The Sign In page got the candidate's email typed into it.** The engine now does nothing at all on a sign-in, account, email-check or consent page.

The simulator still does not model most of these. Until it does, the fixtures under `test/fixtures/workday-*.html` are the regression harness for them. And this is one tenant: expect others to differ in their questions, their lists and their age.

## Known limits

- **Later steps of multi-step forms are untested without a sign-in.** The live smoke test blocks every write, so a wizard that saves between steps (Dayforce, Jobvite, UKG Ready, Paylocity) is verified on its first step only.
- **On a form with several steps the extension presses Next itself** once a step has nothing left for the candidate (a switch in the panel, on by default). It stops at the first step that needs them and never presses Submit. Each press saves that step on the employer's site, as pressing it by hand would.
- **Whether a field is required is read from the page**, and some kits only say so in CSS. Rippling draws its asterisk with a pseudo-element; that case is handled, others may not be.
- **Resume upload on live sites is untested.** Uploads are POSTs, which the live smoke test aborts. On Workable an aborted upload leaves the form in an error state; with a real upload the ATS parses the file and re-renders, which the engine handles by uploading first, waiting for the DOM to settle, and re-discovering fields.
- **CAPTCHA:** never automated. Autopilot stops and hands over the tab. That includes a reCAPTCHA box that is simply waiting to be ticked (JazzHR). The invisible checks that Greenhouse, Lever and Ashby run when Submit is pressed are the site's own, in the candidate's own browser; when one of them turns into a challenge, that is where Autopilot stops.
- **Account creation and sign-in** are automated only for a candidate who turned them on, and are untested on live sites (above).
- **Employer-specific questions are the drafter's.** The built-in drafter answers a handful of shapes; the rest are left for the candidate, and in the dry run they are what stops most applications. A model back-end that drafts from the candidate's own history is built (`lib/llm`, README "AI back-ends") and works for the owner's account once a key is set. No model has drafted a real answer yet, so how many of those stops it removes is unmeasured.
- **A "years of experience with X" question is answered only when X is the candidate's own trade** as their job titles show it. Total years are not years with a named tool; those questions wait for the candidate, once.
- **The extension runs on the applicant systems' own hosts only.** A form an employer builds into its own careers site is out of reach; discovery avoids those addresses where it knows them (Greenhouse's embeddable form, Ashby's `?embed=js`, SuccessFactors' own host).
- **A salary figure carries no currency.** The profile holds one number; a form that asks in another currency (a Breezy posting in the Philippines asked in pesos) gets the same number. Check it before submitting abroad.
- **Suggested addresses are not picked.** Where a form offers addresses as you type (Paylocity, Breezy, Teamtailor) Kestrel types the address and leaves the suggestions alone, so anything the site derives from a picked suggestion (a county, a map pin) stays empty.
- **Closed shadow roots and cross-origin iframes** other than the ATS's own are not reachable.
- **Selectors drift.** The durable hooks are ARIA roles, `name` and `data-automation-id` attributes. The fixtures under `apps/extension/test/fixtures` and the simulator are the regression harness; refresh the fixtures with `scripts/snapshot.mjs` + `scripts/make-fixture.ts` when a vendor changes its markup.

## Adding or deepening an ATS

1. Add the host to `src/engine/ats.ts` (this also updates the manifest).
2. Walk to the form and capture it: `node scripts/recon.mjs out <name> <url> --click "<selector>"` (read-only; it reports what is reachable without signing in and saves every frame). For a form behind a sign-in, `npm run supervise` saves each step instead.
3. Cut a fixture: `npx tsx scripts/make-fixture.ts out/<name>.html test/fixtures/<name>.html "<source>" "<form selector>"` (add `--gate` for a sign-in or consent page).
4. See what discovery makes of it: `npx tsx scripts/inspect.ts test/fixtures/<name>.html <url>`, and what the engine would do: `npx tsx scripts/plan.ts test/fixtures/<name>.html <url>`.
5. Fix labels in `discover.ts`, control behaviour in `drivers.ts`, vocabulary in `packages/shared/src/taxonomy.ts`; what only one system does (its wizard step, its upload slots) goes in `sites.ts`, its gate page in `gate.ts`. Add a test.
6. Check it live without writing anything: `npx tsx e2e/live.e2e.ts <name>=<url>`, or add it to the targets there.
