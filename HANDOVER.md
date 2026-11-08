# Handover

For whoever picks this up next, human or AI. First written 2026-10-09 at the end of the first build session; updated the same day at the end of the second (ATS coverage, [PR #1](https://github.com/EngineeringEverday/kestrel/pull/1)), on 2026-10-10 at the end of the third (the six smaller systems and Workday on a live tenant, [PR #2](https://github.com/EngineeringEverday/kestrel/pull/2)), and later that day at the end of the fourth (the ten largest systems, a dry run of the whole journey on 891 real postings, and accounts on employers' sites) and the fifth (answers drafted from the owner's own history by a free model, for the owner's account only). The fourth and fifth went in together as [PR #3](https://github.com/EngineeringEverday/kestrel/pull/3), branch `dry-run-at-scale`. Read this before the README: the README describes the product, this describes its true state and what the owner expects.

## Next time you job-hunt: the owner's checklist (8 November 2026)

Everything Kestrel knows about you is in this private repo (`apps/web/seed/owner`): profile, standing answers, 255 saved answers to application questions, résumé, cover letter and story bank. **No password or key is in the repo**: each one below is typed once on the machine.

1. `git clone https://github.com/PrabPM/kestrel.git` (or `git pull` in the old copy), then double-click **Start Kestrel.command**. It installs, copies `apps/web/.env.owner.example` to `.env.local` if there is none, builds the extension, starts the app on http://localhost:3000 and loads your profile and answers.
2. Kestrel's own sign-in password is generated into `apps/web/seed/owner/credentials.local.json` (git-ignored). Copy that file from the old machine to keep the same one.
3. Chrome → `chrome://extensions` → Developer mode → Load unpacked → `apps/extension/dist`. In Kestrel: **Extension → Connect**.
4. Type in yourself, once, on the new machine:
   - your employer-site password, and the older one in **Older password**, under Profile (or the extension popup). The older one is tried only on sign-in forms where an account already exists, never to create one.
   - **Connect Gmail** under Profile, so emailed codes are found.
   - optionally `ANTHROPIC_API_KEY` in `apps/web/.env.local`, with `KESTREL_AGENT=anthropic`. Until then the stand-in answers open questions from your record.
5. **Roles → Refresh from employer boards**, then **Autopilot → Start**. Keep the Chrome window on screen, not covered by another window, while it runs: Workday and SmartRecruiters do not finish a step in a tab Chrome is not drawing.
6. Before you stop, double-click **Save profile and answers.command**, then commit `apps/web/seed/owner` and push. The next start picks up where this one ended.

**If you read one section, read "What needs doing next".** For the latest state (30 October 2026: 112 real submissions, which applicant systems run unattended and which do not, and where everything is stored) read the last section, "Session of 30 October 2026".

**Where it stands, in one minute (2026-10-10, after PR #3):**

- **Discovery** reads the ten largest applicant systems: 615 employers' boards, Workday first.
- **The whole journey ran unattended on 891 real postings** with every write blocked (`npm run dryrun`). On the open forms (Greenhouse, Lever, Ashby) Submit was pressed on 29%; the other 71% stopped on a required question only the candidate could answer. On the gated systems every sign-in, consent or bot-check page was recognised.
- **Creating an account on an employer's site and signing in** is built and tested on the practice form. It has never run on a live site. Only the owner can run that first proof (A1).
- **Answering those required questions from the owner's own story bank, through a free model,** is built and limited to the owner's account. **No real model has drafted an answer yet**: it waits on the owner's OpenRouter key and on three facts in their documents that they have to settle (A2).
- **Other accounts** get the built-in drafter. Bring-your-own-key for them is designed, not built (B0).
- One real application has ever been submitted (Harvey, third session). Nothing was submitted, and no account was created, in the fourth or fifth.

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
7. ~~Free-text answers are written by the assistant for now, not by a model API.~~ Superseded by 13.
8. They judge success by confirmation emails arriving in their inbox, not by test output.
9. Workday, iCIMS, SmartRecruiters, Oracle Recruiting, Taleo, SAP SuccessFactors, Jobvite, BambooHR, ADP, UKG, Rippling and Dayforce "all tested out 100%" (second session). Dummy accounts on employers' systems are fine with them for this. See the next section for how far that got and why it stopped where it did.
10. "I need to make a full fledged startup and so need to dry run on much higher set of forms! and they should start from discovery to submission with complete automation!" (fourth session). `npm run dryrun` is the answer to this; see "What the fourth session did".
11. "We need to test the top 10 ATS job portals. Team Tailor is definitely not the biggest. Also, you need to cover Workday and the other nine largest platforms so that my tool becomes the market's best and handles everything from start to finish without any user intervention. That is the goal." **The ten largest systems come first, Workday first among them; the small ones are not where they want time spent.** The ten taken are in `SOURCES` (`apps/web/src/lib/jobs/sources.ts`, `top: true`): Workday, SAP SuccessFactors, Oracle Recruiting, iCIMS, Greenhouse, Lever, Ashby, SmartRecruiters, ADP, UKG.
12. "We'll also ask for automating the signup processes when user create profiles… so all these details get filled and then automatically filled and proceed to form fill." Kestrel now creates the candidate's account on an employer's site and signs in to it (Profile → Employer-site accounts; asked for at registration). The owner gave their own details in chat: the email is their profile email, the user name is in `apps/web/seed/owner/profile.json` (`account.username`). **They also gave a password. It is not in this repository and must never be**: it has to be typed, by them, into the extension (toolbar button, or the app's Extension page), which keeps it in their browser. It has now been pasted into a chat twice; they have been told to change it.

13. "For employer-specific questions then use free AI - API that's currently available on market with the context necessary like an RAG of all my work and history and then background calls to it so it answers those questions in human way without AI fluff or sentences… maybe use openrouter, opencode or the likes which host many hundreds of models so it's easy to swap as promotions change" (fifth session). Built: see "What the fifth session did".
14. "Ensure that it's specific to my profile and not for other users - we will have a BYOK model for them and just suggest if they can use such techniques to reduce costs." **The free-model key answers for the owner's account only** (`KESTREL_OWNER_EMAIL`). Other accounts will bring their own key; that is not built. They are shown one suggestion about keeping the cost down (History page).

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

## What the fourth session did

Asked for a dry run of the whole journey on far more forms, then (twice, mid-run) redirected: the ten largest systems, Workday first, no user intervention; and sign-up automated. Five things came of it.

**1. Discovery for the ten largest systems, and nine smaller ones.** `sources.ts` read three systems; it now reads nineteen, from each vendor's own public listing (a JSON feed where there is one, the employer's list page or XML feed where there is not). `BOARDS` went from 76 employers to 615, found through the Common Crawl index and each checked against its live listing that day: Workday 92, Greenhouse 142, Ashby 115, SmartRecruiters 66, Oracle 41, ADP 41, UKG 41, SuccessFactors 29, Lever 28, iCIMS 11. One refresh now finds about 62,911 on the ten largest alone (counted with each employer capped at 80 on the systems that page; the app's own cap is 400) postings (each employer capped at 400, newest first). Three things worth knowing:
   - **Greenhouse's own page for a posting sends the visitor on to the employer's careers site** when the employer has one (Roblox, Duolingo, Stripe, Coinbase, Okta, Dropbox, Pinterest…: 12 of the 42 employers the product had). The extension does not run there, so Autopilot sat four minutes and gave up. The apply address is now Greenhouse's embeddable form, which every employer has.
   - **Ashby employers can switch off Ashby's own pages** (Cursor, PostHog): the address the API gives says "Page not found". The same address with `?embed=js` serves the form for all of them.
   - **SuccessFactors postings live on the employer's own careers domain**, where the extension does not run and where the Apply link only works with that site's session. The same postings, and a way in to the form, are on SuccessFactors' own host (`career5.successfactors.eu/career?company=…&career_ns=job_listing_summary&resultType=XML`); the company id and host are in each careers site's page source (`ssoCompanyId`, `ssoUrl`).
   - ADP and UKG listings do not name the employer. Those postings have an empty company. Nothing is lost on safety (see 4), but the feed shows a blank. A map from board to employer name is needed.

**2. `npm run dryrun`: the journey, end to end, on real postings, with nothing sent.** It reads every board with the product's own fetchers, ranks with the product's own fit scoring, hands the postings to the built extension's own Autopilot through a stand-in API, and lets Autopilot run in **submit mode**: open, press the posting's Apply if the form is behind it, fill, draft, press Next, press Submit. The browser aborts every request that is not a plain read, for the whole run, so Submit ends at the browser's edge; the report says what the form tried to send. Uploads are answered locally in the shape each system's storage answers in (Greenhouse, Ashby, Workable, Rippling, Teamtailor), because a form whose upload failed will not submit. What it cannot do: anything that needs a real write. So a sign-in page is as far as it gets on a gated system, and step 1 is as far as it gets on a wizard that saves between steps.

   The last run (`top10`, 2026-10-10, the candidate with every standing answer set, the template drafter):

   | System | Employers | Postings run | Outcome |
   |---|--:|--:|---|
   | Workday | 92 | 92 | **gate reached and recognised on 80 of 92**; 12 ask for no account and start by opening a draft on the employer's side, which a dry run stops |
   | SAP SuccessFactors | 29 | 29 | **gate reached and recognised on 20 of 29**; 7 showed the form itself (quick apply): filled, stopped on a required question; 2 showed neither (a posting taken down, an error page, or no Apply control found) |
   | Oracle Recruiting | 41 | 41 | **gate reached and recognised on 41 of 41** |
   | iCIMS | 11 | 11 | **gate reached and recognised on 11 of 11** |
   | Greenhouse | 142 | 284 | form reached on 284 of 284; **70 (25%) sent**: Submit pressed and the application stopped on its way out; 214 stopped on a required question; none refused at Submit |
   | Lever | 28 | 56 | form reached on 56 of 56; **20 (36%) Submit pressed**, the form called its bot check before sending; 36 stopped on a required question; none refused at Submit |
   | Ashby | 115 | 230 | form reached on 230 of 230; **75 (33%) Submit pressed**, the form called its bot check before sending; 155 stopped on a required question; none refused at Submit |
   | SmartRecruiters | 66 | 66 | **gate reached and recognised on 65 of 66**; 1 showed neither (a posting taken down, an error page, or no Apply control found) |
   | ADP Workforce Now | 41 | 41 | **gate reached and recognised on 39 of 41**; 2 showed neither (a posting taken down, an error page, or no Apply control found) |
   | UKG Pro | 41 | 41 | **gate reached and recognised on 40 of 41**; 1 showed neither (a posting taken down, an error page, or no Apply control found) |

   On the three systems that show their form to a visitor (Greenhouse, Ashby, Lever: 570 postings from 285 employers) the form was reached every time, **165 (29%) went all the way to Submit with nothing left for the candidate**, 405 (71%) stopped on a required question, and none was refused by the form at Submit. The first run of the day, on the same three systems before any of this session's fixes, got 8% through. On the seven systems that put the form behind an account, an email check or a bot check (321 postings), Autopilot reached that page and recognised it on 296; a dry run goes no further there, because getting past it is a write.

   Read the report before the code: [docs/DRY-RUN-2026-10-10.md](docs/DRY-RUN-2026-10-10.md) is a copy kept in the repository; the live one is `apps/extension/e2e/captures/dryrun/top10/report.md` (git-ignored, with a screenshot and the page of every run beside it; `npm run dryrun -- --report=top10` rebuilds it, `--retry=top10:needs_candidate` reruns the ones that stopped). Its table of required questions that stopped Autopilot is the to-do list for the taxonomy.

**3. What the runs taught the engine** (each with a test):
   - **A wrong answer, silently entered.** Greenhouse's education block asks "Start date year"; it was filled with the year the candidate can start work. The block's controls are numbered, not named (`school--0`, `start-month--0`; the employment block: `company-name-0`, `start-date-month-0`, `current-role-0_1`), and are now read as education and work history, with the month chosen from its list and the year typed.
   - **A yes-or-no question is never asking for a country, a school or an email address**, however many of those words it contains. "In the past 5 years, have you been employed by any government body (federal, state…)?" was being read as "which state do you live in?"; "Do you need a work visa to work in the country…?" as "which country?". `classifyField` now takes the options (or, for a list that loads when opened, the wording) into account. The same words asked as "which…" still map.
   - **Lists that ask the profile's question in their own words.** "Can work for any employer / for current employer / seeking authorization"; "Yes, no restriction / Yes, but I will need sponsorship / No"; "I live here / I will relocate / No"; "Are you based in the US or Canada?". `resolveChoice` picks the one row consistent with what the candidate set, and none when two could be. **A plain Yes and No are never read this way**: under "do you need sponsorship?" they mean the opposite, and an early version of this answered Yes. The existing Lever and SuccessFactors tests caught it; there is now a test of its own.
   - **"How did you hear about us?"** takes the employer's own site by any name ("Fluidstack Website", "Company carreer page"), and "Other" when the list has nothing nearer.
   - **A third row is not a second yes.** "Yes / No / Complicated" and "Yes / No / I already live there" defeated the yes-or-no matcher.
   - **Legal questions can be answered once, in the profile**: non-compete, background check, conviction, conflict of interest, security clearance, "U.S. person", country of citizenship, LGBTQ+ and transgender self-identification. On the first large run these stopped about one application in six. Only the plain form of each question maps; anything worded the other way round, or asking for details, is still never filled. Nothing is inferred except that a U.S. citizen is a U.S. person.
   - **The posting is not always the form.** Autopilot presses the posting's own Apply (BambooHR, UKG, iCIMS inside its frame, SuccessFactors, ADP, SmartRecruiters), once, and never "Apply with LinkedIn".
   - **A silent tab is given 75 seconds, not four minutes**, and a run that goes quiet after Submit was pressed is reported as "check your email", not as a failure to try again.
   - **The extension checks the excluded-employer list itself**, against the name on the page, before it types anything or makes any account.

**4. Accounts on employers' sites.** `engine/account.ts`, wired into Autopilot and into the panel. With Profile → Employer-site accounts set to yes and a password saved in the extension, a sign-in page is no longer where Kestrel stops: it takes the email route on a chooser, creates the account the first time (email, the password twice, the terms box if acknowledgements are allowed), signs in after that, and carries on into the form. It knows the pages of Workday, iCIMS, Oracle, Taleo, SuccessFactors, UKG and ADP from the fixtures cut in the second session. What it will not do, by construction and by test: try a password twice; use "Sign in with Google / LinkedIn"; type in the box "for robots only"; answer a CAPTCHA; act on anything but a candidate's page (ADP and SuccessFactors serve employers' own staff from the same hosts); or go on when the site says it has emailed a link or a code.

   **This has run on the practice form and on fixtures. It has never run on a live site.** The assistant may not create an account or type a password on an employer's site, and that includes starting a run built to do it. The first live proof is the owner's: see "What needs doing next", A1.

**5. Workday, with what is now known.** 92 Workday employers were opened from discovery. On 80 the posting's `/apply/applyManually` address shows the sign-in (a page of sign-in buttons on some, Create Account first on others); every one was recognised. **On 12 (13%) no account is asked for at all**: the page opens a draft application as a guest (`POST …/jobpostings/<job>/jobapplications`) and loads step 1 from it. Adobe, JLL, Meijer and Trafigura are among them. The dry run stops that request, so their form has not been seen yet; on a real run Autopilot would be straight into "My Information". The form itself is still verified on one tenant (NVIDIA, third session). What changed for Workday this session is everything around the form: its employers are discovered, its sign-in is something Kestrel can now get through for a candidate who allows it, and the practice form has those pages.

Run at the end, after the last change: `npm test` (47 in `packages/shared`, 112 in `apps/extension`), `npm run typecheck`, the account end-to-end test (`e2e/account.e2e.ts`, six scenarios). Not run: `npm run test:live` and `npm run test:gates` against the new build (the dry run covers the same ground on far more postings), and `npm run test:journey` — see "Things that will bite you" for why its board refresh now needs a cap.

## What the fifth session did

Instructions 13 and 14. Same branch as the fourth session (`dry-run-at-scale`); the two were committed and merged together as PR #3 when the owner asked for it.

**1. Any model behind one key (`apps/web/src/lib/llm/index.ts`).** A new back-end, "gateway": anything that speaks the OpenAI chat-completions protocol. Presets for OpenRouter and OpenCode Zen; any other base URL works. No model name is in the code. With `KESTREL_LLM_MODELS` unset the gateway's own listing is read (cached six hours), the free text models are ranked by size, JSON support and age, the best four are tried in turn and then the gateway's "any free model" router. A model that returns 429, an error, an empty reply or the wrong shape is put last for 10 to 60 minutes. If none answers, the built-in drafter answers instead, so a form never gets nothing.

**2. Owner only (`backendFor`).** The gateway and the local CLI are used for the emails in `KESTREL_OWNER_EMAIL` and for nobody else. With that variable unset the gateway is used by no one. A caller that passes no email gets "what anyone gets", which is never the gateway. Other accounts get the Anthropic key if the server has one (unchanged from before, plan limits apply), else the built-in drafter. `apps/web/.env.local` now exists on the owner's machine with their email and an empty `OPENROUTER_API_KEY=` line.

**3. The candidate's history (`lib/llm/knowledge.ts`, the `documents` table, migration `0002`, the History page).** Documents are cut along their headings into passages; a chapter is one story or one project. For each question the best chapter is chosen, then its opening and its best passages, about 480 words a question and 1,900 a form. The search is BM25 over words, so it runs locally and sends nothing. The README section "Drafting from the candidate's own history" lists the conventions it reads (finder tables, cautions, unsettled facts, work against personal project, proposals).

**4. The owner's two documents are in `apps/web/seed/owner/knowledge/`**, imported with `scripts/import-knowledge.mjs` from `EngineeringEverday/pm-ai-master-library`: the Paytm story bank (work, 30,500 words, 284 passages) and the portfolio briefs (personal projects, 14,600 words, 137 passages). Navigation sections were left out; no fact was reworded. `npm run seed -w @kestrel/web -- seed/owner` loads them. **76 facts in them are listed by their own author as unsettled, and Kestrel holds every one back.** 14 of those dispute a figure, and an answer that states such a figure next to its subject has that sentence removed. The History page lists them per document. The ones that will cost the owner most until settled are in "What needs doing next", A2.

**5. How a draft is made to read (`lib/llm/voice.ts`).** The prompt carries the voice rules. The reply is not trusted to have followed them: markdown, list markers, dashes, semicolons, exclamation marks, "leverage", "utilize", openers and sign-offs are removed by rule; an answer with a figure that is nowhere in the profile, history or posting is dropped whole; "300K" and "300,000" count as the same figure. The built-in drafter's sentences go through the same clean-up.

**6. Background calls (`app/api/ext/draft/route.ts`, `background.ts`).** POST answers within 1.5 seconds if the model is quick, otherwise with a ticket; the extension's worker asks again every two seconds for up to 110 seconds. The same questions for the same posting within the hour are answered from memory, with no second model call.

**7. A wrong answer in the built-in drafter, found on the way and fixed.** It answered every "years of experience" question with the candidate's total years, including "years with Snowflake" and "5+ years with Kubernetes?". It now gives total years only for experience at large or for the candidate's own trade as their job titles show it, and otherwise leaves the question for the candidate. The journey test saves the one practice-form answer this now requires. **This will lower the dry run's "Submit pressed" share a little; every answer lost was a guess.**

**What was verified, and what was not.** `npm test`: 47 shared, 112 extension, 48 web (new: who gets which back-end, model choice and fallback against a stand-in gateway, the clean-up rules, retrieval, held figures, the draft route for owner and for another account). `npm run typecheck`. `npm run test:e2e` and `npm run test:journey` pass. The owner's seed was loaded into the local app and the History page checked in a browser. **No real model has drafted a single answer.** There is no key on the build machine. One keyless public endpoint answered a one-line request (wrapping its JSON in a code fence, which the parser handles) and then refused the real prompt with "daily token quota exceeded". So the prompt's effect on a free model's writing, and how often free models hold the JSON shape, are unmeasured. Expect to tune `DRAFT_SYSTEM` on first contact.

## Where things stand

### Works, with evidence

| Area | Evidence |
|---|---|
| Field taxonomy, option matching, answer memory | `npm test` — 47 tests in `packages/shared` |
| Autofill engine on real Lever, Greenhouse, Ashby, Workable, Rippling, BambooHR, Dayforce, Jobvite, SuccessFactors, Taleo Business Edition, UKG Ready, Paylocity, JazzHR, Teamtailor, Recruitee, Breezy and Personio markup | `npm test` — 112 tests in `apps/extension`, fixtures cut from live forms (Workday's from the signed-in run) |
| Discovery on the ten largest systems | `npm run dryrun` reads every board first: 606 of 606 employers' boards answered on 2026-10-10 |
| **The whole journey, unattended, on real postings**: found, ranked, opened, filled, Submit pressed, the application on its way out when the browser stopped it | `npm run dryrun` — see "What the fourth session did" for the numbers per system |
| Creating an employer-site account, signing in to it, and carrying on into the form | `npm test` (the real sign-in pages of seven systems, as fixtures) and `npm run test:e2e` (`e2e/account.e2e.ts`: the practice Workday form with account pages in front). **Not on a live site.** |
| The same engine on live forms of sixteen systems, writes blocked | `npm run test:live` — no failed fields on any of them (2026-10-10) |
| Recognising the sign-in / email / consent / bot-check page on the twelve systems that have one | `npm run test:gates` — all recognised on live sites; 13 fixtures in `apps/extension/test/fixtures/gates` |
| Workday-style multi-step forms | `npm run test:e2e` — real Chromium, built extension, practice wizard served under a `*.myworkdayjobs.com` URL; includes the extension pressing Next itself and stopping where the candidate is needed |
| Workday itself, all five steps, Submit not pressed | Supervised run on NVIDIA's tenant, 2026-10-10: logs under `apps/extension/e2e/captures/workday/` (git-ignored), fixtures in `test/fixtures/workday-*.html` |
| Whole product: sign-up → resume → live roles → ranking → connect extension → Autopilot → submit → tracker | `npm run test:journey` (needs `npm run dev` running) |
| Choosing a model back-end per account; the free-model key reaching the owner's account and no other | `npm test` — `apps/web/test/llm.test.ts`, `draft-route.test.ts` |
| Picking the right story from a candidate's history for a question, with its cautions, and holding back unsettled facts | `npm test` — `apps/web/test/knowledge.test.ts`; on the owner's documents, `npm run drafts -w @kestrel/web -- seed/owner --prompt "…"` shows what would be sent |
| Real forms, real profile, no submit | `apps/extension/e2e/real.ts fill` on Greenhouse, Lever, Ashby postings: no failed fields |
| **One real application submitted by Autopilot** | Harvey, "Innovation Product Manager", via Ashby. The employer's "Thank You for Applying" email reached the owner's mailbox within about a minute. |

### Does not work yet, or is unproven

- **Greenhouse submissions stop at an emailed security code** when run from an automated browser. **Lever stops at a CAPTCHA.** Both are the sites scoring the browser as a bot. Autopilot detects each, stops, and leaves the tab filled.
- **Three of four open-form applications still stop on a question only the candidate can answer** (see the dry-run report). Most are the employer's own screening questions ("Do you have 5 years' experience selling medical devices?", "Why us?"). The template drafter recognises a handful of shapes; a model would answer many of the rest from the profile. No model has ever run here (next bullet but one).
- **Employer-site accounts have never been created or signed in to on a live site.** Built against fixtures and the practice form only.
- **Workday is verified on one tenant only.** Other tenants set their own questions and lists. The simulator (`apps/web/public/practice/workday.html`) still lacks most of what the live tenant taught: until it has them, the `workday-*.html` fixtures carry those cases. It does now have the account pages (`?account=1`).
- **No model has ever written a draft.** The gateway client and the Claude client are tested against stand-ins only; no API key has been available. Everything "AI" so far came from the built-in drafter in `lib/llm/mock.ts`, or from answers written by hand into `seed/owner/answers.json`. See A2.
- **Other accounts cannot bring their own key yet** (instruction 14). They get the built-in drafter, and their History documents are stored but not used.
- **Draft tickets live in the server's memory.** Right for one server. Behind several instances a poll can land on an instance that never saw the ticket; they then belong in the database.
- **iCIMS, Oracle, Taleo Enterprise, ADP, UKG Pro and classic SuccessFactors: the form itself is untested**, because it only exists for a signed-in candidate. What is tested, now on dozens of employers each, is that Autopilot gets from a discovered posting to their gate, recognises it, and (without the candidate's leave) types nothing into it. SmartRecruiters refuses automated browsers outright. `npm run supervise` is the tool for closing this with a person signing in; see [docs/ATS-SUPPORT.md](docs/ATS-SUPPORT.md).
- **The extension runs only on the applicant systems' own hosts.** Where the form is on the employer's own domain (a careers site that builds its own form on Greenhouse's API, as Duolingo and Waymo do; Teamtailor and Recruitee employers on their own domain), Autopilot opens the tab and nothing happens. Discovery now avoids every such address it knows of. Running anywhere would take an "all sites" permission, which is the owner's call (A6).
- **ADP and UKG postings carry no employer name** (their listings do not give one).
- Dayforce, Jobvite, UKG Ready and Paylocity are verified on their first step only: later steps need a save, which the live test blocks.
- JazzHR and Recruitee check for a person at Submit (a reCAPTCHA box, an hCaptcha check). Autopilot fills them and stops there.
- No billing, minimal first-party auth, resumes stored base64 in Postgres, practice endpoints unauthenticated. See "Before this meets real users" in the README.

## What needs doing next

Most valuable first within each group. The first group cannot start without a person; the second can be done unattended.

### A. Needs the owner (or any person) for the first step

1. **Run the account automation on a live Workday, in the owner's own Chrome.** This is the one thing between "built" and "works", and only they can do it: the assistant does not create accounts or type passwords on employers' sites, and does not start a run that will. What they do, once:
   - `npm run build:ext`, load `apps/extension/dist` at `chrome://extensions` (it cannot be scripted), connect it from the app's Extension page;
   - type the job-site password into the box on that page (or the toolbar popup). It stays in that browser. **Use a new one**: the old one has been pasted into a chat twice;
   - queue two or three Workday postings from different employers, Autopilot in **review** mode, and start it. One where they already have an account with that password (NVIDIA, from the third session) and one where they do not.

   What to look at, and bring back: each run's receipt on the Autopilot page, and for any that stopped at the account page, what the page said. Expect real fixes: the form itself took eleven on the first tenant. Known unknowns: what a tenant shows after Create Account (straight into the application, or "verify your email": the second is recognised and stops); tenants whose first page is the chooser versus Create Account (both handled on the practice form); whether Workday's own bot check objects to the pace.

2. **A model key, and three facts settled.** Both are the owner's, and together they are now the largest thing in the way of "no intervention": 71% of open-form applications stop on a required question.
   - **The key.** Get one at https://openrouter.ai/keys (no card), paste it after `OPENROUTER_API_KEY=` in `apps/web/.env.local`, restart `npm run dev`. Then `npm run drafts -w @kestrel/web -- seed/owner "Tell us about a time you disagreed with a decision."` shows real drafts from the story bank and names the model that wrote them. **The free tier is 50 requests a day (20 a minute); it becomes 1,000 a day once the account has ever bought 10 credits.** One form is one request, so 50 is a day of manual use and not enough for an Autopilot run. A free endpoint may keep or train on what it is sent: only the chosen passages go, never contact details or the resume file, but they are the owner's work stories. OpenCode Zen (`OPENCODE_API_KEY`, `KESTREL_LLM=opencode`) is the alternative; its key needs billing details.
   - **Expect to tune the prompt.** No model has run it (see the fifth session). Read ten drafts before trusting Autopilot with them.
   - **The facts.** The owner's story bank lists these as unsettled, so no draft states them: RuPay activations (300,000 a month in the story bank, 0.2M on the resume), tenure and titles (left March 2025 in the story bank; Senior PM April to December 2025 on the resume), and BOSS-GPT's status (shipped, piloted or designed). They are the headline numbers of three of the ten core stories. To settle one: History → the document → correct the text → remove its row from "Facts to reconcile" → Save. The full list is on that page.
   - To measure the gain: `KESTREL_DRYRUN_MODEL=1 npm run dryrun -- --name=model --limit=40` drafts with the gateway for the fictional candidate. Mind the daily allowance.

3. **Supervised passes on the remaining gated systems** (instruction 9), now best done the same way as 1: with the account automation on, in the owner's browser, on iCIMS, Oracle, UKG, ADP and SuccessFactors postings from the feed. `npm run supervise` (below) still works for a first look with the fictional candidate, a person signing in by hand:

   ```bash
   ADVANCE=0 MINUTES=120 npm run supervise -- gated "<an iCIMS posting>" "<an Oracle posting>" "<a UKG posting>" "<a SuccessFactors posting>"
   ```

   `ADVANCE=0` on purpose for a first meeting with a system: the extension fills each step and waits, the report is read, and `next` (through the `cmd` file) moves it on. Current postings on every one of these systems are in the feed now (Roles → Refresh), or in any dry run's `queue.json`.

   **How a pass goes.** The script prints and logs each step's report (`e2e/captures/<name>/run.log`, `report-N.json`) and saves each step's markup. When a step leaves a required question unanswered the extension stops; `probe <label>` (a line written to `e2e/captures/<name>/cmd`) shows what the list offers; fix the engine; `engine` then `run` re-fills the step with the fix in the same window, no sign-in needed. A new extension build needs the script restarted (`quit`, then run it again); the sign-in usually survives that. Then, without the person: cut a fixture from each capture (`scripts/make-fixture.ts`; replace the account's email, and reset answered dropdowns to their empty state), add a block to `apps/extension/test/sites.test.ts`, raise the system's tier in `engine/ats.ts`, and record the result in `docs/ATS-SUPPORT.md`.

   **Use a throwaway account, and say why.** A run that presses Next saves every step as a draft under whoever signed in, and Workday keeps what was saved as that account's candidate profile. On NVIDIA the owner signed in with a real-looking address and chose to let it save; a fictional draft (Maya Raman) still sits on that account.

4. **The emailed code.** *Built (2026-10-24) for the account step:* Workday's activation link and Oracle's identity code are read from the candidate's Gmail when they connect it from the toolbar popup (README, "Reading verification emails"; `src/gmail.ts`, `src/engine/mail.ts`, `e2e/mail.e2e.ts`). It uses a new Google OAuth client of the Web-application kind, with no secret, tied to the extension's now-fixed ID (`ogeldcjbmpipiofdmkphpniammndafoh`); the old client in `jobright-autopilot/config/owner/identity.json` was not used and its secret should still be rotated. **Greenhouse's security code at Submit is deliberately not read**: it is that site's check against automated submissions, and the owner asked only for the account-verification case. Proven offline (unit tests on the shapes of real Workday and Oracle messages from the owner's inbox; e2e on the practice Workday form and an Oracle-shaped page with a stand-in mailbox, including under Autopilot). Live proof needs the owner's Google OAuth client.

5. **Facts the owner's profile is missing.** New this session, and worth five minutes: the legal standing answers (Profile → Standing answers → Legal questions: non-compete, background check, conflict of interest, conviction), "U.S. person", security clearance and country of citizenship under Eligibility, and the two self-identification lines. Each is left for them on every form until set. Also, from before: Earliest start date as a calendar date (date pickers refuse words; BambooHR and Dayforce both ask). Pronouns and all self-identification answers are "decline" only because no values were given; confirm or replace them. The newly covered forms also ask things the profile has no slot or answer for, and Kestrel correctly leaves them: whether they will work on-site (`standing.worksOnsite`), U.S. citizenship status (`eligibility.usCitizen`), preferred contact method, and exact dates for each degree. Check `apps/web/seed/owner/profile.json` against that list.

### A, continued

6. **Decide whether the extension may run on any site.** Today it runs on the applicant systems' own hosts and nowhere else, which is why discovery steers every posting to a vendor-hosted address. Some employers have none: their form is built into their own careers site. Reaching those takes Chrome's "all sites" permission (asked for once, as an optional permission), which changes what the Web Store listing has to say and what a user is trusting. The owner's call; nothing has been built.

### B. Engineering that needs no sign-in

0. **Bring-your-own-key for other accounts** (instruction 14). The seam is `backendFor()` in `lib/llm/index.ts`: return `{ provider: "gateway", gateway }` built from the user's own key. Decisions to make first, with the owner: where the key lives (the server, encrypted with a secret that is not in the database; or the extension's local storage, sent with each draft request, as the employer-site password already is); and which base URLs are allowed (presets only, or the server becomes a way to make requests to any address). Everything that keeps cost down already applies to such a key: retrieval is local and free, one form is one request, a repeated form is served from memory, and `KESTREL_LLM_MODELS=free` semantics pick whatever a gateway lists as free that day.

Most valuable first. The ten largest systems come before everything else (instruction 11).

7. **Work the dry run's list of questions.** `report.md` ends each run with the required questions that stopped Autopilot, most frequent first, with the kind of control and the options offered. Each pass over it this session moved a few percent of applications from "stopped" to "sent". What is left near the top is in three groups: questions the profile has a place for but whose wording or options were not recognised (teach `taxonomy.ts` / `values.ts`, add the case to `packages/shared/test/shared.test.ts`); questions the profile has no place for and should ("Are you able and willing to work remotely?", salary as a currency plus a number, languages spoken); and the employer's own screening and essays, which are the drafter's (A2). `npm run dryrun -- --retry=<run>:needs_candidate` reruns just the ones that stopped.

8. **Workday without an account.** On 12 of the 92 Workday employers in the dry run the application starts with no sign-in at all (their names are under "Opens only by writing" in the report). These employers start the application with a request that opens a draft on their side, which the dry run stops, so their form has never been seen. A supervised run on one of them (no sign-in needed: `ADVANCE=0 npm run supervise -- wdguest "<posting>/apply/applyManually"`, with a person present because it writes a draft to the employer's system) would show whether the five-step engine holds there, and where in that flow the account is asked for, if it is.

9. **Employer names for ADP and UKG.** Their listings name no employer, so those postings reach the feed with a blank where the company goes. The name is on the posting page (the page title on UKG). `BOARDS` takes a name for ADP already (`"Name=<id>"`); nothing fills it in. The excluded-employer check does not depend on this: the extension checks the name on the page.

10. **Time the board refresh, and move it off the click.** One refresh now reads 615 boards (some of them twenty requests each, some a multi-megabyte feed) where it read 76. It runs twelve at a time and has not been timed end to end in the app; the route's `maxDuration` is 300 seconds. It belongs on a schedule (`CRON_SECRET` is already wired), with the per-user button reading the cache. **Done since:** boards are read in the background by the server's scheduler and by the button, every board, no cap; the feed redraws as roles arrive.

11. **The Workday simulator still lacks most of what the live tenant taught** (third session), though it now has the account pages. Until it has the rest, the `workday-*.html` fixtures carry those cases.

12. **Uploads in the dry run are answered locally for five systems.** For any other system the upload request is simply stopped, the form reports a failed upload, and the run cannot get past its resume. Each stub is a few lines in `UPLOADS` (`e2e/dryrun.ts`), written from what the form sends (`--trace-writes` keeps the start of every stopped request) and what its script expects back. Lever needs none (the file travels with the form).

13. **Continuous integration.** The repo has none: no PR has run a check. A workflow running `npm run typecheck` and `npm test` costs nothing; this session's regression on the sponsorship question was caught by exactly those tests, run by hand. The e2e, live and dry-run suites need Chromium and the open internet: leave them out, or run the dry run weekly on a small sample (`--boards=5`).

14. **Breezy asks for work history and education through "Add" buttons**, and requires one of each on some employers. The engine does not press them, reported the form complete, pressed Submit, and the form refused. Smaller system; noted because it is the one case this session where Kestrel believed a form complete that was not.

### Carried over from earlier sessions (the smaller systems)

Unchanged, and now behind everything above.

- **Dayforce past step 1.** Not known: whether each block's own "Update" button must be pressed before Next; how a second education or work entry behaves (`[test-id='add-educationhistory-record']`, `[test-id='add-workhistory-record']`; only the first block is filled today); steps 2 and 3 (Questionnaire, Submit). The live test can press Update with writes blocked and watch what the page tries to send. Going further needs a supervised run.

- **Resume upload on the new systems is unverified everywhere**, the six added in the third session included. Uploads are writes, so the live test skips them. Specific doubts: Jobvite's visible control is a menu button and Kestrel sets the file on a hidden input (`#file-input-0`) on the strength of the markup alone; SuccessFactors has no file input at all (the upload opens a dialog), and Kestrel currently says nothing about the resume there. It should at least tell the candidate to attach it. Dayforce has two inputs for the one resume slot; Kestrel uses the first. Paylocity offers to fill the form from the uploaded resume (a box ticked by default): after a real upload it will prefill fields, which Kestrel keeps rather than overwrites, so check what it parsed. Personio's and Teamtailor's uploads sit behind a button with the input hidden.

- **Later steps of Jobvite, UKG Ready and Paylocity** (its steps 2–4), which all need the first step saved. Supervised runs, or a second employer whose flow differs.

- **Small matching gaps the live runs showed.** Required dropdowns the profile cannot answer ("Preferred Contact Method") block Autopilot on Dayforce until answer memory has seen them once. Paylocity can require a **County**, which the profile has no slot for. A salary expectation is one number with no currency: a Breezy posting in the Philippines asked for it in pesos and got the same figure. SuccessFactors' "How did you hear" still goes unanswered on the test employer although its 14-row list has a "Career Site" row and the same answer now matches on Paylocity. Why was not looked into; a guess is a second row of the same kind, which the matcher rightly treats as ambiguous.

- **One employer per system is thin evidence.** Each of the six systems added in the third session was verified on a single employer's form, and employers configure these forms (questions, required fields, consents, a different language). A second employer each, ideally one on its own careers domain for Teamtailor and Recruitee (recognised there by markup, which only a fixture has tested), would say how far the result generalises. JazzHR postings close quickly: two of the first three tried had gone.

- **Keep the live targets alive.** The postings in `e2e/live.e2e.ts` and `e2e/gates.e2e.ts` were all open on 2026-10-10. A 404 or 410 there is a closed posting, not a regression: swap in a current one.

- **Carried over from the first session, unchanged:** non-US postings rank highly because there is no country preference (add one to `preferences`, honour it in `lib/queries.ts`); a second document slot for a cover-letter PDF and server-rendered PDFs so tailored resumes can be attached; the Claude back-ends have never run; billing, managed auth, object storage, Chrome Web Store packaging and legal review (all in the README).

## How to get a working local setup from this repo

```bash
npm install
npx playwright install chromium        # only for the e2e suites
npm run dev                            # http://localhost:3000, embedded Postgres under apps/web/.data
npm run build:ext                      # apps/extension/dist
npm run seed -w @kestrel/web -- seed/owner     # creates the owner's account from the committed profile
```

For drafts from a model, `apps/web/.env.local` needs `KESTREL_OWNER_EMAIL` (the owner's sign-in email) and a gateway key; see `.env.example`. The seed also loads `seed/owner/knowledge/*.md` into History.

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
- **Eligibility, citizenship, self-identification and standing answers are replayed exactly as set and never inferred.** Do not guess pronouns or demographics from a name. Since the fourth session the profile has a place for the legal questions too (non-compete, background check, conviction, conflict of interest, clearance, U.S. person, country of citizenship): the same rule holds for them, and a line left unset is the candidate's on every form. Another country's citizenship, a date of birth, a government ID, and any legal question that asks for details are never filled. **A plain Yes or No is only ever chosen from the profile's own yes or no for that question**: reading rows as statements answered "do you need sponsorship?" with Yes once, in development; the tests that caught it are the reason this line is here.
- **Skills exercises embedded in a form are left to the candidate** (Ramp's SQL questions, for example).
- **A draft states only what the candidate's own record states.** A figure that is nowhere in the profile, the history or the posting drops the answer. Whatever the candidate has listed as unsettled ("Facts to reconcile", "Your fact needed", a CAUTION line) is never evidence and never stated; they release a fact by settling it in the document, not by the code getting cleverer. Work experience and personal projects are never mixed, and a proposal is never told as something done.
- **The free-model key is the owner's alone.** `backendFor(email)` decides, and its answer for a caller who names nobody is never the gateway. Do not add a code path that calls `structured()` for an arbitrary user with the gateway back-end.
- **What goes to a free endpoint is the minimum**: the passages chosen for the questions, with emails and phone numbers stripped. Never a resume file, never eligibility or legal questions. Unattended tests against a real model use a fictional candidate (`seed/example`).
- **No CAPTCHA solving, no "Sign in with Google", no LinkedIn or Indeed automation.**
- **Accounts on employers' sites: the product may, the assistant may not.** The extension creates and signs in to a candidate's account when that candidate has turned it on and saved a password in their own browser (instruction 12). The assistant never types a password, never creates an account on an employer's site, and never starts a run whose purpose is to do either, whoever asks and whatever they supply: the owner has now given their password in chat twice, and it was used neither time. It tests this feature on the practice form (`?account=1`), with passwords made up for the test, and hands the live run to the person.
- **The job-site password is never written down**: not in this repository, not in the seed profile, not in a test, not in a log or a capture. It lives in the extension's storage in the candidate's browser. `account.e2e.ts` makes its own up at run time and never prints them.
- **Unattended tests on real sites type only the fictional candidate and block every write.** `e2e/live.e2e.ts` aborts non-GET requests, with two narrow exceptions written into its targets (Ashby's and SuccessFactors' read-only queries, and the SuccessFactors job hand-off before anything is typed). Do not widen them to make a test pass. `e2e/dryrun.ts` holds to the same rule while letting Autopilot press Submit: every write is aborted on every page for the whole run, a read whose address carries the candidate's email, phone or name is aborted too, web-socket messages from a page are dropped, and pages cannot register service workers. Its exceptions are listed at the top of the file (`ALLOW`: Ashby's reads, including the place and school look-ups that carry the word being typed; `UPLOADS`: answered locally, nothing sent). **The dry run never signs in**: its candidate has not turned that on and no password is saved in its browsers. Keep it that way.
- **Fixtures are public pages, scrubbed.** `scripts/make-fixture.ts` drops hidden values, form-action query strings and inline handlers. Captures from a signed-in run are a different matter: read them before cutting a fixture, and never commit the `e2e/captures` or `.profiles` folders (both git-ignored).
- **This repository must stay private.** `apps/web/seed/owner/` holds the owner's profile, answers, resume, cover letter and, since the fifth session, their story bank and portfolio briefs (`knowledge/`). It is committed so the profile survives, mirroring how their other private repo keeps `config/owner/`. Move that folder out before the repo is ever made public or shared.

## Things that will bite you

- **A tab the extension opens loads its first page before a test can stand in for it.** `context.route` does not see the first navigation of a tab made with `chrome.tabs.create`: a test that serves the practice form under a made-up Workday address works for tabs the test opens and silently reaches the real internet for tabs Autopilot opens. (`account.e2e.ts` uses the form as the local server serves it for that part.) Everything after that first navigation is routed, which is what the dry run's write block rests on.
- **Do not stop a dry run with `pkill -f "e2e/dryrun.ts --name=…"`.** The process's command line has tsx's loader flags in the middle and the pattern does not match; the run lives on holding port 3999, and the next one dies on start. Kill it by pid (`ps aux | grep dryrun.ts`). A second copy of any e2e suite can run beside it: `KESTREL_E2E_PORT` and `KESTREL_E2E_DIST` (build with `KESTREL_DIST=<dir> KESTREL_APP_ORIGINS=http://localhost:<port> node build.mjs`).
- **`npm run test:journey` refreshes every board** in the background and passes once the first live roles appear. Step 6 covers hybrid mode and the daily schedule.
- **ADP Workforce Now and SuccessFactors serve employers' own staff from the hosts candidates apply on.** A password box there is not the candidate's. `isCandidatePage` (`engine/account.ts`) is the list of where the account may be used, and the service worker applies it again before it hands the password to a page. Add a system there, deliberately, or its sign-in page is left alone.
- **A sign-in page can look like a short form** (an email, two passwords, a box to tick is four controls with "email" among them). Autopilot waits for "a form, and no account page in front of it", not for a form.
- **Workday's submit buttons do not take the click.** A transparent layer over each one does (`[data-automation-id='click_filter']`). The practice form reproduces this.
- **Ashby saves each answer to its server as it is typed**, and its Submit sends nothing but a reference to that draft. So on a real run Ashby has the answers before Submit is pressed, and in a dry run "the application on its way out" is never seen there: the furthest it gets is the bot check Ashby calls before sending.
- **iCIMS draws a posting inside a frame of its own**, and opening the frame's address directly bounces back to the wrapper. The frame's script presses Apply and reports the gate; the top page's waits, and reports "no form" only if nothing else has.
- **A posting is listed once per location on Rippling, and the same posting has two ids on SuccessFactors** (the careers site's and the requisition's). Discovery keys on the requisition.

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

### Drafting from history (fifth session)

- **Retrieval reads conventions, and a document that does not follow them is searched by words alone.** The finder must sit under a heading with "finder", "by question" or "which … for which" in it, and name stories as `S5`, `chapter 23`, `Name (3)` or `3. Name`, where the number is the one a chapter heading starts with. Without a finder, "what are you proudest of" finds little: nobody writes "proud" in a story.
- **A chapter is the document's second heading level.** A document that puts its stories at level three is one big chapter per part, and its cautions then bind far more than they should.
- **`npm run drafts … --prompt` is the way to see what a change did.** It prints exactly what would be sent and calls nothing. Run it on a dozen questions after touching `knowledge.ts`; the unit tests use a small invented document and will not show a ranking regression on the real ones.
- **Held figures are matched in canonical form** (`canon()` in `voice.ts`): 300K, 300,000 and 0.3M are one figure. "7B" in a model name becomes seven billion; harmless so far.
- **The models list is cached for six hours and failures cool for up to an hour, both in memory.** Restart the server to forget them.
- **`next dev` writes `apps/web/AGENTS.md` on every start.** It is not part of this repo; delete it before committing.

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
| Which model answers, and for whom | `apps/web/src/lib/llm/index.ts` (`backendFor`, `gateway`, `modelChain`) |
| What a draft is written from: passages, cautions, held facts | `apps/web/src/lib/llm/knowledge.ts` |
| The drafting prompt and the checks on what comes back | `apps/web/src/lib/llm/tasks.ts`, `voice.ts` |
| The built-in drafter | `apps/web/src/lib/llm/mock.ts` |
| Background drafting for the extension | `apps/web/src/app/api/ext/draft/route.ts`; the `draft` case in `apps/extension/src/background.ts` |
| A candidate's documents | `apps/web/src/app/app/history/page.tsx`; `saveDocument` in `app/actions.ts`; `seed/<folder>/knowledge/` |

## Session of 25 October 2026: outcomes, reliability, guardrails, API, hosting

**New**
- **Reputation guardrails** (`lib/guardrails.ts`, Autopilot page):
  - Limits applications per employer per period.
  - Never applies to the same role again inside a window (reposts are matched by `roleKey`).
  - Enforces a minimum fit score.
  - Checked when queuing and again when a run opens; skipped runs say why.
- **Reliability** (`lib/reliability.ts`, Insights):
  - Success rate by applicant system, with each stop put in one of four buckets: went through, question, site wall, failed.
  - The fields drivers could not write.
  - A sanitized capture of each failing form: structure only. The extension builds it in `content/index.ts` `finish()`.
- **Outcomes** (`packages/shared/src/outcomes.ts`, `lib/outcomes.ts`, Insights): employers' replies are classified and matched to their applications; statuses update; the page shows the interview rate. Two ways in:
  - Gmail, read in the browser; only verdicts are sent (`apps/extension/src/outcomes.ts`).
  - Forwarding to an inbound webhook.

  See `docs/mail.md` and `docs/google-verification.md`.
- **API, CLI, MCP**:
  - `/api/v1/*` and personal tokens (Connect page).
  - `packages/cli` holds both the `kestrel` command and `kestrel mcp`. See `docs/api.md`.
  - "Start Autopilot" from outside the browser sets `schedule.startRequested`; the extension's 5-minute check picks it up.
- **Hosting** (`docs/hosting.md`):
  - Accounts: email confirmation, password reset, rate limits (`lib/security.ts`, `lib/mailer.ts`).
  - Stripe billing (`lib/billing.ts`, Plan page).
  - Plan allowances for the agent and AI rating. The agent counts once per application. The owner's account is never metered.
  - In the database, so any server can answer: agent sessions and polling tickets. Leases keep the scheduler and refresh on one server (`lib/lease.ts`).
  - `/privacy` and `/terms`.
  - Self-hosted fonts.
  - `Dockerfile` and `.dockerignore`, with personal seed data excluded from images.
  - The store package (`npm run package -w @kestrel/extension`, `docs/chrome-web-store.md`).

**Found and fixed along the way**
- `boardsToRead` passed a `Date` in a raw SQL template. That works on PGlite and **fails on production Postgres** (postgres-js), so a hosted board refresh would have failed. It now uses drizzle operators.
- A dynamic `spawn` made the production build trace the whole project, so `apps/web/seed` (the owner's profile and resume) ended up in the server bundle. Fixed with `/* turbopackIgnore */` plus `outputFileTracingExcludes`.
- A Workday test compared "today" in UTC with a browser in Los Angeles.

**How it was verified**
- Unit tests:

  | Suite | Tests |
  |---|---|
  | shared | 62 |
  | extension | 135 |
  | cli | 6 |
  | web, on PGlite | 119 |
  | web, on **PostgreSQL 16** (`apps/web/scripts/test-postgres.sh`, a fresh database per file) | 119 |

- `npm run e2e:workday`: the Workday, account and Gmail suites. Gmail now includes reply tracking, with a check that no email content leaves the browser.
- The journey passes in dev with the scripted agent model, and against the **production build on Postgres** (`KESTREL_STANDALONE=1 next build`, `node server.js`). The only failure in both is the step that needs live boards, which the sandbox cannot reach.
- Hosted mode was checked in a browser against production: confirmation link, sign-in brake, one-use reset link, other sessions ended, HttpOnly cookie.
- The MCP server was driven over stdio by a real MCP client against a running app.

**Not done here**
- `docker build` itself (no Docker daemon in the sandbox).
- Cron-sliced background work for serverless hosts.
- Real Stripe, email and inbound providers. These are wired and tested against their documented formats, but not called live.

**State on the owner's Mac at the end of the session**
- All 158 changed files are synced to `~/Desktop/kestrel-main`; checksums were verified against the development copy.
- **The restart did not take.** The old server (started 24 October) still holds port 3000. The new `Start Kestrel.command` installed packages and rebuilt the extension and CLI, but `next dev` then found the port in use and exited. Until the old Terminal tab is closed and Kestrel is started again:
  - the new migrations (0005–0009) are not applied;
  - the running server serves the old code.
- Lesson: files synced into the folder through the device bridge are not always picked up by the running dev server's file watcher. Restart after a sync rather than relying on hot reload.
- Insights' "Read replies in Gmail" card now says when the extension does not answer: an extension from before reply tracking ignores the `outcomes` message (`components/client.tsx`, `GmailReplies`).

**For the owner to do**
1. Close the old Kestrel Terminal tab (not the keep-awake one), then double-click `Start Kestrel.command`.
2. Reload the extension at `chrome://extensions`.
3. Insights → Read replies in Gmail → Turn on.
4. Save the job-site password under Profile → Employer-site accounts.
5. Check the reputation rules on the Autopilot page. The defaults now apply: 3 per employer per 30 days, no reapplying within 180 days, minimum fit 55.

### Gmail 403 in reply tracking (fixed 25 October 2026)
- Cause: the first look read up to 300 messages back to back with no pacing, which hit Gmail's per-user rate limit (403 userRateLimitExceeded). A failed look saved nothing, so "Look now" repeated the same burst. The error also dropped Google's reason. The permission was fine: the code reader uses the same gmail.readonly grant.
- Fix (apps/extension/src/gmail.ts, background.ts): about 6 calls a second; a 403 rate limit, 429 or 5xx is retried with Retry-After or exponential backoff, up to 5 tries; messages are read in chunks of 20, and progress and seen ids are saved after each chunk, so the next look resumes where the last stopped; other errors show Google's status, reason and message. The Insights Gmail card shows "First look under way: x of y" and the last error.
- Tests: apps/extension/test/gmail-limits.test.ts; e2e step 6b.
- To take effect: reload the extension at chrome://extensions. The Insights progress line needs a Kestrel restart (the dev server does not hot-reload files written over the bridge).

## End-to-end UAT, 25 October 2026

Run against the owner's real app and Chrome on the Mac, plus every automated suite in a clean copy. Practice postings only: nothing was submitted and no employer account was created.

**Passed**
- Typecheck; unit tests: shared 62, extension 143, web 149, cli 6 (360). Production build of web, extension and CLI.
- `npm run e2e:workday` (Workday, account, Gmail): 87 of 87 checks.
- `npm run test:journey` with the scripted agent: every step except the two that need live boards (2 and 10), which the sandbox cannot reach. On the Mac the feed held 6,957 live roles from 24,220 known boards, so discovery itself works there.
- Live on the Mac: sign-in, Roles, Answers, History (2 documents), Profile, Extension (connected), Connect, Insights (Gmail reply reading on, 16 replies found). One-page practice applications filled by Autopilot in the owner's Chrome: 18 filled, 0 failed.
- Drafting from the owner's story bank through Claude Haiku 5.5: grounded answers; "Why this role?" correctly refused when the posting text is missing.

**Defects found and fixed**
1. **Autopilot timed out on multi-step (Workday-style) forms in a real browser.** Twice on the Mac: "Timed out waiting for the application page". Cause: Autopilot opens each application in a background tab, and Chrome throttles a background tab's timers (once a second, then once a minute after five minutes). The engine waits hundreds of times per step, so the form crawled past the 8-minute limit. Playwright switches that throttling off and reports every page as visible, so no suite could see it. Fix: the engine waits through one swappable timer (`engine/dom.ts` `setWait`); in a hidden tab the content script keeps time through the service worker (`wait` message), whose timers are not throttled. The watchdog now counts 8 minutes of *silence* (any message from the tab resets it), with a 25-minute cap per application. Reproduced and verified with `apps/extension/e2e/background-tabs.mjs` (real Chromium over CDP, tabs genuinely hidden, owner's profile, real Haiku agent): before, stuck for 5+ minutes; after, all three practice applications settle in under 3 minutes. Test: `test/wait.test.ts`.
2. **Foreign roles ranked as strong fits** (Köln, Berlin, Warsaw, Paris, Ensenada at 87–92 for a candidate in Atlanta). New `lib/jobs/place.ts` reads a posting's country from its location (and the German "m/w/d" note); a role outside the candidate's country, unless they listed that place, is flagged "Based in X, outside Y" and capped at 40. The cap also holds after AI rating and taste nudges (`ceilingFor`). Candidates with no country set are unaffected.
3. **"1 of 1 things match" scored as full skills marks** (97 on one keyword). Skills now smoothed toward the no-information score: (matched + 0.8) / (asked + 2).
4. **Duplicate cards** (same employer, title and place listed twice). `onePerPosting` in `lib/queries.ts`.
5. **`npm run drafts` used Claude Opus, not the configured Haiku**: `MODEL` was read before `.env.local` loaded. Now `claudeModel()`, read per request.
6. **Reply tracking read the owner's own forwarded HR mail as an "offer"** ("Fwd: New Hire Documents"). Hand-forwarded mail ("Fwd:"/"FW:") is skipped in the browser path.
7. **"Queue the practice postings" did nothing once they had run.** It now puts finished practice runs back in the queue.
8. Smaller: company names from 2–3 letter slugs are initialisms ("HP", "NCR"); smooth scrolling only without reduced motion (also stops the journey test's flaky click on the profile page).

**Open, not fixed**
- An extension reload mid-run (another session rebuilt it) orphans the run; the server marks it failed after 10 minutes.
- The practice Workday school list has neither of the owner's Indian schools, so that form always stops at Education 2 and 3. A real tenant's list may differ.
- "Do you have 5+ years leading cross-functional work?" is answered by the agent on some runs and left on others. Save a standing answer once (Answers page).
- Legal standing answers (non-compete, background check, conflict, conviction) are unset; every form asks for them.
- 41 facts in the Paytm story bank and 26 in the portfolio are still held back from drafts.
- Stale postings (two years old) can still rank high; use "Posted this week".
- Tracker copy says "every application the extension touches lands here" but only submitted ones do.
- Live real-form fill (journey step 10) and live board refresh were not run in this pass: Kestrel stopped responding on the Mac at about 07:02 UTC (the Mac slept).

### Real portals, same day (review mode: filled, never submitted)
Autopilot on six live postings from the owner's feed, in the owner's Chrome, after the background-tab fix:

| System | Employer | Result |
|---|---|---|
| Greenhouse | Affirm | Filled and ready: 17 filled, 0 failed (5 optional left) |
| Ashby | Check Technologies | Filled and ready: 15 filled, 0 failed, three essays drafted by Haiku. Ashby keeps typed answers as a draft on its side. |
| Lever | Very Good Security | Needs you: required ZIP code, not in the profile |
| BambooHR | Yellow Card | Needs you: street address, ZIP, salary per month not in the profile; State "did not open" in the background tab (fills in a shown tab) |
| Workday | NCR | Needs you: no job-site password saved in this browser |
| iCIMS | Seismic | Needs you: the site did not move on after the email step |

Fixed after this run: education lists fall back to their "Other" row when the school, degree or field is not listed (owner's instruction; `writeChoice`, `test/other.test.ts`; the practice Workday lists now have "Other" as real tenants do); a control that fails in a background tab gets one retry with Autopilot's tab brought forward, then the candidate's tab is given back (`autopilot:front`). Both need the extension reloaded.

Owner's answers set this session: no non-compete, consents to a background check, no conflict of interest, never convicted (Profile and `seed/owner/profile.json`); "5+ years leading cross-functional work" = Yes (Answers and `seed/owner/answers.json`). Onboarding already asks the legal questions (step 4, "Questions nearly every form asks").

Still the owner's: ZIP code and street address, a salary expectation, and which employer forms should name as "current company" (it currently gives Georgia Tech, the most recent role).

### Second real-portal pass, same day
- Profile: street address and ZIP, a salary range (`extras.salaryMin/salaryMax/salaryCurrency`, per year; Profile and onboarding step 3), WebMD as the current role (Senior Product Manager since August 2026). Pay questions are answered in the period they ask for: "$150,000–$200,000 per year", "$12,500–$16,700 per month"; a number-only box gets the middle; a band list gets the band holding it; another currency is left to the candidate (`salaryAnswer`, `salaryOption`, `packages/shared/test/salary.test.ts`).
- Results, review mode: Greenhouse (Affirm) and Lever (VGS) filled and ready; BambooHR (Yellow Card) filled address, ZIP and "$12,500–$16,700 per month", but State still failed in the background tab and its AgilePM scenario question is left for the owner (nothing in the record answers it).
- BambooHR's State is a Fabric select whose menu is only mounted on a drawn page. Fix: when a list will not open, the page helper reads the rows from the React component and chooses one through its own onChange (`inpage.ts` ops `items`/`pick`, `pickWithoutMenu` in `drivers.ts`, `test/pick.test.ts`). Checked by hand on the live form: State became Georgia without the menu opening.
- **The "restart did not take" problem was a service worker.** Another local project (navso) had registered `sw.js` on localhost:3000 with a cache-first copy of Kestrel's scripts, so the browser ran old client code against the new server (a hydration error on Profile showed it). It was unregistered and its cache cleared; `app/layout.tsx` now removes any service worker on the origin in development.
- Workday (NCR) and iCIMS (Seismic) are queued for the owner to start: those runs create or sign in to accounts on employers' sites, which the assistant does not start.

### Third real-portal pass (owner started it), same day
- BambooHR (Yellow Card): State now chosen in the background tab (Georgia), with address, ZIP and the monthly salary: 13 filled, 0 failed. Only the AgilePM scenario question is left, for the owner.
- Workday (NCR): Kestrel created the account; Workday then answered sign-in with "Verify your account before you sign in or request a verification email" and Kestrel reported a refused password. The verification email ("Verify your candidate account", from `ncr@otp.workday.com`, link on `ncr.wd1.myworkdayjobs.com/ext_us/activate/…`) had arrived. Fix: that error now reads as waiting for the emailed link (`VERIFY_FIRST` in `engine/account.ts`), and the mailbox is searched back 24 hours for an account made on an earlier try (the link lasts a day). Tests: `test/account.test.ts`, `test/mail.test.ts` (fixture `workday-activate-otp.json`). Re-queued for the owner to start.
- iCIMS (Seismic): still "the site did not move on after your email was entered". Not diagnosed: the page cannot be fetched (robots) and opening it starts the account step, which the assistant does not start. Next: the owner looks at the Seismic tab after a run and says what the page shows.
- Fourth pass (owner started): NCR now recognised "verify your account" and went to Gmail, but did not find the link: the mailbox search only counted mail in the 30 minutes after the page asked, and listed the 15 newest messages. For an account made on an earlier try it now looks back a day (`window` on `mail:find`, `MailContext.window`), with the Gmail search narrowed to verification-like subjects (`recent(…, lookBack)`). Test in `test/mail.test.ts`. Re-queued for the owner.
- Seismic (iCIMS): the owner looked at the tab: the email is in, Next shows a spinner, and "Protected by hCaptcha" is shown. A bot check, which Kestrel never answers. The account step now says so (`botCheck` on the account page, `BOT_CHECK` message) instead of "did not move on".
- Fifth pass (owner started): NCR's run ended "This site did not accept your saved email and password" with no message from the site. Read as: the link was found and opened, the account confirmed, and the sign-in page after it was not tried because the tab remembered the sign-in turned down before verification (the one-try rule that protects against lockouts). Fix: opening the emailed link or entering the code clears that earlier try (`verifyByMail`). The next run is a fresh tab, so it signs in once either way.
- Note: the owner chose "Submit it for me" on the Autopilot page but it was not saved (no "Save rules"), so the run stayed in review mode.
- Sixth pass (owner started): NCR again "the confirmation email has not arrived". The NCR email (15:56 UTC) is still the only one from Workday; no new code or link was sent. Kestrel cannot see the tab, so what NCR showed is not known. Change: a tab that never asked the site for a message (no account made, no email given in it) now always looks back a day for a link, whatever the page's wording (`verifyByMail`). The Gmail e2e still passes ("neither the old message nor another site's was used"). Not proven on NCR.

## Session of 30 October 2026: UAT and 112 real submissions

Read [docs/UAT-2026-10-30.md](docs/UAT-2026-10-30.md): 112 real applications submitted (Ashby, Greenhouse, Lever, Rippling) by 15 parallel agents using Kestrel's new fill-on-open, the bugs they found (most now fixed, the open ones listed), and the profile fields new users should be asked for. Per-agent logs are in `docs/uat/`.

New this session: forms fill and draft on open (switch in the panel); "always answer" drafting and agent prompts for the owner (`DRAFT_SYSTEM_ALWAYS`, `SYSTEM_ALWAYS`); profile fields for sexual orientation, age, relocation assistance (and relocation willingness is now editable). 48 Workday/Oracle/iCIMS/SmartRecruiters/SuccessFactors roles are queued in Autopilot with "Submit it for me" and a daily cap of 40, waiting for the owner to press Start (the assistant does not start runs that create accounts or sign in).

The Desktop copy is still not in git; the GitHub remote answered "Repository not found" on 30 Oct.

### Where everything is stored (30 October 2026)

| What | Where |
|---|---|
| The whole product, one repository (web app, extension, shared rules) | `~/Desktop/kestrel-main` — **not in git**. `~/Documents/kestrel` is an older git checkout, out of date; its GitHub remote (`EngineeringEverday/kestrel`) answered "Repository not found" on 30 Oct |
| Web app (Next.js) | `apps/web` — `npm run dev`, then http://localhost:3000 |
| Its database | Embedded Postgres in `apps/web/.data` (about 14 GB, not in git) |
| Owner's profile (source of truth) | `apps/web/seed/owner/profile.json`; reseed with `npm run seed -w @kestrel/web -- seed/owner`. Sign-in password: `seed/owner/credentials.local.json` (git-ignored) |
| Chrome extension, source | `apps/extension/src` (engine in `src/engine`, page script `src/content/index.ts`, service worker `src/background.ts`) |
| Chrome extension, built | `apps/extension/dist` — `npm run build:ext`; loaded unpacked in Chrome (ID `ogeldcjbmpipiofdmkphpniammndafoh`). After each build: reload it at chrome://extensions **and refresh the Autopilot page** before pressing Start |
| Shared rules (what a question means, which option answers it, profile shape) | `packages/shared/src` (`taxonomy.ts`, `values.ts`, `schema.ts`) |
| Today's UAT notes, bugs, sign-up fields | `docs/UAT-2026-10-30.md`, `docs/uat/agent-0.md` … `agent-14.md` |

### Which applicant systems run unattended, and which do not (30 October 2026)

Counted from the 112 submissions by agents and from Autopilot's own reliability table (Insights; 50 runs on the gated systems).

**Cruising** (fill and submit without the candidate):

| System | Evidence | Still to watch |
|---|---|---|
| Ashby | 55 submitted + 1 of 1 Autopilot | A fill occasionally not registered under load ("Missing entry for required field", bug 21); location typeaheads |
| Greenhouse | 47 submitted + 1 of 1 Autopilot | Screening react-selects that show "No options" until typed (bug 22); some employers email an anti-spam security code at Submit (Rush Street, Nametag) |
| Lever | 9 submitted + 1 of 1 Autopilot | — |
| Rippling | 1 submitted | Its resume parser overwrote the phone with the PDF's old number |

**Getting through, needs supervision:**

| System | Evidence | What stops it |
|---|---|---|
| Workday | 21 Autopilot runs, 2 through (11%); CSI submitted. Accounts now exist at CSI, WK, Evolent, Tsys | Account creation inside Autopilot pressed a stale copy of the form (fixed tonight, unproven live); "could not move to the next step" ×7; Tsys ethnicity list never loaded |
| Oracle (Recruiting Cloud) | 12 runs, 0 through; every emailed code is now read from Gmail and the forms are reached | Address lists (Country, ZIP, City, State, County, "Source") load no options; some sites require a cover-letter upload the profile has no slot for |

**Hard** (blocked for now):

| System | Evidence | What stops it |
|---|---|---|
| iCIMS | 7 runs, 0 through | hCaptcha after the email step (Kestrel never answers CAPTCHAs); one site keeps its button switched off |
| SmartRecruiters | 4 runs, 0 through | City typeahead and other required questions |
| SuccessFactors | 2 runs, 0 through | Dropdowns that load no options |
| JazzHR | 1 tried (TechInsights) | reCAPTCHA |
| BambooHR | 1 run, 0 through | A required question |
| Taleo, UKG, ADP, Dayforce | Not run on 30 Oct | — |

### Autopilot on Workday and Oracle, evening of 30 October 2026

Supervised with the owner pressing Start; the assistant read traces (`dev:trace`) and reliability captures and fixed what it found. All unit suites pass (shared 87, extension 170) and `npm run test:e2e` passes (32 checks). Built into `apps/extension/dist` at 19:38; **not yet loaded in Chrome**.

| Bug (seen on) | Cause | Fix |
|---|---|---|
| Workday account never made in Autopilot; then a refused sign-in and a wait for an email that never came (WK, Clearesult, BD, HP) | Bringing the background tab forward made Workday redraw its form; Kestrel typed into and pressed the copy it had read before, which was gone. The same step in a tab already in front made WK's account at once | `attemptGate` lets the page settle after bringing it forward; `accountStep` refuses to use a form no longer on the page (`REDRAWN`) and reads it again; a Create Account with no answer at all is pressed once more (`created_again`) before going to sign in; an "already exists" refusal is not followed by a wait for an activation email |
| After the account page, Workday's My Information filled with 1 field, then Next pressed (WK) | Filled 600 ms after the account step, before the step had drawn | Waits for the form and for the page to be still; Next is never pressed on a step that has grown by 3+ fields since its fill (it is filled again first) |
| Oracle: "The site did not accept the emailed code" (CX 3, CX 1001) | Autopilot opens Oracle sites seconds apart; a 90 s clock allowance let one site take the code emailed to the one before (Goldman's at CX 3). Oracle's "The verification code was sent to…" notice was also read as an error | Codes from another Oracle tenant's sender (`<tenant>.fa.sender…@…oracle.com`) are never used; a message used by any tab is used (`mailTaken` in session storage); allowance 30 s; "code was sent" notices are not errors |
| Workday salary "The number entered is too large" (Evolent) | The range "$150,000–$200,000 per year" went into a number-only box that kept its digits: 150000200000 | One figure on Workday; any box that strips a range to its digits is given one figure |
| Veteran question read as sexual orientation (Tsys) | The question quotes the equal-opportunity statement, which names every topic | A survey question's topic is the one its label names first |
| "Do you currently have a non compete agreement?" left to the candidate (Repligen) | Wording ("currently", "non compete", "non-competition") | Rule widened. A question that also asks about **confidentiality** agreements (Acxiom) stays the candidate's: the profile only records "no non-compete" |
| "Cannot read properties of undefined (reading 'items')" (CSI) | Drafts arriving after Workday moved to the next step | `draft()` keeps the step's own report and drops late drafts |

Still open: Oracle address lists; Tsys ethnicity list not loading; Workday "could not move to the next step" (7 runs: read their captures); SmartRecruiters City; SuccessFactors dropdowns; Oracle cover-letter upload; Western Union and HP "Autopilot lost track of this tab". The WK posting in the queue is in the Netherlands (Alphen aan den Rijn): check location filters for Workday postings.

### Emailed codes: the owner's older extension's reader, ported (30 October 2026, late)

The owner asked for the Gmail one-time-code logic of their older extension (`PrabPM/jobright-autoskip`) to be ported, not rewritten. Done by two agents in parallel (one per side) and wired in by the main session. `oauth_config.js` was not used: Kestrel reads Gmail with the read-only scope and a client ID, no secret.

| Piece | Where | What it is |
|---|---|---|
| Email side, pure | `apps/extension/src/engine/otp.ts` | Faithful port: `extractOtp`, `isLikelyOtpToken`, `firstOtpCandidateFromText`, `otpMessageMatchesCompanyHints`, `normalizeOtpCompanyHints`, `cleanOtpCompanyHint`, `extractMessageText`, `stripHtml`, `base64UrlDecode`, plus `pickOtp` (the selection loop of `fetchLatestOtp` and the refusal without company names). Tests: `test/otp.test.ts` (12) |
| The tool | `getEmailOtp` in `apps/extension/src/background.ts` (message `otp:get`) | `{ companyHints, ignoreMessageIds, baselineTimestamp }` → `{ otp, messageId, seenMessageIds }` or `{ otp: null, reason, seenMessageIds }`. Gmail search `OTP_SEARCH_QUERY`, 25 newest (`otpMessages` in `src/gmail.ts`); a 401 renews the token once silently |
| Page side | `apps/extension/src/engine/otp-page.ts` | Faithful port of the field/section/"sent to"/invalid patterns, field finding (one box or one per character), company names from the page, fill, clear, the button to press. Tests: `test/otp-page.test.ts` (18) |
| Wiring | `pollOtp`, `enterOtp`, `codeByMail`, `offerCode` in `src/content/index.ts`; panel button in `src/content/panel.ts` | Every 4 s, 12 times, then it stops and says so; a turned-down code blocks its email and the code itself, clears the boxes and waits for a newer email (twice at most) |

Checked: unit suites pass (extension 202, shared 87); `npm run test:e2e` passes, including Oracle's code typed one digit per box through the new reader with another site's code arriving alongside. Not yet seen on a live site: Greenhouse's code at Submit and the "Enter the code" button (no practice page for it).

Rules kept: the employer must be named (in the text, the sender, or a link back to the site), each email used once across all tabs (`mailTaken`), only emails since the request (60 s allowance), an hour's lifetime, codes case-sensitive, no email text logged.

Where Kestrel deliberately adds to the port (each found on Kestrel's own real-mail fixtures):
- **Kestrel's exact "code: 123456" rule goes first** (`readCode` in `engine/mail.ts`). On Delta Dental's Oracle email the ported reader returned the job number in "Technical Product Owner - 3037" instead of the code 705128.
- **Web addresses are removed before the ported reader runs.** Its last-resort number match took digits from inside Workday activation-link tokens.
- **Page-made names that are only generic words are dropped** ("Confirm your identity", "Careers"): as a "company" they would match every code email.
- **An email that links only to another tenant of the same system is never this site's**, and emails that link back here (or come from this Oracle site's own sender) are tried before weaker matches.
- **A lone email that names neither the site nor the employer is no longer used** (Kestrel used to take the only candidate).

Where it runs:
- **Account pages** (Oracle "Confirm your identity", iCIMS, any page with a code box after the email step): fully automatic.
- **A code emailed at Submit** (Greenhouse's security code, which Greenhouse sends when it suspects an automated application): Kestrel finds it and shows it in the panel. **The candidate presses "Enter the code"** (owner's decision, 30 Oct). Autopilot stops there with "needs you" and leaves the tab ready.

Known limits (from the porting agents):
- The ported page patterns do not recognise Oracle's PIN page wording. That page is handled by the account step instead.
- The ported Submit search takes the lowest "submit" on the page, so a fixed "Submit feedback" widget could win. It is used only when nothing better is near the code box.
- `cleanCompanyHint` leaves a trailing "Inc." (same as the source).
