# UAT agent-8 (batch 8)

## Runs

| # | Kestrel id | Company | Role | ATS | Result | Kestrel counts (filled/need you/review/failed) | What I fixed by hand |
|---|---|---|---|---|---|---|---|
| 1 | greenhouse:upstart:8157802 | Upstart | Senior Product Manager, Payments | Greenhouse | submitted | 13/0/5/0 | Required "What is your current location?" select (United States/Canada) left empty → United States; required "Location Preference" checkboxes left empty → Remote; familiarity select → picked option matching AI draft; "employed by Upstart before" → No (AI draft only); Website → GitHub |
| 2 | greenhouse:machinifyinc:4120888009 | Machinify | Sr. Product Manager, Pharmacy Payment Integrity | Greenhouse | submitted | 15/0/3/0 (first auto-fill timed out: "Kestrel took too long to respond" → Try again) | Resume not attached (panel: "No resume on file — upload one in Kestrel" while header shows the resume PDF) → uploaded by hand; "I currently reside in the United States"* select left empty → Yes; "If yes… name of the person who referred you" got "NA" → cleared; Additional links → GitHub (AI draft was prose) |
| 3 | greenhouse:opensesame:8130792 | OpenSesame | Product Manager, Strategy & Growth | Greenhouse | submitted | 10/0/5/0 | Inserted 4 AI drafts (3 option selects "A. …" + quant/qual story — checked against story bank S12, grounded); Website → GitHub. Panel kept listing Website as "Not answered" after I filled it |
| 4 | greenhouse:modemobile:8831809002 | Mode Mobile | Sr. Product Manager – Upcoming Apps Portfolio (Remote) | Greenhouse | submitted | 11/0/1/0 | Education block: School=Georgia Tech + Discipline=Computer Science but Degree="Master of Business Administration (M.B.A.)" (MBA is from FMS Delhi) → changed Degree to "Master's Degree"; Website → GitHub |
| 5 | ashby:benchling:0796012f-3e8c-40b7-a869-b98ab5290380 | Benchling | Product Manager, Schemas | Ashby | submitted | 16/0/1/0 | Inserted AI draft for "What AI tools are you currently using" (grounded, kept); everything else (work auth, sponsorship No, in-office Yes, EEO declines, pronouns) correct out of the box |
| 6 | ashby:openai:83f6d415-9462-4afc-a539-ca8d996e011a | OpenAI | Product Manager, Enterprise Identity | Ashby | NOT submitted – shared submitted count reached 104 (≥100) while I was correcting the form; stopped per stop rule (not written to kestrel-uat-done so it stays available) | 16/0/0/0 | Start date 11/30/2026 → 12/01/2026 (known bug b); "Additional Information" was auto-filled (counted as Filled, not a draft) with a canned answer from another job saying "open to relocating to Tempe for this hybrid role" → rewrote for San Francisco |

## Kestrel bugs

- **Ashby – free-text "Additional Information" filled with a stale answer from a different job (OpenAI, Enterprise Identity, San Francisco).** Kestrel put it under *Filled* (not *Suggestions to review*) with text ending "…I'm open to relocating to Tempe for this hybrid role." Tempe belongs to some other posting. Looks like a saved answer keyed on the question label is reused verbatim across jobs, carrying job-specific details. Saved answers to open-ended questions should either be job-agnostic or be re-drafted per job and always go through review. High severity: easy to submit wrong info.
- **Greenhouse – Education block mixes two degrees (Mode Mobile).** School = Georgia Institute of Technology, Discipline = Computer Science, but Degree = "Master of Business Administration (M.B.A.)" (the MBA is from FMS Delhi). School/degree/discipline have to come from the same education entry (Georgia Tech → Master's Degree / Computer Science).
- **Greenhouse – after a timeout and "Try again", the resume is not attached (Machinify).** The first auto-fill showed "Kestrel took too long to respond" (15 tabs filling at once). After Try again, the panel header showed "As Prabhjot Singh Ahluwalia · Prabhjot_Ahluwalia_PM_Resume_US_Citizen.pdf", yet the required Resume/CV field said "No resume on file — upload one in Kestrel" and stayed empty. I had to upload it by hand. While loading, the header also briefly showed "As · no resume uploaded". The retry path seems to lose the resume blob.
- **Greenhouse – deterministic location/residency questions left empty:**
  - Upstart: required select "What is your current location? … unable to hire candidates based in Quebec" (United States / Canada) → *Not answered*, "Not in your profile yet". Profile country = United States.
  - Upstart: required "Location Preference" checkbox group (Burlingame / Columbus / Austin / New York City / Remote) on a remote posting → *Not answered*. Profile is open to remote, so Remote is the obvious pick.
  - Machinify: required "I currently reside in the United States." (Yes/No select) → *Not answered*.
  
  All three are answerable from profile country and work-mode preferences.
- **Greenhouse – "Have you been employed by <Company> before?" offered only as an AI draft ("No").** It wasn't a deterministic fill, even though the profile says he was never employed there (Upstart).
- **Panel status goes stale after manual edits.** After I typed the Website, the panel still listed "Website — Not in your profile yet" under *Not answered* (OpenSesame, Machinify). The list should re-read field values.
- **"Additional links" AI draft is prose in a URL field (Machinify):** "I don't have public links for my Paytm work because it is internal to the company." Same class as known bug (c), but this time on a field labelled "Additional links".
- Infra note (not autofill): with ~15 agents running, the localhost:3000 dev server was slow. Navigations took 10–30 s to commit, and the first fill attempt can time out.

## Profile fields to add at sign-up

- **Office / location preference list** (Greenhouse, Upstart: "Location Preference*" multi-checkbox Burlingame CA / Columbus OH / Austin TX / New York City NY / Remote). Add preferred offices or metros plus a "remote preferred" flag, so Kestrel can tick Remote or a matching office.
- **Country of residence as a Yes/No mapping** (Greenhouse, Machinify: "I currently reside in the United States."; Upstart: "What is your current location?" United States/Canada). The data already exists (country); Kestrel needs to map it to these yes/no and country-select questions.
- **Prior familiarity with the company** (Greenhouse, Upstart: "Before applying, how familiar were you with Upstart?" → "I was already familiar" / "I had heard of Upstart, but didn't know much" / "I learned about Upstart through this job posting or from a recruiter"). A default such as "learned through the posting" would cover it.
- **Structured education entries** (school + degree level + discipline per entry) so Greenhouse's Education block doesn't pair Georgia Tech with the MBA.
- **Personal website / portfolio URL** (Greenhouse "Website", "Additional links"). The profile only has LinkedIn and GitHub, so Kestrel leaves these empty or writes prose.
