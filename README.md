# Kestrel

> **Prabhjot:** your own guide to using Kestrel for your job search is [PRABHJOT.md](PRABHJOT.md).

A job-search copilot for any role. It reads openings straight from employers' applicant systems (the ten largest among them: Workday, SAP SuccessFactors, Oracle, iCIMS, Greenhouse, Lever, Ashby, SmartRecruiters, ADP and UKG), ranks them against your profile, fills the application in your own browser, and shows field by field what it entered. An opt-in Autopilot works through a queue and can submit for you; where an employer's site wants an account first, it can make that account and sign in for you.

Nothing about a particular career is built in. Which role families you follow, which titles you never want to see, how many years of experience is too many, and your standing answers to the questions every employer asks all live in **your profile**.

Two parts:

| | |
|---|---|
| `apps/web` | Next.js app: marketing site, onboarding, role feed, fit scoring, tailoring, tracker, saved answers, Autopilot queue, and the API the extension talks to. |
| `apps/extension` | Chrome extension (Manifest V3): the autofill engine, the in-page panel, and the Autopilot runner. |
| `packages/shared` | Profile schema, field taxonomy, option matching and answer-memory similarity — used by both. |

## Run it

Requires Node 22+.

```bash
npm install
npm run dev          # web app on http://localhost:3000 (embedded Postgres, nothing else to install)
npm run build:ext    # builds apps/extension/dist
```

Then:

1. Open `chrome://extensions`, enable **Developer mode**, **Load unpacked** → `apps/extension/dist`.
2. Sign up at http://localhost:3000, upload a resume, answer the eligibility questions.
3. **Roles → Load live roles** reads ~75 employer boards (a couple of minutes).
4. **Extension → Connect this browser**.
5. Try it safely: **Autopilot → Queue the practice postings → Start Autopilot**, or open any role's application and click the Kestrel tab on the right edge of the page.

The practice postings belong to a fictional employer whose forms are hosted by the app (`/practice/workday.html`, `/practice/apply.html`). Submitting them posts to `/practice` — the "employer inbox" — and nowhere else, so the whole pipeline, including Submit, can be exercised without touching a real company.

## A profile in a file

Instead of typing a profile in, keep it in a folder and load it:

```bash
npm run seed -w @kestrel/web -- seed/example     # folder with profile.json (+ a resume file, + answers.json)
```

`apps/web/seed/example/profile.json` shows the shape. `apps/web/seed/owner/` is the owner's real profile, kept in this private repository so it survives a fresh clone; take it out before the repository is shared. The script creates the account on first run and writes a generated password to `<folder>/credentials.local.json` (git-ignored); later runs update the profile, resume and answers in place. It talks to a development-only endpoint (`/api/dev/seed`) that refuses to run in production.

`answers.json` is a list of `{ "question", "answer", "company"? }`. An answer with a company is filled automatically on that employer's form; one without is reused wherever the question matches.

## How a form gets filled

`apps/extension/src/engine` is a DOM library with no extension dependencies (it runs under jsdom in tests):

1. **Detect** the ATS by hostname or DOM markers — `ats.ts`. The same table generates the manifest's host list.
2. **Discover** logical fields: native inputs, radio/checkbox groups, react-select comboboxes, Workday listbox buttons, prompt-search fields, month/year spinbuttons, yes/no button pairs, repeating work/education blocks; open shadow roots are traversed — `discover.ts`.
3. **Classify** each label into a canonical key — `packages/shared/src/taxonomy.ts`. Eligibility, EEO, legal and consent questions are recognised first.
4. **Resolve** a value: profile → saved answers (matched by meaning, with the employer's name factored out) → otherwise left for a draft or for you.
5. **Write** with the driver for that control kind and **read it back** — `drivers.ts`. Controls that ignore DOM events get a second attempt through a page-world helper that calls the framework's own handlers.
6. **Report** every field as filled / kept / needs you / suggested / unanswered / failed.

Rules the engine never breaks:

- Work authorization, sponsorship, U.S. citizenship, age, self-identification and the standing answers (worked here before, relatives at the company, on-site, marketing messages) come only from values you set by hand. If your answer does not map onto the form's options, it stops and asks.
- Pronouns and voluntary self-identification are sent exactly as you set them, including "prefer not to say"; left unset, they are flagged for you.
- Acknowledgements a form will not proceed without (privacy notice read, information accurate, terms, a typed-name signature) are completed only if you turn that on in your profile.
- Employers on your exclusion list are never shown, queued or opened; the extension checks once more against the employer's name on the page before it types anything.
- Legal questions with one plain meaning (a non-compete, a background check, a security clearance, "are you a U.S. person", a conviction, a conflict of interest) are answered only from an answer you set, and only where the question is asked in its usual form. Another country's citizenship, a date of birth, a government ID number, and any of those questions asked for details: never filled.
- An account on an employer's site (Workday, iCIMS, Oracle, SuccessFactors, UKG, ADP) is created or signed in to only if you turn that on (Profile → Employer-site accounts), only on the pages candidates apply through, and never by trying a password twice. The password stays in the extension, in your browser; it is not part of your profile and never reaches the server.
- No CAPTCHA solving, no "Sign in with Google", no reading your mailbox for a code, no LinkedIn or Indeed automation.

## Reading verification emails

Workday emails a link ("Verify your candidate account", `…myworkdayjobs.com/<site>/activate/<token>/`) before a new account works; Oracle Recruiting emails a code ("Confirm your identity using this code: 123456") before it shows its form. With the candidate's Gmail connected, Kestrel reads that message and carries on: it opens Workday's link in the same tab and signs in, or types Oracle's code (one box or one box per digit). Without it, it stops and says so, as before.

What it may take from the mailbox (`apps/extension/src/engine/mail.ts`, tested on real messages in `test/fixtures/mail`): only messages that arrived after it asked the site to send one (30 minutes at most); a link only when it points back at the very site the candidate is on, and is an activation/verification address; a code only from a message that says it is one, preferring the one that links back to that site. Never a password reset or a security alert, never the same message twice, never a mailbox other than the address the application uses, and never Greenhouse's code at Submit (that is its check for automated submissions, and stays the candidate's). Read-only (`gmail.readonly`); nothing from the mailbox goes to Kestrel's servers.

**One-time setup (Google Cloud Console, a few minutes):**

1. APIs & Services → Library → enable the **Gmail API**.
2. OAuth consent screen: External, add your Gmail address as a test user, add the scope `…/auth/gmail.readonly`.
3. Credentials → Create credentials → OAuth client ID → **Web application**. Authorised redirect URI: `https://ogeldcjbmpipiofdmkphpniammndafoh.chromiumapp.org/` (the extension's ID is fixed by the `key` in `build.mjs`). No client secret is used.
4. Put the client ID in `apps/web/.env.local` as `KESTREL_GOOGLE_CLIENT_ID=…` and rebuild the extension, or paste it into the toolbar popup.
5. Toolbar popup → **Connect Gmail** → choose the account you apply with.

The token Google returns lives in the browser's session storage and is renewed without a prompt while you stay signed in to Google. **Disconnect Gmail** in the popup revokes it.

## Autopilot

`Roles → Queue for Autopilot`, then start it from the Autopilot page. The service worker takes one queued application at a time, opens it in a background tab, and the content script fills it, drafts short answers from your profile, walks multi-step forms, and then either leaves the tab for you (**review** mode, default), presses Submit (**auto** mode) when no required question is open, or does that only when the posting's fit score is at or above a line you set (**hybrid** mode; below the line it is filled and waits, with the score shown). Anything that needs you — a legal question, a sign-in wall, a CAPTCHA, a validation error — stops the run with the tab left open and filled. Every run stores a receipt of what was entered and where each value came from.

## AI back-ends

Drafting, resume parsing and tailoring go through one function (`apps/web/src/lib/llm/index.ts`). What answers is a setting, per account:

| Back-end | What it is | Who gets it |
|---|---|---|
| gateway | Any service that speaks the OpenAI chat-completions protocol. Presets for **OpenRouter** (`OPENROUTER_API_KEY`) and **OpenCode Zen** (`OPENCODE_API_KEY`); anything else with `KESTREL_LLM=openai-compatible` and a base URL (a local Ollama included). | **The owner's account only**: the sign-in emails in `KESTREL_OWNER_EMAIL`. |
| `anthropic` | Claude API through the official SDK (`ANTHROPIC_API_KEY`). Metered. | Every account, under the plan limits. |
| `claude-cli` | A local `claude -p`. For a dev machine. | The owner's account only. |
| `mock` | Built-in template drafter and rule-based resume reader. No network. | Whoever has nothing else. |

**Which model** is not in the code. By default the gateway is asked what it lists as free today, and the largest few are tried in turn, then its own "any free model" router; a model that is busy or cannot hold the JSON shape is skipped for a while. When a promotion ends nothing needs changing. To pin models, list them in `KESTREL_LLM_MODELS`. Settings and the free-tier limits are in `apps/web/.env.example`.

**Why owner only.** A gateway key is one person's allowance (OpenRouter's free tier is 50 requests a day), and a free endpoint may keep what it is sent. `backendFor(email)` is the one place that decides, and a caller that does not say who is asking never gets the gateway. Other accounts are meant to bring their own key; that is not built yet, and `backendFor` is where it plugs in.

### Drafting from the candidate's own history

A resume is too thin to answer "tell us about a time…". Under **History** a candidate adds what they would re-read before an interview: a story bank, project write-ups, a review. For each question Kestrel picks the story that fits and sends the model only those passages (`lib/llm/knowledge.ts`). The search is by shared words (BM25), runs on the server, costs nothing and needs no embedding model.

It reads the document's own conventions:

- **A finder** ("Story finder", "Which project for which question"): a table from kinds of question to stories. A matching row decides which story is used. A finder is a signpost and is never quoted.
- **Cautions**: a line starting `CAUTION:` or `Your fact needed:`, a warning callout, or a section headed "Limits" / "What not to claim". They bind the chapter they sit in and go to the model as boundaries.
- **Unsettled facts**: a section headed "Facts to reconcile", "Your facts needed" or "Check before saying". Nothing in it is ever evidence. Each row is matched to the stories it concerns, and a figure it disputes is taken out of any answer that states it, until the candidate settles it and removes the row.
- **Work and personal projects are kept apart.** A document is one or the other. Work answers a question about experience; a personal project answers only when asked for one or when no work story fits, and is always labelled as a personal project.
- **Ideas are not experience.** Passages under "How I would…", "Next bets" and the like are marked as proposals and answer only "what would you do" questions.

What comes back is checked without trusting the model (`lib/llm/voice.ts`): dashes, list markers, openers and sign-offs are taken out; an answer that states a figure found nowhere in the candidate's record is dropped; a choice must be one of the form's own options. Eligibility and legal questions never reach a model. Contact details are stripped from every passage and a resume file is never sent to a free endpoint.

Drafting runs in the background: the extension gets a ticket and asks again until the drafts are ready, so a slow free model does not stall the form.

```bash
npm run drafts -w @kestrel/web -- seed/owner "Tell us about a time you disagreed with a decision."            # draft with the configured model
npm run drafts -w @kestrel/web -- seed/owner --prompt "…"                                                     # show what would be sent; call nothing
npm run knowledge -w @kestrel/web -- <source.md> seed/owner/knowledge/<name>.md --title "…" --kind work      # import a document
```

The built-in drafter answers the common question shapes ("why this role", "a project you are proud of", years of experience in the candidate's own trade, located-in-country) from profile facts and declines everything else.

## Tests

```bash
npm test               # unit: taxonomy, option matching, answer memory; engine against real form markup from 11 systems, and their sign-in / consent pages; model back-ends, who may use which, retrieval from a candidate's history, the draft route
npm run test:e2e       # Workday: real Chromium + the built extension walk the practice wizard under a *.myworkdayjobs.com URL, then its account pages (create, sign in, refused, verify by email)
npm run test:journey   # everything: sign-up → resume → live roles → ranking → connect → Autopilot → submit → tracker (needs `npm run dev` running)
npm run test:live      # smoke test on live forms (Greenhouse, Lever, Ashby, Workable, Rippling, BambooHR, Dayforce, Jobvite, SuccessFactors, UKG Ready, Paylocity, JazzHR, Teamtailor, Recruitee, Breezy, Personio); every write request is aborted
npm run test:gates     # on systems that hide the form behind a sign-in or bot check, confirms Kestrel recognises that page; types nothing
npm run supervise -- <name> <url> [<url> …]   # a person signs in; the extension fills each step and the script records it; never submits
npm run dryrun         # the whole journey at scale: discover → rank → Autopilot opens, fills and presses Submit on hundreds of real postings, every write aborted in the browser
```

`npm run dryrun` reads every board of the ten largest systems, takes a couple of postings from each employer, and lets the built extension's Autopilot run them in submit mode with a fictional candidate, while the browser refuses to send anything. Its report (`apps/extension/e2e/captures/dryrun/<run>/report.md`) says how far each went and, for those that stopped, which question stopped them. `-- --help` is the header of `apps/extension/e2e/dryrun.ts`.

For runs with a real, seeded profile on real forms — which upload the resume and type real details, but never press Submit — see `apps/extension/e2e/real.ts` (`feed`, `scan`, `fill`).

`npx playwright install chromium` once before the e2e suites. See [docs/ATS-SUPPORT.md](docs/ATS-SUPPORT.md) for what has been verified against what.

## Before this meets real users

Not done yet, deliberately called out:

- **Billing.** Plans and weekly metering exist (`lib/plans.ts`); there is no checkout. Prices on the site are a hypothesis.
- **Auth.** First-party email + password with hashed sessions, so the app runs with no external services. Replace with a managed provider (OAuth, MFA) before launch.
- **Storage.** Resumes are stored base64 in Postgres. Move to object storage.
- **Database.** Development uses embedded PGlite; set `DATABASE_URL` for real Postgres. Migrations run at boot, which is fine for one instance only.
- **The Claude back-ends have not been exercised here** — no API key was available, and the local CLI on the build machine returned 403. They type-check against the SDK; run them once with a key before relying on them.
- **Workday is verified on one live tenant** (all five steps, in a supervised run) and against a behavioural simulator. Tenants set their own questions and lists: do a supervised run on a second one before claiming Workday accuracy publicly.
- **Creating and signing in to employer-site accounts has only been run on the practice form and on fixtures of the real sign-in pages.** No account has been made on a live site by this code. The first live proof has to be a person's own run in their own browser. One password is used on every employer's site: say so, and keep recommending one made for the purpose. It is stored unencrypted in the extension's local storage.
- **On a multi-step form the extension presses Next itself** once a step has nothing left for the candidate, which saves that step on the employer's site. It never presses Submit outside Autopilot's submit mode. Say so plainly to users.
- **Chrome Web Store.** Not packaged or submitted. The extension requests host access for ~30 ATS domains plus `activeTab`.
- **The practice employer endpoints** (`/practice/*`, `/api/practice/submit`) are unauthenticated demo surfaces; gate or remove them in production.
- **Legal review** of the automation terms of each ATS, of privacy obligations for the sensitive data stored here, and of the Autopilot submit mode.

Product reasoning lives in [docs/STRATEGY.md](docs/STRATEGY.md); the market research behind it in [docs/market-research.md](docs/market-research.md).

## Employer boards, schedule and ratings

- **Boards by platform, no caps.** Kestrel reads every employer board it knows on the platforms it supports — Workday, iCIMS, Greenhouse, Lever, Ashby, Oracle, SuccessFactors, ADP, UKG, SmartRecruiters, Workable, Rippling, Jobvite, BambooHR, Recruitee, Breezy, JazzHR, Teamtailor, Personio — with no limit on boards or postings. New boards come from public new-grad and intern listings, the Common Crawl URL index (resumable, one request every 1.5 s), and every posting you apply to or save. A board that fails three times in a row is set aside and tried again after a week. Roles → "Find more employers" runs discovery now; "Refresh from employer boards" reads every board now. The server also does both by itself (`apps/web/src/lib/scheduler.ts`). `GET /api/jobs/status` reports progress.
- **Daily schedule.** Autopilot → "Run every day by itself": at the set time the extension asks the app, which queues your best new matches (good fit or better, no flags) and starts Autopilot. Chrome must be open; if it is closed at that time, the run starts the next time Chrome opens that day.
- **AI rating.** With a model key (Haiku 5.5 at medium effort by default), Kestrel has the model read the postings the rules rank highest and score each 0–100 with one line of why. The feed blends it in (65% model, 35% rules), shows "AI rated N" on the card, and rates again when the profile changes. It runs in the background within a daily allowance (`KESTREL_RATE_DAILY`, default 1,500) and from Roles → "Rate with AI". Contact details and demographics are never sent.
- **Learning from ratings.** Thumbs up or down on any role; applying counts as a mild up, an interview or offer as a strong one. After three signals, the companies, role families, levels, title words and skills you rate up or down move a role's fit score by up to 15 points, and the card says why. A role rated down leaves the feed. "Forget my ratings" on Roles starts over.

## The application agent

`apps/web/src/lib/agent/`. A model completes what the built-in filler leaves on each page of an application. It runs on the server with tools that read the candidate's record (`get_profile`, `search_history`, `find_saved_answer`) and tools that act on the page (`fill`, `check`, `leave_for_candidate`, `finish`). The extension carries the page actions out and reports what the page shows (`POST /api/ext/agent`, polled like drafts). Every page action is vetted on the server first: sensitive questions are refused, choices must be one of the options, acknowledgements need the candidate's consent rule, and prose may not state a figure the model was not shown in the record. The model is told why each refusal happened and tries again or leaves the field. It never submits; Autopilot's mode (review, hybrid, auto) still decides that. The built-in drafter runs after it on anything still open.

- **Providers:** `providers.ts` speaks two wire formats: Claude's Messages API, and OpenAI-compatible chat completions (DeepSeek, OpenRouter, OpenAI, Ollama, vLLM, Groq…). Presets and variables are in `.env.example`, "Application agent". Each provider's assistant message is replayed as returned, so thinking blocks and DeepSeek's `reasoning_content` survive tool round trips.
- **Who:** the owner's account only, until `KESTREL_AGENT_FOR=all`.
- **Try it:** `/app/agent` runs it on a sample application and shows each tool call. Autopilot → "Let the AI agent finish…" turns it on for runs.
- **Tests:** `apps/web/test/agent.test.ts` runs the same scripted conversation through both wire formats. `npm run e2e:journey` covers it end to end against a scripted model: start `node apps/extension/e2e/fake-model.mjs 4555`, then start the dev server with `KESTREL_AGENT=openai-compatible KESTREL_AGENT_BASE_URL=http://localhost:4555/v1 KESTREL_AGENT_MODEL=scripted KESTREL_AGENT_FOR=all`.

## Outcomes, reliability, guardrails, API, hosting

- **What employers said** (Insights): employers' replies are classified (confirmation, assessment, interview, offer, rejection) and matched to their application, and the tracker moves on its own. You get the interview rate overall and by Autopilot versus by hand. Two ways in:
  - Gmail, read in the browser, with only verdicts sent to the server.
  - Forwarding to a Kestrel address, with no Google scope at all.

  See `docs/mail.md` and `docs/google-verification.md`.
- **Reliability** (Insights): success rate by applicant system, why runs stopped, the fields drivers could not write, and a downloadable capture of each failing form. The capture holds structure only, never answers (`lib/reliability.ts`).
- **Reputation rules** (Autopilot page): at most N applications per employer per period, never the same role twice within a window, and a minimum fit score. They are checked when queuing and again when a run opens (`lib/guardrails.ts`).
- **API, command line, MCP server**: tokens on the Connect page, `/api/v1`, and `packages/cli` (`kestrel …` and `kestrel mcp`). See `docs/api.md`.
- **Hosting**: `Dockerfile`, `docs/hosting.md`, `docs/chrome-web-store.md`.

