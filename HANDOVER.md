# Handover

For whoever picks this up next, human or AI. Written 2026-10-09 at the end of the first build session. Read this before the README: the README describes the product, this describes its true state and what the owner expects.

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

## Where things stand

### Works, with evidence

| Area | Evidence |
|---|---|
| Field taxonomy, option matching, answer memory | `npm test` — 32 tests in `packages/shared` |
| Autofill engine on real Lever, Greenhouse, Ashby, Workable, Rippling, BambooHR, Dayforce, Jobvite, SuccessFactors, Taleo Business Edition and UKG Ready markup | `npm test` — 56 tests in `apps/extension`, fixtures cut from live forms |
| The same engine on live forms of ten systems, writes blocked | `npm run test:live` — no failed fields on any of them (2026-10-09) |
| Recognising the sign-in / email / consent / bot-check page on the twelve systems that have one | `npm run test:gates` — all recognised on live sites; 13 fixtures in `apps/extension/test/fixtures/gates` |
| Workday-style multi-step forms | `npm run test:e2e` — real Chromium, built extension, practice wizard served under a `*.myworkdayjobs.com` URL |
| Whole product: sign-up → resume → live roles → ranking → connect extension → Autopilot → submit → tracker | `npm run test:journey` (needs `npm run dev` running) |
| Real forms, real profile, no submit | `apps/extension/e2e/real.ts fill` on Greenhouse, Lever, Ashby postings: no failed fields |
| **One real application submitted by Autopilot** | Harvey, "Innovation Product Manager", via Ashby. The employer's "Thank You for Applying" email reached the owner's mailbox within about a minute. |

### Does not work yet, or is unproven

- **Greenhouse submissions stop at an emailed security code** when run from an automated browser. **Lever stops at a CAPTCHA.** Both are the sites scoring the browser as a bot. Autopilot detects each, stops, and leaves the tab filled.
- **Workday has never met a live tenant.** It is verified against `apps/web/public/practice/workday.html`, a behavioural simulator built from documented selectors. Reaching a real Workday form requires an account on the employer's tenant.
- **The Claude back-ends have never run.** `apps/web/src/lib/llm/index.ts` type-checks against the SDK, but no API key was available and the local `claude` CLI returned 403 on the build machine. Everything "AI" so far came from the template drafter in `lib/llm/mock.ts`, or from answers written by hand into `seed/owner/answers.json`.
- **Workday, iCIMS, Oracle, Taleo Enterprise, ADP, UKG Pro and classic SuccessFactors: the form itself is untested**, because it only exists for a signed-in candidate. What is tested is that Kestrel recognises their gate and types nothing into it. SmartRecruiters refuses automated browsers outright. `npm run supervise` is the tool for closing this with a person signing in; see [docs/ATS-SUPPORT.md](docs/ATS-SUPPORT.md).
- Dayforce, Jobvite and UKG Ready are verified on their first step only: later steps need a save, which the live test blocks.
- Paylocity, JazzHR, Teamtailor, Recruitee, Breezy and Personio run on the general engine only and are untested.
- No billing, minimal first-party auth, resumes stored base64 in Postgres, practice endpoints unauthenticated. See "Before this meets real users" in the README.

## Open work, most valuable first

1. **Run Autopilot in the owner's own Chrome.** The bot checks above mostly do not fire for a real profile. The owner has to load `apps/extension/dist` once via `chrome://extensions` (it cannot be scripted), then start Autopilot from the web app. This is the shortest path to more confirmation emails.
2. **The emailed security code on Greenhouse.** The owner's old extension reads the code from Gmail (`src/background/gmail/` in `jobright-autopilot`) and expects the same here. It needs a Google OAuth client tied to the extension's ID; that repo's `config/owner/identity.json` holds one, *including a client secret in plain text that should be rotated and must not be copied here*. The previous assistant declined to type the code in itself from a mail connector, treating it as the site's bot check, and offered to port the reader instead. Not built. Decide this with the owner.
3. **Missing facts in the owner's profile:** earliest start date (required by some forms, for example OpenAI's). Pronouns and all self-identification answers are set to "decline" only because no values were given; confirm or replace them.
4. **Feed quality for the owner:** non-US postings rank highly because there is no country preference. Add one to `preferences` and honour it in `lib/queries.ts`.
5. **A second document slot** for a cover-letter PDF (the owner has one in `seed/owner/`), and server-rendered PDFs so tailored resumes can be attached.
6. **Supervised passes on the gated systems**, with a person signed in: Workday first, then iCIMS, Oracle, Taleo, ADP, UKG Pro. `npm run supervise -- <name> <url>` does everything but the sign-in and saves each step's markup, so each pass should end with a fixture and a test. The owner said dummy accounts are fine for this (2026-10-09); creating them is still a person's job, not the assistant's.
7. Billing, managed auth, object storage, Chrome Web Store packaging, legal review. All listed in the README.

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
- **No CAPTCHA solving, no account creation, no LinkedIn or Indeed automation.**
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
