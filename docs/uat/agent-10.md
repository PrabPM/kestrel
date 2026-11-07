# Kestrel UAT — agent-10 (batch 10)

## Runs

| # | Kestrel id | Company | Role | ATS | Result | Kestrel counts | What you fixed by hand |
|---|---|---|---|---|---|---|---|
| 1 | ashby:atob:7e6b901e-18ef-44fa-a95b-51f9f6c19184 | AtoB | Senior Product Manager | Ashby | submitted ("Your application was successfully submitted") | 8 filled / 0 need you / 3 to review / 0 failed | Replaced Kestrel's 'Additional information' draft (it was a behavioural answer about roadmap prioritisation/validation, not relevant to a free-form 'additional info' box) with a short intro note; Portfolio was empty → GitHub URL (known bug c) |
| 2 | ashby:lorikeet:fdd30368-c3a4-4431-91a8-5ebe30f1ec99 | Lorikeet | Senior Forward Deployed Product Manager | Ashby | submitted ("Thank you for your application!") | 7 filled / 0 need you / 2 to review / 0 failed; drafting failed: "Kestrel took too long to respond" | Pronouns/name question left empty → "Prabhjot (he/him)"; "Do you know anyone at Lorikeet? If so, who?" Kestrel put "NA" → "No"; wrote the AI-usage story (BOSS-GPT) by hand since AI draft timed out; panel was collapsed and nothing auto-filled until opened |
| 3 | ashby:leadbank:32477853-c075-4a83-a621-9aaa30988f72 | Lead (Lead Bank) | Senior Product Manager | Ashby | submitted ("Thank you for your interest in Lead!…") | 15 filled / 0 need you / 6 to review / 0 failed | 'Additional information' was pre-filled with my AtoB-specific text ("…so AtoB's mission…") → rewrote for Lead; Portfolio empty → GitHub (known c); required "Have you ever provided any contract work for Lead…?" left unanswered → No; ignored AI prose suggestion for the 'Other' link field |
| 4 | greenhouse:grvty:4467300009 | GRVTY | Product Owner | Greenhouse | skipped: requires active Secret clearance (ability to obtain TS/SCI) | n/a (not opened) | — |
| 5 | lever:Flex:c70aae5b-e59e-43a6-86e0-96ffd8d7ed13 | Flex (Flexbase) | Product Owner, Growth | Lever | skipped: duplicate — on Submit, Lever showed "Your application was already submitted" (previous application May 20, 2026); not counted | 8 filled / 0 need you / 3 to review / 0 failed | Portfolio URL empty → GitHub (known c); nothing else needed |
| 6 | greenhouse:ondofinance:4377888009 | Ondo Finance | Senior Product Manager, Growth | Greenhouse | submitted ("Thank you for applying.") | 13 filled / 0 need you / 0 to review / 0 failed | "Are you currently authorized to work in the United States without the need for employer sponsorship?" = No → Yes (known bug a) |
| 7 | ashby:assured:5378a410-841f-4979-add4-670112b3c6fa | Assured | Senior Product Manager | Ashby | NOT submitted — stopped: shared submitted count reached 102 (≥100) while form was ready; left unsubmitted and not written to the shared log so it stays available | 9 filled / 0 need you / 2 to review / 0 failed | Required "Do you currently reside in the US?" left blank (Kestrel only offered saved answer 'Yes' as a suggestion) → Yes; ethnicity typeahead empty → "I choose not to answer"; sponsorship No, pronouns He/Him, gender/veteran decline were correct |

Remaining batch-10 roles (Presence, Reddit, Dandy, Nava PBC, Steno, Chainguard, Flodesk, Reply, Runpod, Roblox, Agiloft, CodeRabbit, Livefront, Fundamental) were not attempted: the shared goal of 100 submissions was reached.

## Kestrel bugs (new, not in the known list)

- **Ashby — 'Additional information' (optional free-text)**: Kestrel's AI suggestion is a long behavioural/STAR-style story ("At Paytm I treated the engineering lead as a co-owner of the roadmap… validation cost low and information gain high") that doesn't answer the field. Right: a 2–3 sentence intro (current role, relevant domain, location/availability) or leave blank. Also: panel counts said '3 to review' but the list showed only 1 suggestion.

- **Ashby — 'We want to get your name and pronouns right… What should we use?' (required)**: left in 'Not answered' although profile has preferred first name (Prabhjot) and pronouns (he/him). Right: "Prabhjot (he/him)". Likely recurs on any name+pronoun combined question.
- **Ashby — 'Do you know anyone at <Company>? If so, who?' (required text)**: Kestrel typed "NA". Right: "No" (the question is a yes/no lead-in, not an 'if yes' follow-up). Variant of known bug (e).
- **AI drafting timeout**: panel showed "Kestrel took too long to respond" and left required essay questions unanswered (under load of ~15 concurrent sessions). Needs retry/back-off or a clearer "Draft again" state.
- **Auto-fill on open didn't run when the panel was collapsed** (Lorikeet, Ashby): form stayed empty until the collapsed 'Kestrel' tab was clicked, despite "Fill forms … as soon as I open them" being checked.

- **SEVERE — cross-company answer reuse (Ashby, 'Additional information')**: on Lead Bank, Kestrel auto-filled 'Additional information' with the exact text I had typed on the AtoB form one application earlier, including "so AtoB's mission of modernizing payments … for trucking fleets". Saved answers that name a company must not be replayed on another company's form (or the company name must be re-targeted / flagged for review). Would have sent the wrong company name to an employer if not caught.
- **Ashby — 'Other' (link field in the LinkedIn/Twitter/GitHub/Portfolio/Other group)**: Kestrel offered an AI prose draft ("I have about 5 years of product management experience…") for what is a URL field. Right: leave blank (or a URL).
- **Ashby — 'Have you ever provided any contract work for <Company> or any of its subsidiaries…?' (required Yes/No)**: left unanswered while the sibling 'Have you ever been employed by <Company>…' was correctly answered No. Right: No.

- **No duplicate-application guard (Lever, Flex)**: Kestrel let me open and fully fill a Flex role the candidate had already applied to on May 20, 2026; Lever rejected it as 'already received'. Kestrel's tracker/role page should know about prior applications (or at least detect Lever's /already-received result and mark the role as applied).
- **GRVTY role in the 'good' list requires Secret clearance (TS/SCI)**: the role page itself shows "Requires citizenship or a security clearance" — clearance-required roles should be filtered or down-ranked since the profile has no clearance.

- **Ashby — 'Do you currently reside in the US?' (required Yes/No)**: Kestrel had a SAVED ANSWER ('Yes') but parked it under 'Suggestions to review' instead of filling it, so the required field stayed blank. Saved deterministic answers to required yes/no fields should be applied, not queued.
- **Ashby — ethnicity typeahead ('I identify my ethincity as:', 'Start typing…' combobox)**: left empty while gender/veteran radios were correctly declined. Right: type and pick 'I choose not to answer'.
- **Panel '3 to review' / '6 to review' counts don't match the number of cards listed** (AtoB: 3 vs 1 card; Lead: 6 vs 4) — counts appear to include items that aren't rendered.
- **Infra (not autofill)**: under ~15 concurrent sessions, navigations to http://localhost:3000 from a fresh tab or from an ATS page took 20–40 s to commit (tab kept showing the previous URL), and AI drafting timed out. Same-origin `location.href` navigations were fast.

## Profile fields to add at sign-up

- **Portfolio / personal website** — Ashby 'Portfolio', Lever 'Portfolio URL', Ashby 'Website, Portfolio, Github…'. Resume links https://prabh-pm.vercel.app/ (Lever's own parser filled it into a custom 'Flexbase' link field) but the profile has no slot, so Kestrel leaves Portfolio empty.
- **Preferred name + pronouns as one free-text answer** — Ashby (Lorikeet): "We want to get your name and pronouns right from the start. What should we use?" → "Prabhjot (he/him)". Profile has both pieces; needs a composed 'name & pronouns' answer.
- **Prior applications to this company (date)** — needed for 'Have you applied before?' questions and to avoid duplicates (Flex had a May 20, 2026 application Kestrel didn't know about).
- **Prior contract / agency work for this company (Yes/No + dates)** — Ashby (Lead): "Have you ever provided any contract work for <Company> or any of its subsidiaries or affiliates…?" plus "If Yes, dates of contract engagement or work through an agency".
- **Currently reside in the US (Yes/No)** — Ashby (Assured). Derivable from address, but should be an explicit answer.

