# Kestrel

A job-search copilot for any role. It reads openings straight from employers' applicant systems, ranks them against your profile, fills the application in your own browser (Workday included), and shows field by field what it entered. An opt-in Autopilot works through a queue and can submit for you.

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
- Employers on your exclusion list are never shown, queued or opened.
- Other countries' citizenship, criminal history, clearance, non-competes: never filled.
- No CAPTCHA solving, no account creation, no LinkedIn or Indeed automation.

## Autopilot

`Roles → Queue for Autopilot`, then start it from the Autopilot page. The service worker takes one queued application at a time, opens it in a background tab, and the content script fills it, drafts short answers from your profile, walks multi-step forms, and then either leaves the tab for you (**review** mode, default) or presses Submit (**auto** mode) when no required question is open. Anything that needs you — a legal question, a sign-in wall, a CAPTCHA, a validation error — stops the run with the tab left open and filled. Every run stores a receipt of what was entered and where each value came from.

## AI back-ends

Drafting, resume parsing and tailoring go through one function with three back-ends, chosen by `KESTREL_LLM` (see `apps/web/.env.example`):

| Value | What it is |
|---|---|
| `anthropic` | Claude API through the official SDK. Default when `ANTHROPIC_API_KEY` is set. |
| `claude-cli` | Shells out to a local `claude -p` (Claude Code). For a dev machine with no API key. |
| `mock` | Built-in template drafter and rule-based resume reader. No network. Default when nothing is configured. |

The mock answers the common question shapes ("why this role", "a project you are proud of", years of experience, located-in-country) from profile facts and declines everything else.

## Tests

```bash
npm test               # unit: taxonomy, option matching, answer memory; engine against real form markup from 11 systems, and their sign-in / consent pages
npm run test:e2e       # Workday: real Chromium + the built extension walk the practice wizard under a *.myworkdayjobs.com URL
npm run test:journey   # everything: sign-up → resume → live roles → ranking → connect → Autopilot → submit → tracker (needs `npm run dev` running)
npm run test:live      # smoke test on live forms (Greenhouse, Lever, Ashby, Workable, Rippling, BambooHR, Dayforce, Jobvite, SuccessFactors, UKG Ready, Paylocity, JazzHR, Teamtailor, Recruitee, Breezy, Personio); every write request is aborted
npm run test:gates     # on systems that hide the form behind a sign-in or bot check, confirms Kestrel recognises that page; types nothing
npm run supervise -- <name> <url> [<url> …]   # a person signs in; the extension fills each step and the script records it; never submits
```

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
- **On a multi-step form the extension presses Next itself** once a step has nothing left for the candidate, which saves that step on the employer's site. It never presses Submit outside Autopilot's submit mode. Say so plainly to users.
- **Chrome Web Store.** Not packaged or submitted. The extension requests host access for ~30 ATS domains plus `activeTab`.
- **The practice employer endpoints** (`/practice/*`, `/api/practice/submit`) are unauthenticated demo surfaces; gate or remove them in production.
- **Legal review** of the automation terms of each ATS, of privacy obligations for the sensitive data stored here, and of the Autopilot submit mode.

Product reasoning lives in [docs/STRATEGY.md](docs/STRATEGY.md); the market research behind it in [docs/market-research.md](docs/market-research.md).
