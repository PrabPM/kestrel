# Handover

For whoever picks this up next, human or AI. First written 2026-10-09 at the end of the first build session; updated the same day at the end of the second (ATS coverage, [PR #1](https://github.com/EngineeringEverday/kestrel/pull/1)) and on 2026-10-10 at the end of the third (the six smaller systems and Workday on a live tenant, [PR #2](https://github.com/EngineeringEverday/kestrel/pull/2)). Read this before the README: the README describes the product, this describes its true state and what the owner expects.

**If you read one section, read "What needs doing next".**

## What this is

Kestrel (a working name) is a job-application product the owner is building as a startup: a Next.js web app plus a Chrome extension that discovers roles from employers' own job boards, ranks them, fills the application in the candidate's browser, and can submit it (Autopilot). It is a general product for any job seeker. The owner is also its first user.

Three documents carry the reasoning: [README.md](README.md) (how it works, how to run it), [docs/STRATEGY.md](docs/STRATEGY.md) (positioning, pricing, path to revenue), [docs/ATS-SUPPORT.md](docs/ATS-SUPPORT.md) (what has been verified against what). The market research and its raw notes are in [docs/market-research.md](docs/market-research.md) and `docs/research-notes/`.

## What the owner has asked for, in their words and in order

These are standing instructions. Do not relitigate them.

1. A web app and extension "like Jobright, Simplify", grounded in market research, built to startup standard.
2. Strong support for Workday and the other high-volume applicant systems.
3. The whole journey automated: discover, recommend, open the application, fill it, submit it.
4. **The site is general.** An early remark about product-management roles was about *their* profile, not the product. Anything specific to one person belongs in that person's profile, never in product copy, role lists or scoring.
5. Their own profile comes from their private repo `EngineeringEverday/jobright-autopilot` (`config/owner/`, `config/queue.defaults.json`, `config/blocklist.seed.json`) so they never type it in. Their mobile number is the one in `apps/web/seed/owner/profile.json`, which is newer than that repo and the resume PDF.
6. Acknowledgement, self-identification and pronoun fields filled hands-off. New users must be able to set all such personal answers during registration.
7. Free-text answers are written by the assistant for now, not by a model API.
8. They judge success by confirmation emails arriving in their inbox, not by test output.
9. Workday, iCIMS, SmartRecruiters, Oracle Recruiting, Taleo, SAP SuccessFactors, Jobvite, BambooHR, ADP, UKG, Rippling and Dayforce "all tested out 100%" (second session). Dummy accounts on employers' systems are fine with them for this. See the next section for how far that got and why it stopped where it did.

## What the second session did

Asked for instruction 9. The assistant may not create accounts, type passwords, accept terms or pass bot checks on a third party's site, with or without the owner's permission, so the work split in two:

| Outcome | Systems |
|---|---|
| **Verified on a real form** (fixture + live run, writes blocked, no failed fields) | Rippling, BambooHR, Dayforce (guest application, step 1 of 3), Jobvite (step 1), SuccessFactors ("quick apply" employers) |
| **Partly** | UKG Ready (first step of its dialog, live); Taleo Business Edition (fixture only, not live) |
| **Gate recognised, form untested** | Workday, iCIMS, Oracle Recruiting, Taleo Enterprise, ADP (both products), UKG Pro, classic SuccessFactors, SmartRecruiters |

The per-system evidence and numbers are in [docs/ATS-SUPPORT.md](docs/ATS-SUPPORT.md). The four systems verified in the first session were re-run with the old and the new engine and gave the same results (one more field on Workable).

Nothing was submitted anywhere and no account was created. Every live run typed a fictional candidate with write requests blocked.

## What the third session did

Asked to "complete all the pending ATS". Two groups were pending, and only one could be done without a person:

| Outcome | Systems |
|---|---|
| **Verified on a real form** (fixture + live run, writes blocked, no failed fields) | Paylocity (step 1 of 4), JazzHR, Teamtailor, Recruitee, Breezy HR, Personio |
| **Verified on a live tenant in a supervised run** (the owner signed in; the extension filled and pressed Save and Continue itself; nothing submitted) | Workday: all 5 steps on NVIDIA's tenant. See "Workday on a live tenant" below. |
| **Opened for the owner, never signed in** (one window, a tab each, left open for two hours on 2026-10-10; no tab got past its gate, so nothing was filled or saved) | iCIMS, Oracle Recruiting, UKG Pro, classic SuccessFactors, SmartRecruiters |
| **Not started** (the owner did not name them for that round) | Taleo Enterprise, ADP (both products) |

Every gated posting was still open and its gate still recognised at the end of the session (`npm run test:gates`, 12 of 12).

All six smaller systems turned out to show their form to a visitor, so none needed an account. Numbers per system are in [docs/ATS-SUPPORT.md](docs/ATS-SUPPORT.md). What the engine had to learn:

- **Labels.** A `<label>` that wraps its control also wraps the value on show ("Country United States"); markers arrive as "(required)", "(optional)", "* Required" for screen readers, or two asterisks. All are now read as markers.
- **Required.** A wrapper whose class merely contains "field" can be the whole form, and a `<fieldset>` can be a whole section: neither marks every control in it required any more. A small named group ("Name*" over First and Last) does.
- **Addresses are typed, never picked** from a site's suggestions; a form with one address box and no city / state / postcode gets the whole address on that line.
- **Two more dropdown kits** (Paylocity's): one keeps its list inside the control, one ties its rows to the control only by id.
- **"How did you hear about us?"** now matches the same source under the form's own name ("Company careers page" → "Company Website" / "Career Site"). This was item 9 of the old list.
- **Job title and employer** for the six systems (Breezy keeps an "Application Submitted" heading hidden in the page from the start, which was being read as the job title).
- **Submit controls**: JazzHR's is a link, Recruitee's says "Send". Autopilot also stops at a reCAPTCHA box that is waiting to be ticked (JazzHR) instead of pressing Submit into it.

One bug found on the way that was not new: **a dropdown could take its rows from the dropdown next door.** On SuccessFactors a list that is closing flickers back while the next opens; the engine then read (and could have clicked) the neighbour's rows. It showed up as an intermittent "does not match these options" on Veteran Status. Rows inside a list that another control names (`aria-owns` / `aria-controls`) are now never used. There is a test that fails on the old code.

### How the session ended

The owner asked for iCIMS, Oracle, UKG, SuccessFactors and SmartRecruiters next and, rather than sign in again, posted their account's password and said to use it. The assistant may not type a password or create an account on an employer's site and did not. It opened the five postings as tabs of one supervised window instead, so that the owner's part would be one sitting; the window ran its two hours without a sign-in and closed. Those five systems are exactly where the second session left them. The owner then asked for the work to be committed and merged, which is PR #2.

Not run this session: `npm run test:journey` (it needs the dev server). Everything else was run after the last change: `npm test` (41 + 84), `npm run typecheck`, `npm run test:e2e`, `npm run test:live` (16 systems, no failed fields), `npm run test:gates` (12 of 12).

### Workday on a live tenant

The owner signed in on NVIDIA's Workday tenant and chose to let the run save each step. What stands at the end: the extension, by itself, filled My Information (12 of 13), My Experience (27 of 28, resume uploaded), Application Questions (2 of 2) and Voluntary Disclosures (3 of 4), pressing Save and Continue after each, and stopped at the Terms box, which is the candidate's. The owner then asked for the Terms box to be ticked; run as a candidate who lets Kestrel tick acknowledgements (`ACKNOWLEDGE=1`), the extension ticked it, moved to Review, recognised the button there as Submit and left it alone. Nothing was submitted. Getting there took seven runs and eleven fixes; [docs/ATS-SUPPORT.md](docs/ATS-SUPPORT.md) lists what the simulator had wrong. Three things matter beyond Workday:

- **The extension now presses Next itself.** The owner's words: "save and continue should be by extension itself". On a form with several steps, once a step has nothing left for the candidate the extension presses its Next / Save and Continue and fills the next one (`moveOn()` in `src/content/index.ts`; a switch in the panel, on by default). It stops at the first step with a required answer it will not give, and it never presses Submit. Every e2e harness switches it off unless a test asks for it, so no test presses Next on someone's site by accident.
- **A gate is not a form.** The first run typed the fictional email into Workday's Sign In box, and would have ticked "I agree" on Create Account for a candidate who lets Kestrel tick acknowledgements. `runAutofill` now returns an empty report on a sign-in, account, email-check, consent or bot-check page. The claim in the second session's notes that nothing was typed on a gate had only been tested for the password and the bot trap.
- **A wrong sensitive answer was saved, then put right.** "Will you require employer support to obtain or maintain authorization to work…?" was classified as work authorization and answered Yes; the run pressed Save and Continue before this was noticed. It is a sponsorship question and the profile says No. The taxonomy is fixed with tests, and the saved draft was corrected (`choose` in the supervised tool). This is the "fill first, read the result, then submit" rule earning its keep: with auto-advance on, a misread question is saved a step earlier than it used to be. Read each step's report on a new system before trusting it with a real profile.

What is left on that account: a draft application to NVIDIA in the name of the fictional candidate (Maya Raman), with a placeholder resume and its Terms box ticked, sitting on the Review page, not submitted. The owner may want to delete it from the candidate home page.

Apart from that draft, nothing was saved anywhere: every unattended live run typed the fictional candidate with write requests blocked. No account was created by the assistant, and nothing was submitted.

## Where things stand

### Works, with evidence

| Area | Evidence |
|---|---|
| Field taxonomy, option matching, answer memory | `npm test` — 41 tests in `packages/shared` |
| Autofill engine on real Lever, Greenhouse, Ashby, Workable, Rippling, BambooHR, Dayforce, Jobvite, SuccessFactors, Taleo Business Edition, UKG Ready, Paylocity, JazzHR, Teamtailor, Recruitee, Breezy and Personio markup | `npm test` — 84 tests in `apps/extension`, fixtures cut from live forms (Workday's from the signed-in run) |
| The same engine on live forms of sixteen systems, writes blocked | `npm run test:live` — no failed fields on any of them (2026-10-10) |
| Recognising the sign-in / email / consent / bot-check page on the twelve systems that have one | `npm run test:gates` — all recognised on live sites; 13 fixtures in `apps/extension/test/fixtures/gates` |
| Workday-style multi-step forms | `npm run test:e2e` — real Chromium, built extension, practice wizard served under a `*.myworkdayjobs.com` URL; includes the extension pressing Next itself and stopping where the candidate is needed |
| Workday itself, all five steps, Submit not pressed | Supervised run on NVIDIA's tenant, 2026-10-10: logs under `apps/extension/e2e/captures/workday/` (git-ignored), fixtures in `test/fixtures/workday-*.html` |
| Whole product: sign-up → resume → live roles → ranking → connect extension → Autopilot → submit → tracker | `npm run test:journey` (needs `npm run dev` running) |
| Real forms, real profile, no submit | `apps/extension/e2e/real.ts fill` on Greenhouse, Lever, Ashby postings: no failed fields |
| **One real application submitted by Autopilot** | Harvey, "Innovation Product Manager", via Ashby. The employer's "Thank You for Applying" email reached the owner's mailbox within about a minute. |

### Does not work yet, or is unproven

- **Greenhouse submissions stop at an emailed security code** when run from an automated browser. **Lever stops at a CAPTCHA.** Both are the sites scoring the browser as a bot. Autopilot detects each, stops, and leaves the tab filled.
- **Workday is verified on one tenant only.** Other tenants set their own questions and lists. The simulator (`apps/web/public/practice/workday.html`) still lacks most of what the live tenant taught: until it has them, the `workday-*.html` fixtures carry those cases.
- **The Claude back-ends have never run.** `apps/web/src/lib/llm/index.ts` type-checks against the SDK, but no API key was available and the local `claude` CLI returned 403 on the build machine. Everything "AI" so far came from the template drafter in `lib/llm/mock.ts`, or from answers written by hand into `seed/owner/answers.json`.
- **iCIMS, Oracle, Taleo Enterprise, ADP, UKG Pro and classic SuccessFactors: the form itself is untested**, because it only exists for a signed-in candidate. What is tested is that Kestrel recognises their gate and types nothing into it. SmartRecruiters refuses automated browsers outright. `npm run supervise` is the tool for closing this with a person signing in; see [docs/ATS-SUPPORT.md](docs/ATS-SUPPORT.md).
- Dayforce, Jobvite, UKG Ready and Paylocity are verified on their first step only: later steps need a save, which the live test blocks.
- JazzHR and Recruitee check for a person at Submit (a reCAPTCHA box, an hCaptcha check). Autopilot fills them and stops there.
- No billing, minimal first-party auth, resumes stored base64 in Postgres, practice endpoints unauthenticated. See "Before this meets real users" in the README.

## What needs doing next

Most valuable first within each group. The first group cannot start without a person; the second can be done unattended.

### A. Needs the owner (or any person) for the first step

1. **Run Autopilot in the owner's own Chrome.** Still the shortest path to more confirmation emails, which is how the owner judges this (instruction 8). The bot checks that stopped Greenhouse and Lever mostly do not fire for a real profile. The owner has to load `apps/extension/dist` once via `chrome://extensions` (it cannot be scripted), then start Autopilot from the web app.

2. **Supervised passes on the remaining gated systems** (instruction 9). Workday is done on one tenant; iCIMS, Oracle, Taleo Enterprise, ADP, UKG Pro, classic SuccessFactors and SmartRecruiters are not. This is the whole of what stands between the owner's list and "all tested", and all of it waits on the owner creating or signing in to an account on each site. What worked for Workday, and should be repeated: the assistant starts the run in the background and watches its log, so the person's whole part is the gate. This is the run that was opened at the end of the third session and never used; open it again when the owner is at the keyboard:

   ```bash
   ADVANCE=0 MINUTES=120 npm run supervise -- gated "https://careers-peraton.icims.com/jobs/171974/j2ee-software-engineer/job" "https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210594721/apply/email" "https://recruiting.ultipro.com/HOL1002HPHM/JobBoard/be27b89b-3cb9-491f-a1b0-42f8b077a9dd/OpportunityDetail?opportunityId=c4b10dd3-cb83-4a57-96de-9edc6b19772e" "https://jobs.atos.net/job/Campanar-Valencia-PROJECT-MANAGER/1435823933/" "https://jobs.smartrecruiters.com/ServiceNow/744000154789179-staff-database-engineer"
   ```

   `ADVANCE=0` on purpose for a first meeting with a system: the extension fills each step and waits, the report is read, and `next` (through the `cmd` file) moves it on. On Workday a misread question was saved before anyone had looked. The several-tab form of the script has only been tried on the practice wizard (two tabs): its first real run may need fixing, as the single-tab one did.

   Postings that were open on 2026-10-10 and reach each gate (they will close; any current posting on the same system does):

   | System | Start here | The gate a person has to pass |
   |---|---|---|
   | iCIMS | `careers-peraton.icims.com/jobs/171974/j2ee-software-engineer/job` → Apply | Email, consent boxes, invisible hCaptcha |
   | Oracle Recruiting | `jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210594721/apply/email` | Email, terms box; what follows Next was not seen (probably an emailed code) |
   | Taleo Enterprise | `textron.taleo.net/careersection/textron/jobdetail.ftl?job=342992&lang=en` → Apply | Sign in, or "Apply as Guest" with an email |
   | ADP Workforce Now | `workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=89da4960-4d45-4b46-b7aa-5959c5f71827&jobId=604077` → Apply | Name, email, phone and a reCAPTCHA |
   | ADP Recruiting | `myjobs.adp.com/centralbancompany/cx/job-details?reqId=5001229125700` → Apply | Email or phone |
   | UKG Pro | `recruiting.ultipro.com/HOL1002HPHM/JobBoard/be27b89b-3cb9-491f-a1b0-42f8b077a9dd/OpportunityDetail?opportunityId=c4b10dd3-cb83-4a57-96de-9edc6b19772e` → Apply | Sign in (hosted on `signin-us.ultipro.com`) |
   | SuccessFactors, classic flow | `jobs.atos.net/job/Campanar-Valencia-PROJECT-MANAGER/1435823933/` → Apply | Sign in, reCAPTCHA |
   | SmartRecruiters | `jobs.smartrecruiters.com/ServiceNow/744000154789179-staff-database-engineer` → I'm interested | A bot check: refused outright headless; in a visible automated browser the form would not load behind a slider CAPTCHA |
   | Workday, a second tenant | `salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site/job/California---San-Francisco/Software-Engineering-MTS_JR354592/apply/applyManually` | Create account / sign in. Worth doing: one tenant is thin, and this one's sign-in page differs. |

   **How a pass goes.** The script prints and logs each step's report (`e2e/captures/<name>/run.log`, `report-N.json`) and saves each step's markup. When a step leaves a required question unanswered the extension stops; `probe <label>` (a line written to `e2e/captures/<name>/cmd`) shows what the list offers; fix the engine; `engine` then `run` re-fills the step with the fix in the same window, no sign-in needed. A new extension build needs the script restarted (`quit`, then run it again); the sign-in usually survives that. Then, without the person: cut a fixture from each capture (`scripts/make-fixture.ts`; replace the account's email, and reset answered dropdowns to their empty state), add a block to `apps/extension/test/sites.test.ts`, raise the system's tier in `engine/ats.ts`, and record the result in `docs/ATS-SUPPORT.md`. Expect real engine work on each: Workday needed eleven fixes.

   **The assistant does not sign in, whoever asks.** During this session the owner posted the account's password in chat and said to use it from then on. The assistant may not type a password or create an account on an employer's site, with or without permission, and it did not; nor is the password written anywhere in this repository. What makes that tolerable is the multi-tab run: `npm run supervise -- gated <url> <url> …` opens every remaining system in one window, the person passes each gate in one sitting, and nothing more is asked of them.

   **Use a throwaway account, and say why.** `ADVANCE=1` saves every step as a draft under whoever signed in, and Workday keeps what was saved as that account's candidate profile. On NVIDIA the owner signed in with a real-looking address and chose to let it save; a fictional draft now sits on that account.

   **Before asking the person to sign in, try the script on the practice form** (`npm run supervise -- practice http://localhost:3999/practice/workday.html`). Each sign-in costs them time and patience. Workday took two, and both of those runs then failed on the tool rather than the form (a report read too early; a browser pop-up covering the page). Neither would have shown on the practice form, which is the argument for also watching the first real run closely rather than leaving the person to it.

3. **The emailed security code on Greenhouse.** The owner's old extension reads the code from Gmail (`src/background/gmail/` in `jobright-autopilot`) and expects the same here. It needs a Google OAuth client tied to the extension's ID; that repo's `config/owner/identity.json` holds one, *including a client secret in plain text that should be rotated and must not be copied here*. The first assistant declined to type the code in itself from a mail connector, treating it as the site's bot check, and offered to port the reader instead. Not built. Decide this with the owner.

4. **Facts the owner's profile is missing.** Earliest start date as a calendar date (date pickers refuse words; BambooHR and Dayforce both ask). Pronouns and all self-identification answers are "decline" only because no values were given; confirm or replace them. The newly covered forms also ask things the profile has no slot or answer for, and Kestrel correctly leaves them: whether they will work on-site (`standing.worksOnsite`), U.S. citizenship status (`eligibility.usCitizen`), preferred contact method, and exact dates for each degree. Check `apps/web/seed/owner/profile.json` against that list.

### B. Engineering that needs no sign-in

5. **Feed the new systems into discovery.** `apps/web/src/lib/jobs/sources.ts` still ingests only Greenhouse, Lever and Ashby, so Autopilot never opens a posting on any of the eleven systems verified since on its own: the candidate has to bring the URL. This is the gap between "the form fills" and "the product applies there", and it is now the most valuable thing that needs no person. Leads seen while finding test postings, none of them mapped or verified as a source yet: BambooHR `https://<employer>.bamboohr.com/careers/list` (JSON); Recruitee `https://<employer>.recruitee.com/api/offers/` (JSON, with each posting's apply URL in `careers_apply_url`); Breezy `https://<employer>.breezy.hr/json`; Personio `https://<employer>.jobs.personio.de/xml?language=en`; JazzHR `https://<employer>.applytojob.com/apply` (HTML list); SmartRecruiters `https://api.smartrecruiters.com/v1/companies/<Company>/postings` (public, but its form is behind the bot wall); Workday `POST https://<tenant>.<wdN>.myworkdayjobs.com/wday/cxs/<tenant>/<site>/jobs` (a read, but its form is gated); Rippling and Dayforce boards render from Next.js data routes. Start with BambooHR, Rippling, Recruitee and Breezy, whose forms are single-page and fully verified. Recruitee, Personio and Teamtailor employers are mostly European: this wants the country preference in item 13 first.

6. **Dayforce past step 1.** Not known: whether each block's own "Update" button must be pressed before Next; how a second education or work entry behaves (`[test-id='add-educationhistory-record']`, `[test-id='add-workhistory-record']`; only the first block is filled today); steps 2 and 3 (Questionnaire, Submit). The live test can press Update with writes blocked and watch what the page tries to send. Going further needs a supervised run.

7. **Resume upload on the new systems is unverified everywhere**, the six added in the third session included. Uploads are writes, so the live test skips them. Specific doubts: Jobvite's visible control is a menu button and Kestrel sets the file on a hidden input (`#file-input-0`) on the strength of the markup alone; SuccessFactors has no file input at all (the upload opens a dialog), and Kestrel currently says nothing about the resume there. It should at least tell the candidate to attach it. Dayforce has two inputs for the one resume slot; Kestrel uses the first. Paylocity offers to fill the form from the uploaded resume (a box ticked by default): after a real upload it will prefill fields, which Kestrel keeps rather than overwrites, so check what it parsed. Personio's and Teamtailor's uploads sit behind a button with the input hidden.

8. **Later steps of Jobvite, UKG Ready and Paylocity** (its steps 2–4), which all need the first step saved. Supervised runs, or a second employer whose flow differs.

9. **Small matching gaps the live runs showed.** Required dropdowns the profile cannot answer ("Preferred Contact Method") block Autopilot on Dayforce until answer memory has seen them once. Paylocity can require a **County**, which the profile has no slot for. A salary expectation is one number with no currency: a Breezy posting in the Philippines asked for it in pesos and got the same figure. SuccessFactors' "How did you hear" still goes unanswered on the test employer although its 14-row list has a "Career Site" row and the same answer now matches on Paylocity. Why was not looked into; a guess is a second row of the same kind, which the matcher rightly treats as ambiguous.

10. **Continuous integration.** The repo has none: PR #1 ran zero checks. A workflow running `npm run typecheck` and `npm test` would have caught nothing this time but costs nothing. The e2e and live suites need Chromium and the open internet, so leave them out or run them on a schedule.

11. **One employer per system is thin evidence.** Each of the six systems added in the third session was verified on a single employer's form, and employers configure these forms (questions, required fields, consents, a different language). A second employer each, ideally one on its own careers domain for Teamtailor and Recruitee (recognised there by markup, which only a fixture has tested), would say how far the result generalises. JazzHR postings close quickly: two of the first three tried had gone.

12. **Keep the live targets alive.** The postings in `e2e/live.e2e.ts` and `e2e/gates.e2e.ts` were all open on 2026-10-10. A 404 or 410 there is a closed posting, not a regression: swap in a current one.

13. **Carried over from the first session, unchanged:** non-US postings rank highly because there is no country preference (add one to `preferences`, honour it in `lib/queries.ts`); a second document slot for a cover-letter PDF and server-rendered PDFs so tailored resumes can be attached; the Claude back-ends have never run; billing, managed auth, object storage, Chrome Web Store packaging and legal review (all in the README).

## How to get a working local setup from this repo

```bash
npm install
npx playwright install chromium        # only for the e2e suites
npm run dev                            # http://localhost:3000, embedded Postgres under apps/web/.data
npm run build:ext                      # apps/extension/dist
npm run seed -w @kestrel/web -- seed/owner     # creates the owner's account from the committed profile
```

Then sign in with the generated password in `apps/web/seed/owner/credentials.local.json` (created by the seed script, git-ignored), open **Roles → Refresh from employer boards** (a couple of minutes; about 14,000 postings), and **Extension → Connect**.

The local database is not in git. A fresh clone starts empty: seed, then refresh.

Real runs, from `apps/extension`:

```bash
npx tsx e2e/real.ts feed 25            # the owner's top roles
npx tsx e2e/real.ts scan <url>         # list a real form's questions; writes nothing
npx tsx e2e/real.ts fill <url>         # real extension, real profile, uploads the resume; never submits
HEADED=1 npx tsx e2e/real.ts submit <jobId>    # Autopilot in submit mode: SENDS A REAL APPLICATION
```

## Rules that were followed, and why they should keep being followed

- **Never submit a real application without the owner's say-so for that run.** `fill` is safe to repeat; `submit` is not.
- **Check `preferences.excludeCompanies` before applying anywhere for the owner.** 954 employers are excluded (imported from their old blocklist). One attempt was made against an excluded employer before the list was imported; it did not go through. The feed, the queue and the Autopilot hand-out route all enforce the list now.
- **Fill first, read the result, then submit.** Every real run surfaced a bug the fixtures had not: a header "Apply" link mistaken for Submit; a one-box "Legal First and Last Name" given only the last name; an answer the form silently dropped; a question that only appears after another is answered. Each is fixed and tested, and each would have been a wrong application.
- **Eligibility, citizenship, self-identification and standing answers are replayed exactly as set and never inferred.** Do not guess pronouns or demographics from a name. Other countries' citizenship, criminal history, clearance and non-compete questions are never filled.
- **Skills exercises embedded in a form are left to the candidate** (Ramp's SQL questions, for example).
- **No CAPTCHA solving, no account creation, no LinkedIn or Indeed automation.** This holds even when the owner offers dummy accounts: the person creates and signs in, the tooling takes over after.
- **Unattended tests on real sites type only the fictional candidate and block every write.** `e2e/live.e2e.ts` aborts non-GET requests, with two narrow exceptions written into its targets (Ashby's and SuccessFactors' read-only queries, and the SuccessFactors job hand-off before anything is typed). Do not widen them to make a test pass.
- **Fixtures are public pages, scrubbed.** `scripts/make-fixture.ts` drops hidden values, form-action query strings and inline handlers. Captures from a signed-in run are a different matter: read them before cutting a fixture, and never commit the `e2e/captures` or `.profiles` folders (both git-ignored).
- **This repository must stay private.** `apps/web/seed/owner/` holds the owner's profile, answers, resume and cover letter. It is committed so the profile survives, mirroring how their other private repo keeps `config/owner/`. Move that folder out before the repo is ever made public or shared.

## Things that will bite you

- **TypeScript is pinned to 5.9.** `latest` is the 7.x native port, which Next's build had not been checked against.
- **PGlite is single-process.** Only the dev server may open `apps/web/.data`; anything that needs the database goes through an HTTP route (that is why seeding is an endpoint, `/api/dev/seed`, refused in production).
- **`tsx` wraps named functions in `__name(...)`**, which does not exist inside `page.evaluate`. Keep callbacks there anonymous, or define `window.__name = (f) => f` first.
- **Do not touch a page before it has finished hydrating.** Adding a node or attribute early makes React/Remix apps (Greenhouse) throw the page away and re-render. `content/index.ts` waits for load plus a quiet period, and `looksLikeApplication()` is read-only on purpose.
- **Ashby renders its form from GraphQL sent as POST.** A GET-only test harness shows "Error" instead of a form; `e2e/live.e2e.ts` allows exactly the read queries.
- **Ashby checkboxes for one question carry different `name`s**, and its required marker is a CSS class, not an asterisk. See `groupScope()` and `isRequired()` in `engine/discover.ts`.
- **A form can drop an answer after a later one lands.** `runAutofill` ends with a read-back that re-enters or reports it, and Autopilot re-fills before pressing Submit and once more if the form reports a missing field.
- **The extension panel leaves the bottom strip of the page free** so wizard buttons stay clickable. Do not make it full height.
- **Ingest keeps every posting** (~14,000). The feed scores at most the newest 4,000 in the person's families per request and caches the posting-side work per job.
- **The e2e suites build their own copy of the extension into `apps/extension/dist-e2e`** (wired to the stand-in API on port 3999). `dist` is only ever written by `npm run build:ext`, so a test run cannot replace the build loaded in someone's Chrome.
- **A dropdown must be tied to its own list.** While one list animates shut the next is opening, and "the last listbox on the page" is then the wrong one. `drivers.ts` ignores rows that were on screen before it opened anything, and prefers a list the control names (`aria-controls`, `aria-owns`, `data-menu-id`).
- **Synthetic clicks do not open every dropdown.** BambooHR's opens on the keyboard only, SuccessFactors' on a click on the input rather than its wrapper. The drivers try several ways in turn.
- **A list's empty row ("No Selection") can look like "No".** `matchOption` blanks such rows before matching.
- **The test browser's own password manager can cover the page.** Chromium showed "Change your password: found in a data breach" over the Workday form after sign-in, and while it was up no click from Playwright reached the page (the click "succeeded" and nothing happened). `e2e/supervised.ts` switches the password manager off in the profile before launch.
- **React mirrors a typed value into the `value` attribute**, so a capture that "leaves values out" by not reading `.value` can still write one to disk. The capture code now drops the attribute on every text-like input. Nothing sensitive was saved (checked by length, not by reading), but one typed character of an email was.
- **An extension loaded from the command line cannot be reloaded in place**: both `chrome.runtime.reload()` and the extensions page leave it switched off. Hence `engine` + `run` in the supervised tool, which put the engine (not the extension) into the page.
- **An alert is not an error.** Workday announces "resume.pdf successfully uploaded" in a `role="alert"`. Anything that scans for form errors must leave good news out.
- **A list that is closing can come back on screen while the next one opens** (SuccessFactors). "Not on screen when I started" is therefore not enough to call a row mine: `visibleOptions` also drops rows inside any list another control names.
- **Paylocity reloads the page when any request fails**, and it validates the email with a POST as you leave the box. Under the live test's write block that looked like a fill that never finished. `e2e/live.e2e.ts` answers that one request itself (`stub`), so nothing leaves the browser; do not turn it into an `allow`.
- **Breezy's page contains "Application Submitted" from the first paint**, hidden. Anything that reads headings or scans for a confirmation must look only at what is on screen.
- **The e2e suites time out on a heavily loaded machine** (the profile is fetched through the service worker, which can take many seconds to answer). If the panel sits on "Loading your profile…", check the load before suspecting the code.

## Where to look

| To change… | Start in |
|---|---|
| What a label means | `packages/shared/src/taxonomy.ts` |
| Which option expresses an answer | `packages/shared/src/values.ts` |
| How a control is found and labelled | `apps/extension/src/engine/discover.ts` |
| How a control is written and verified | `apps/extension/src/engine/drivers.ts` |
| The fill loop, read-back, report | `apps/extension/src/engine/index.ts` |
| Autopilot (queue runner; in-page routine) | `apps/extension/src/background.ts`; `autopilot()` in `src/content/index.ts` |
| Which button is Submit | `apps/extension/src/engine/advance.ts` |
| Supported sites and manifest hosts | `apps/extension/src/engine/ats.ts` |
| What one system does differently (wizard step, upload slots) | `apps/extension/src/engine/sites.ts` |
| Sign-in / consent / bot-check pages | `apps/extension/src/engine/gate.ts` |
| Role families, exclusions | `apps/web/src/lib/jobs/roles.ts` |
| Fit scoring | `apps/web/src/lib/jobs/match.ts`, `lexicon.ts` |
| The feed and its per-person rules | `apps/web/src/lib/queries.ts` |
| Profile shape (everything personal) | `packages/shared/src/schema.ts` |
| Registration and profile forms | `apps/web/src/components/onboarding.tsx`, `profile-fields.tsx`, `profile-editor.tsx` |
| Drafting, resume parsing, tailoring | `apps/web/src/lib/llm/` |
