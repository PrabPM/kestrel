# Employers' mail: replies and codes

Two ways in, both optional:

| | Gmail (in the browser) | Forwarding |
|---|---|---|
| Works with | Gmail | Any mailbox with filters (Gmail, Outlook, iCloud, Fastmail…) |
| Google review | Restricted scope (see google-verification.md) | None |
| What the server sees | Verdicts only | The forwarded mail, kept 3 days |
| Set up | Kestrel toolbar → Connect Gmail; Insights → Read replies → Turn on | Insights → Give me an address, then a mailbox filter |

## Forwarding: server setup

1. Pick a domain for inbound mail, e.g. `in.kestrel.app`, and set up inbound routing with a provider (Postmark, Mailgun or SendGrid Inbound Parse). Send everything for that domain to `https://<your app>/api/inbound/email?key=<secret>`. Basic auth with the secret as the password also works.
2. Set in the app's environment:
   - `KESTREL_INBOUND_DOMAIN=in.kestrel.app`
   - `KESTREL_INBOUND_SECRET=<a long random string>`
3. Each account's address is `<token>@in.kestrel.app` (Insights page).

What happens to each message (`apps/web/src/lib/outcomes.ts`):
- It is stored for three days, so the extension can use a verification code or link in it when Gmail is not connected (`/api/ext/mail/recent`).
- It is classified (offer, rejection, interview, assessment, confirmation) and matched to an application, whose status moves on.
- Gmail's own "confirm forwarding" email is recognised, and its code is shown on the Insights page.

## What the statuses do

| Email says | Status becomes | Notes |
|---|---|---|
| Confirmation | applied (from saved) | Never undoes later news. Also marks an Autopilot run that could not confirm its Submit as submitted. |
| Assessment or interview | interviewing | Unless already an offer. |
| Offer | offer | |
| Rejection | rejected | |

- A status the candidate sets by hand after an email was sent stands.
- Ranking learns from the results: interviews and offers count strongly for similar roles, and rejections slightly against.
