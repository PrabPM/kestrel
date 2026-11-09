# Kestrel for your own job search

Prabhjot, this is your guide to running Kestrel on your own Mac and using it across every job portal. It is written for using the app, not for working on its code. Written 8 November 2026. For the engineering history, see [HANDOVER.md](HANDOVER.md) and [docs/UAT-2026-11-08.md](docs/UAT-2026-11-08.md).

**No password, key or token is in this file or anywhere in the repo.** You type each one yourself, once per machine.

## Contents

1. [What Kestrel does for you](#1-what-kestrel-does-for-you)
2. [First-time setup on a fresh Mac](#2-first-time-setup-on-a-fresh-mac)
3. [Your profile and saved answers](#3-your-profile-and-saved-answers)
4. [Running Autopilot day to day](#4-running-autopilot-day-to-day)
5. [When a run stops ("Needs you")](#5-when-a-run-stops-needs-you)
6. [Portal by portal](#6-portal-by-portal)
7. [Verification codes](#7-verification-codes)
8. [Open questions, with and without a Claude key](#8-open-questions-with-and-without-a-claude-key)
9. [Where things stand (8 November 2026)](#9-where-things-stand-8-november-2026)
10. [Updating Kestrel](#10-updating-kestrel)
11. [Privacy and safety](#11-privacy-and-safety)
12. [Troubleshooting](#12-troubleshooting)
13. [Starting over in a new browser](#13-starting-over-in-a-new-browser)

---

## 1. What Kestrel does for you

Kestrel has two parts: a web app that runs on your Mac at http://localhost:3000, and a Chrome extension. Together they:

- **Find roles.** Kestrel reads employers' own job boards on Workday, Greenhouse, Lever, Ashby, iCIMS, Oracle, SmartRecruiters, SuccessFactors, ADP, UKG and about ten smaller systems. It ranks the roles by fit to your profile.
- **Fill and submit applications** in your own Chrome, using your profile, résumé and saved answers. On Workday, Oracle, iCIMS and similar sites it also creates your account on the employer's site and signs in, with the password you saved in the extension.
- **Answer open questions** from your record (résumé, Paytm story bank, portfolio, past answers). Until there's a Claude key, a stand-in model does this from your record only. It never invents facts.
- **Stop only on what needs you:** a question your record doesn't settle, a CAPTCHA, a security code you have to enter yourself, or a site problem. The tab stays open and filled, and the run is marked **Needs you** with the reason.

It never solves CAPTCHAs, never uses LinkedIn or Indeed, and never tries a password twice on the same sign-in.

## 2. First-time setup on a fresh Mac

You need **Node.js 22 or newer** (`brew install node`) and Google Chrome.

1. **Get the code.**
   ```bash
   git clone https://github.com/PrabPM/kestrel.git
   ```
   On a machine that already has it, run `git pull` in that folder instead.
2. **Double-click `Start Kestrel.command`** in the repo folder. It:
   - installs packages (only when they're missing or changed);
   - copies `apps/web/.env.owner.example` to `apps/web/.env.local` the first time (your settings, with no keys in them);
   - builds the extension into `apps/extension/dist`;
   - starts the app on http://localhost:3000;
   - loads your profile, résumé, story bank and saved answers from `apps/web/seed/owner`;
   - opens the app in your browser.

   Keep that Terminal window open. Closing it stops Kestrel.
3. **Kestrel's own sign-in.** The first start generates a password for your Kestrel account and writes it to `apps/web/seed/owner/credentials.local.json`. Git ignores that file, so it's never committed. To keep the same sign-in, copy the file over from your old machine before starting. Sign in at http://localhost:3000 with the email in that file.
4. **Load the extension in Chrome.**
   1. Open `chrome://extensions` and turn on **Developer mode**.
   2. Choose **Load unpacked** and select `apps/extension/dist`.
   3. If `dist` is missing, run `npm run build:ext` in the repo folder first. Start Kestrel.command also does this.
5. **Connect the extension.** In Kestrel, go to **Extension → 2. Connect**, then reload the Kestrel page.
6. **Connect Gmail** (ahluwaliaps@gmail.com, the address your employer-site accounts use). Click the Kestrel toolbar button, then **Connect Gmail**, and choose that account. Kestrel reads only verification codes and links, read-only, and nothing from the mailbox goes to Kestrel's server.
   - This needs `KESTREL_GOOGLE_CLIENT_ID` in `apps/web/.env.local`. Copy `.env.local` from your old machine, which already has it.
   - If you're setting it up from scratch, follow "One-time setup" in [README.md](README.md#reading-verification-emails), then rebuild the extension.
7. **Save your employer-site passwords**, typing them yourself. Go to **Extension → 3. Accounts on employers' sites**. The same boxes are under **Profile → Employer-site accounts**.
   - **Job-site password:** the password Kestrel uses to create and sign in to your accounts on Workday, iCIMS, Oracle and the rest.
   - **Older password (optional):** for sites where you already had an account under a different password. Kestrel tries it only on sign-in pages, and never uses it to create an account.

   Both stay in this Chrome profile's extension storage. They never go to Kestrel's server or into the repo.
8. **Optional, a Claude key** for real Haiku answers instead of the stand-in. See section 8.

## 3. Your profile and saved answers

- **Where it lives.** Everything Kestrel knows about you is in `apps/web/seed/owner`:
  - `profile.json`: profile, standing answers and preferences, including your excluded employers.
  - `answers.json`: 258 saved answers at the last save, 84 of them written for one specific employer.
  - Your résumé and cover letter PDFs.
  - `knowledge/`: the Paytm story bank and portfolio projects, which open questions are answered from.

  Start Kestrel.command loads all of it into the app.
- **Changing things.** Use the **Profile** page for facts and standing answers, and the **Answers** page for saved answers. When a run stops on a question, answering it there saves the answer too. Kestrel uses the new answer from the next application on.
- **Saving back to the repo.** Before you stop, or before you move to another machine:
  1. Double-click **`Save profile and answers.command`** while Kestrel is running. It writes your current profile and answers back into `apps/web/seed/owner`, with no passwords.
  2. Commit that folder and push.

  Do this today too: answers saved during today's runs (Evercommerce, Cambium, the Federal Reserve role and others) are only in the running app until you save.
- **Reloading from the files.** If you edit `apps/web/seed/owner/*` by hand, double-click **`Reload profile.command`** to push the changes into the running app.
- **Standing answers already set from what you told Kestrel:**
  - U.S. citizen, authorised to work, no sponsorship needed.
  - No non-compete or confidentiality agreement.
  - Consent to background checks.
  - Never convicted, never discharged.
  - No conflict of interest, not a government employee.
  - Accept acknowledgements and consents.
  - Accept employers' rules against AI use in interviews.
  - Self-identification declined.
- **Added from your answers on 8 Nov 2026:**
  - **No regulatory history:** Profile → Legal questions, "Has a regulator … ever barred, disciplined or investigated you?" → No.
  - **No citizenship other than the U.S.:** Profile → Eligibility, "Are you also a citizen of any other country?" → No.
  - **Languages: English and Hindi:** Profile → Basics, "Languages you speak". How well you speak each is not recorded, so proficiency questions stay yours.

  Kestrel answers those questions for you from now on. When a form asks for details ("If yes, explain…"), it is still left to you.

  Your latest employer is WebMD (Senior Product Manager, current), which is already in your experience.

## 4. Running Autopilot day to day

1. **Find roles.** **Roles → Refresh from employer boards** reads every board again. The server's own background crawl is off (`KESTREL_SCHEDULER=off`), because it once grew the database to 17 GB, so refresh by hand when you want new roles.
2. **Queue them.** Use **Queue for Autopilot** on a role, or **Autopilot → Queue my 5 best matches**.
3. **Start.** Go to **Autopilot → Start Autopilot**.
   - Up to three applications run at a time, beside the queue on the Autopilot page.
   - Workday, Oracle, iCIMS and the other account sites each get a background tab of their own, because a sign-in can't hold inside the page.
   - Keep the Autopilot tab open while it runs.
4. **The rules on the Autopilot page, as set for you:**
   - **Submit it for me:** submits only when no required question is open and nothing failed. You get a receipt for each, showing every field and where its value came from.
   - **No daily limit** on your account.
   - **Consents:** acknowledgements a form won't go on without are ticked for you.
   - **Reputation rules:** at most 3 applications to one employer every 30 days, and never the same role twice. Postings that would break a rule are skipped, and the run says why. You can change the numbers there.
   - **Run every day by itself** (optional): at a set time, Kestrel queues your best new matches and starts. Chrome must be open.
5. **Keep the Chrome window on screen while Workday runs.** Workday only finishes a step in a tab Chrome is actually drawing.
   - If the Chrome window is minimised or covered by another app, runs stop with "Chrome was not drawing this tab…".
   - Kestrel briefly brings a tab to the front when it needs to, then gives the window back.
   - Put Chrome on its own part of the screen, or a second display, and press **Try again** on those runs.
6. **Don't click around in the tabs Kestrel is using** while a round runs. Bringing another tab to the front can hide the one Kestrel is drawing.
7. **After updating or reloading the extension, reload the Kestrel page.** The page loses its link to the extension until you do. Never reload the extension in the middle of a round.

## 5. When a run stops ("Needs you")

Each stopped run on the Autopilot page shows its reason, its receipt (expand it), **Open application** and **Try again**. What to do for each kind:

| The reason says | What it means | What you do |
|---|---|---|
| "N required questions need you: …" | Your record doesn't settle it: a legal question, a fact not in your profile, a cover letter. | Answer it once, in the open tab or on the Answers page, then **Try again**. Kestrel remembers it. An answer written for one employer (an essay naming them) is used only for that employer, under any of its names. |
| "Complete the CAPTCHA…" | A bot check. Kestrel never solves these. | Open the tab, solve it, and press the form's button. |
| "The site emailed a security code to finish submitting…" (Greenhouse) | Greenhouse's check against automated applications. | Kestrel has found the code in Gmail. Open the tab and press **Enter the code** in the Kestrel panel. |
| "The site turned down the sign-in…" | An account already exists on that site under another password. | Save your **Older password** (section 2, step 7), then **Try again**. |
| "Workday kept saying 'Something went wrong. Please refresh the page'…" | A Workday error. Kestrel already reloaded twice. | **Try again** later. |
| "Chrome was not drawing this tab…" | The Chrome window was minimised or covered. | Keep Chrome on screen, then **Try again**. |
| "The site keeps returning to this step after it is submitted" (iCIMS) | iCIMS refused the step three times. | Open the tab, see what iCIMS is asking for, and finish it yourself. |
| "3 applications to X in the last 30 days already…" | Skipped by your reputation rules. | Nothing, or raise the limit on the Autopilot page. |
| "The form reported: Errors Found …" | The site refused a value. | Open the tab, fix the named field, and press Save and Continue. Or answer it and **Try again**. |

**Several at once.** **Try again** on a run puts it back in the queue. To retry many runs, there's an API call: `POST /api/v1/autopilot/retry {ids: [...]}` with a token from the Connect page (see [docs/api.md](docs/api.md)). Then press **Start Autopilot** again.

## 6. Portal by portal

| Portal | Account? | What Kestrel handles | What you do / quirks |
|---|---|---|---|
| **Workday** | Yes, one per employer | Creates the account, opens the emailed activation link from Gmail, signs in, and fills My Information, My Experience, Application Questions, Voluntary Disclosures and Self Identify. It answers "How did you hear" lists with branches, reloads on Workday's "Something went wrong", and recognises an application already listed on Candidate Home. | Keep Chrome on screen. Kestrel brings the tab to the front to type dates (Workday saves a date only when the cursor leaves the box). It chooses "N/A" rows, and matches answers saved under an employer's other names ("EverCommerce Solutions Inc." = "Evercommerce"). |
| **Oracle Recruiting** | Email code | Enters your email and types the emailed code from Gmail. Enters the address from the ZIP code up and matches the e-signature to your last name. | Ford's code never arrived, so Ford needs you. Oracle's own careers site is on your excluded list. |
| **iCIMS** | Yes | Creates or signs in, works inside iCIMS's frame, treats "Submit Profile" as a step, and fills iCIMS's own dropdowns. | Some employers (ICE) add an hCaptcha, which is yours. Mercury sent the run to `login.icims.com`, so sign in there yourself. |
| **Greenhouse** | No | Fills and submits. | At Submit, Greenhouse may email a security code: press **Enter the code** (section 5). |
| **Lever** | No | Fills and submits. | None noted. |
| **Ashby** | No | Fills and submits, and recognises Ashby's thank-you screen. | None noted. |
| **SmartRecruiters** | Yes | Presses Apply once and fills, in a tab of its own. On the newer "oneclick-ui" form it fills City, phone country code and the résumé, and finds the Next inside its components. | Its Next moves on only in a tab Chrome is drawing: keep the Chrome window on screen (not covered by another window) while these run. |
| **SuccessFactors, ADP, UKG, Taleo** | Usually | Creates or signs in, then fills. | These have run less often. Watch the first few. |
| **Smaller systems** (Workable, Rippling, BambooHR, Jobvite, Recruitee, Breezy, JazzHR, Teamtailor, Personio, Paylocity, Dayforce) | Mostly no | Fill and submit. | BambooHR lists open only on a drawn tab, and Kestrel brings the tab forward for them. |

## 7. Verification codes

- **Gmail:** Kestrel reads codes and activation links from your Gmail (ahluwaliaps@gmail.com). It only takes messages that arrived after the site sent one, that point back at that same site, and that it hasn't used before. It never takes password resets.
- **Kestrel's code inbox:** besides Gmail, the extension reads Kestrel's own inbox. That inbox holds mail forwarded to your Kestrel address, and codes pushed to `POST /api/v1/codes` by an SMS or mail service, a script, or an orchestrator. This is the hook for automating codes later.
- **`KESTREL_CODES`** in `apps/web/.env.local`:
  - `inbox`: read everything, and wait only where a mailbox is connected.
  - `api`: also wait with no mailbox, for a pushed code.
  - `mock`: `api` plus a stand-in that answers code steps on sites served from this Mac with `KESTREL_MOCK_CODE`. Never for a real employer.
  - Yours is set to `mock`.
- **Greenhouse's code at Submit** is found and offered. You press **Enter the code** yourself.

## 8. Open questions, with and without a Claude key

Open questions (essays, "why us", years with a tool, yes/no questions your profile doesn't cover) go to Kestrel's application agent.

- **Now (no API credits):** `KESTREL_AGENT=mock` and `KESTREL_LLM=mock` in `apps/web/.env.local`. The stand-in answers from your record and saved answers, and leaves anything it can't support for you, with a reason.
- **With a Claude key:** in `apps/web/.env.local`, set `KESTREL_AGENT=anthropic` and add `ANTHROPIC_API_KEY=…`. Never commit the key. Restart Kestrel afterwards.
  - The agent's model is `KESTREL_AGENT_MODEL` (default `claude-haiku-5-5`, so leave it unset). `KESTREL_MODEL` is the **backup drafter's** model, not the agent's.
  - Leave `KESTREL_AGENT_BASE_URL` unset for Claude: Kestrel warns in its log if it is set, or if `KESTREL_AGENT_MODEL` is not a `claude-` model.
  - To have the backup drafter use Haiku as well: `KESTREL_LLM=anthropic` and `KESTREL_MODEL=claude-haiku-5-5`. Set `KESTREL_RATE_DAILY=0` unless you want jobs rated in the background (that spends credits too).
  - `KESTREL_AGENT_EFFORT` is `medium` by default (`low`, `high`, `xhigh` and `max` also work).
- What Haiku is given on every page: today's date, the job and where it is, what the posting says (pay range, travel, hybrid/remote, minimum years), your whole profile with its figures worked out (pay per year, month and hour; your phone in each format; years; degrees; languages), your saved answers to the questions on the page, what earlier pages of the same application were answered with, and the answering rules you set (how-heard, travel, pay, consents…). It is told each field's format (numbers only, dates, links, the exact rows of a list).
- What it can never do, whatever it says: answer eligibility, EEO, legal, clearance or export questions; answer English/Hindi proficiency, debarment or False Claims Act, health-care-professional questions, cover letters or AI-use attestations; tick a box nobody recognises; give a figure, link or phone number that is not in your record. Kestrel refuses those answers and Haiku leaves them for you with a reason.
- If Anthropic refuses the key or says the credit balance is too low, the agent stops for 10 minutes and the run's stop message says "The AI agent could not run (…)". Busy or overloaded moments are retried automatically.
- On the Autopilot page, **AI fills everything, A to Z** shows which model is answering.

## 9. Where things stand (8 November 2026, evening)

**145 applications submitted** (Muon Space and Defense Unicorns today, after 143).

**Waiting on you:**

- **Keep the Chrome window on screen during rounds.** Chrome stops drawing a window that another window covers. Workday and SmartRecruiters forms do not move on in a page Chrome is not drawing. Sportradar, Mirantis and Versant (SmartRecruiters) are filled and stop at Next for this reason, and the two GHR runs (Workday) need it too. Put Chrome beside the Claude app, or on a screen of its own, then press **Try again** on them.
- **Older password: 38 applications.** Sites where an account already existed under another password, including Santander, Thyssenkrupp, Guidewire, CME Group, MSK, Ensemble, HP and UMB. Save it under **Older password** (section 2, step 7) and retry them.
- **Greenhouse security codes** (press **Enter the code**, section 5): LeoLabs (2), impact.com, Remodel Health, FourKites, Katalyst and Insurify.
- **Submit was pressed, but no confirmation was recognised.** Look for the employer's email before applying again: InterSystems, Questanalytics, EXA, Mercor, Clasp Group, Toast, Zoox, Runpod, Openloop Health, Flint, Embedding VC and Bjak.
- **Your résumé header:** it reads "Prabhjot S. A." with the older number (404) 464-6692. Oracle fills its form from the résumé, so **Photon was submitted as "Prabhjot A" with that number.** Kestrel now enters your name and phone again from your Profile when a form holds something else. Consider updating the résumé file itself.
- **Cover letters:** FUJIFILM, Emerson, Sinclair and Hilton require one.
- **Race lists with no way to decline:** ADI, GCI and Nokia (Oracle, which reports only "issues to fix"), Subaru (also gender, and it would not keep Postal Code, City and State) and ABC Fitness. Tell Kestrel what to choose, or finish these by hand.
- **iCIMS, CAPTRUST and Urban Outfitters:** the profile step comes back after each submit. It asks for an account password and has an hCaptcha. Finish these by hand.
- **Sign-ins and identity checks:** Navitus (sign in at `login.icims.com`), Ford (identity check), Medtronic ("Invalid Token"), Mercury and Emerson.
- **Questions only you can answer:**
  - CSI: customer waiver.
  - Caris: prior offer, engagements, ownership, essential functions.
  - Hitachi: essential functions.
  - Frost Bank: bond, pending charges, salary history.
  - Northrop: debarment and the False Claims Act.
  - Boeing: years with each tool.
  - Abbott and J&J: health-care-professional questions.
  - Envista: years in IT.
  - Commerce Bank: reason for leaving each job.
  - Chamberlain: minimum experience in PM, engineering or product-owner roles.
  - Goldman: "Name of Latest Employer" has no WebMD row. Choose "Other" and type WebMD.
  - J&J and H&R Block: your proficiency in English and in Hindi.
  - Westlake: "How did you hear" offers only "Advertising" and "Recruiter".
  - Prosper: an unlabelled required "Yes" box.
  - AZ Blue: relationship and board questions.
  - HP: the export-control question (only its preamble shows).
  - Cohesity: citizenship or permanent residency in a list of nations Kestrel cannot see.
  - Iceye: every country where you hold a right to permanent residency.
  - TRM Labs: seniority level, remote-work years, whether you had heard of TRM, and how you found the job. Its second-citizenship question is now answered (None).
  - RevenueCat, Netic, Life.Church, Wonderschool, USAFacts, Surge AI and Perplexity: open-ended questions or exercises.
  - ICE: press Submit Profile, then do the hCaptcha.
- **Confirm three answers Kestrel gave:**
  - **Northrop:** "Have you ever held a security clearance?" → No.
  - **Boeing:** "experience with data and metrics reports" → Yes, from your merchant dashboards and MIS work.
  - **J&J:** relevant years → 5, but your saved Synechron answer says 4.
- **Five saved answers to delete** (Answers page): "Address 2", "Address 3", "Address Line 2", "Address line 3" and "Home Address - Line 2" each hold your whole address. Kestrel no longer uses them for a later address line, but they are wrong.
- **IDEMIA** (iCIMS) ran 25 minutes twice without finishing. Finish it by hand.
- **Don't re-run:** Tempus (most likely submitted already), Flutter (Candidate Home already lists an application) and NCR "Agentic Commerce" (3 applications to NCR in 30 days).
- **When you're done:** revoke the "Claude session monitor (8 Nov)" and "Claude session monitor (8 Nov, evening)" tokens on the **Connect** page. They were made for today's monitoring.

## 10. Updating Kestrel

1. Stop Autopilot, or wait until no run is going.
2. Run `git pull` in the repo folder.
3. Double-click **Start Kestrel.command**. It reinstalls if needed and rebuilds the extension. If Kestrel is already running, run `npm run build:ext` instead.
4. On `chrome://extensions`, press the reload arrow on Kestrel.
5. **Reload the Kestrel page**, so it reconnects to the extension.

## 11. Privacy and safety

- **Keep the repo private.** It holds your profile, résumé, saved answers and story bank.
- **Never commit:**
  - passwords;
  - `apps/web/seed/owner/credentials.local.json`;
  - `apps/web/.env.local`;
  - API keys or Kestrel tokens (`kst_…`).

  Git already ignores the credentials file and `.env.local`.
- **Ishwarya's data stays out of this repo.** It's git-ignored and kept in its own private repo.
- **Kestrel never solves CAPTCHAs,** never uses "Sign in with Google" on employer sites, and never automates LinkedIn or Indeed.
- **Employer-site passwords stay in this Chrome profile's extension storage.** Removing the extension, or using another Chrome profile, means typing them again.

## 12. Troubleshooting

| Symptom | What to do |
|---|---|
| Start Autopilot does nothing | Reload the Kestrel page. If you reloaded the extension, the page lost its link to it. |
| Runs stop with "Chrome was not drawing this tab" | Keep the Chrome window visible and uncovered, then **Try again**. |
| "The extension did not answer" on the Extension page | Reload the Kestrel page. Check that the extension is on in `chrome://extensions`. |
| Codes aren't found | Toolbar button → is Gmail connected to ahluwaliaps@gmail.com? If not, **Connect Gmail**. |
| A site turns down the sign-in | Save your **Older password**, then **Try again**. |
| Same question stops several runs | Answer it once on the Answers page (or Profile, if it's a standing fact), then **Try again** on each. |
| An essay saved for one employer isn't used | It's used only for that employer. Kestrel matches the employer's other names. If it still isn't used, save it again under the name the Autopilot queue shows. |
| The app is slow or hangs | Keep `KESTREL_SCHEDULER=off` in `.env.local`, and refresh roles by hand. |
| Something else on one form | Open the run's receipt, then the tab. **Try again** once, and finish by hand if it repeats. |

## 13. Starting over in a new browser

If you close every tab, or quit Chrome and start fresh in the same Chrome profile:

1. Check Kestrel is still running. Closing Chrome doesn't stop it, but closing its Terminal window does. If it's stopped, double-click **Start Kestrel.command**.
2. Open http://localhost:3000 and sign in, if asked, with the email in `apps/web/seed/owner/credentials.local.json`.
3. Open the **Extension** page and check it shows connected. If not, press **Connect** and reload the page.
4. Click the Kestrel toolbar button and check that **Gmail** is connected to ahluwaliaps@gmail.com. Reconnect it if it says otherwise.
5. On **Extension → 3. Accounts on employers' sites**, check that **Job-site password** (and **Older password**, if you saved one) say "Saved in this browser". They stay in this Chrome profile. A new Chrome profile or another machine needs them typed again.
6. Go to **Autopilot**, queue what you want, and press **Start Autopilot**. Then leave the Chrome window on screen.
