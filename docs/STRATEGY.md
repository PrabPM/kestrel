# Product strategy

Working name: Kestrel. This is the reasoning behind what was built; the evidence is in [market-research.md](market-research.md).

## The bet

**A job-application copilot that is as automated as the candidate wants and can always show its work.** For any role: nothing about a particular career is built into the product. What a person is looking for — role families, excluded titles, seniority, locations, standing answers — is their profile.

Three things in the research point here:

1. **The category has converged.** Jobright and Simplify offer the same feed + autofill + tailoring at about $40 a month. Competing on the same features means out-spending the leaders.
2. **The pain is trust, not speed.** Complaints cluster on autofill that silently leaves blanks (worst on Workday), invented resume content, wrong eligibility answers, stale listings and billing traps. Mass auto-apply converts at roughly 0.5–2% per application and ATS vendors now score for it.
3. **Enterprise forms are where incumbents are weakest.** Workday, iCIMS and Oracle carry most non-startup hiring, and that is where "looks filled, submits blank" happens.

## What is different, concretely

| | Built |
|---|---|
| A feed read from employers' own boards, retired when postings are taken down, grouped into ~20 role families | `lib/jobs/roles.ts`, `sources.ts`, `ingest.ts` |
| Per-person search rules: families, title exclusions, a ceiling on years required | `packages/shared/src/schema.ts` (preferences), `lib/queries.ts` |
| Fit scoring against the person's own titles, skills, level, location and degrees, with blockers flagged up front | `lib/jobs/match.ts`, `lexicon.ts` |
| Autofill that handles enterprise multi-step forms and reads every field back | `apps/extension/src/engine` |
| A per-field report: filled / needs you / suggested / failed, with reasons | `content/panel.ts` |
| Eligibility, EEO and standing answers that are replayed exactly as set and never inferred; legal questions never filled | `packages/shared/src/taxonomy.ts` |
| Answer memory that matches by meaning, keeps prose per employer, and refuses to paste another company's essay | `similarity.ts` |
| A profile that can live in a file | `apps/web/scripts/seed.mjs` |
| Autopilot with a receipt per application | `background.ts`, `content/index.ts` |

## The Autopilot decision

The research recommends stopping before Submit: platforms and the most-used open-source tools converged there, and unattended volume is what employers filter. The product direction is nevertheless end-to-end automation, so Autopilot ships — shaped to keep what the research says matters:

- **Review mode is the default.** Submit mode is an explicit choice, and (in the pricing hypothesis) a paid one.
- **It submits only complete applications.** Any required question it will not answer stops the run and leaves a filled tab.
- **It runs in the candidate's browser, as the candidate.** No server-side submission, no proxy identities, no CAPTCHA solving, no LinkedIn or Indeed.
- **A daily cap, ten by default.**
- **A receipt for every submission.**

Watch after launch: interview rate per application for Autopilot versus assisted submissions; the share of runs ending "needs you" (if it is high, the answer library needs work); and any employer or ATS complaint.

## Pricing hypothesis

Free: unlimited autofill, feed, tracker, saved answers, Autopilot in review mode, a weekly allowance of drafts and tailored resumes. Pro: $29 a month, $69 a quarter, or a $12 non-renewing week pass — below the $39.99 cluster, shown before sign-up, cancelled in one click. None of this is validated; billing is not wired.

## Getting to $10M ARR

$10M ARR is about 28,000–35,000 concurrent subscribers at $24–30 a month, with a paid lifetime near three months — on the order of 110,000–140,000 new payers a year, and 2–7 million sign-ups at category conversion rates. No independent company in the category has a verified $10M; the leader reports about $7M.

What has to be true:

1. **Workday-grade accuracy that can be published.** A per-ATS accuracy page, measured on the regression harness and on supervised live runs, is marketing no competitor has.
2. **A beachhead with urgency.** The research points at candidates with the most at stake in a wrong answer and a clock running — international students and workers on OPT / H-1B, and experienced people after a layoff. The product is general; go-to-market is not.
3. **Institutions as distribution.** University career offices and bootcamps buy tools for these populations. Contracts are small; reach is the point.
4. **An employer-side line later**, opt-in per application: routing verified-human, high-intent applicants is what ATS vendors are now trying to buy.

First milestone, before any of that: instrument free-to-paid conversion and paid lifetime. The model needs roughly 4% and three months; nobody in the category publishes either.

## Next

**Now → launch readiness:** a supervised Workday pass on real tenants; one run of the Claude back-ends with a key; checkout; managed auth; object storage; Chrome Web Store submission; counsel review of ATS terms, privacy obligations and submit mode.

**Then:** server-rendered PDF for tailored resumes so they can be attached; a second document slot for cover letters; confirmation-email status sync; deeper iCIMS / SmartRecruiters / Oracle support; the published per-ATS accuracy page.

## Risks, plainly

- **Copyable.** Incumbents could ship a fill report and semantic answer reuse in a quarter. The durable assets are the regression harness, accumulated answer memory and the trust brand.
- **Platform reaction.** ATS vendors are adding fraud scoring and identity checks. User-present filling is the safest posture; unattended submission is the most exposed part of the product.
- **Selector maintenance** is a permanent cost, not a one-off.
- **Sensitive data.** Work authorization, citizenship, demographics and disability answers are regulated. A breach or a wrong eligibility answer is the worst outcome this product can cause, which is why those paths are the most constrained in the code.
