# Running Kestrel for other people

One container (the `Dockerfile` at the repo root) runs the web app and its background scheduler: board refresh, employer discovery, AI rating, and the forwarded-mail sweep. Point it at a Postgres database. It runs anywhere that keeps a server process up: Fly.io (`fly.toml.example`), Render, Railway, or a VM.

Serverless hosts that stop the process between requests (Vercel functions) would need the scheduler moved to cron-triggered slices. That has not been built.

## What has been verified

- The production build (`KESTREL_STANDALONE=1 next build`) runs as `node apps/web/server.js` against **PostgreSQL 16**.
- The full browser journey passes against it: sign-up, profile, feed, extension, hybrid and submit Autopilot, the schedule, what the employer received, and the tracker.
- Every app test also passes on real Postgres, one fresh database per test file (`/tmp/pg-suite.sh` in the session notes; HANDOVER).
- The production bundle contains no seed data, local database or `.env` files (`next.config.ts`, `outputFileTracingExcludes`; `.dockerignore`).
- `docker build` itself was not run in the development sandbox. It performs the same build.

## Environment

| Variable | What |
|---|---|
| `DATABASE_URL` | Postgres. Migrations apply on start. |
| `KESTREL_PUBLIC_URL` | `https://your-domain`, used in emails and Stripe redirects. |
| `KESTREL_HOSTED=1` | Public mode: Autopilot and the agent wait until an account's email is confirmed. |
| `KESTREL_MAIL_FROM` and `RESEND_API_KEY` or `POSTMARK_SERVER_TOKEN` | The app's own email (confirm address, reset password). Without one, emails go to the server log. |
| `ANTHROPIC_API_KEY` | AI drafting, rating and the agent. Leave `KESTREL_ANTHROPIC_FOR` unset so it serves every account, within plan limits. |
| `KESTREL_AGENT_FOR=all` | The application agent for every account (default: the owner only). Any provider: see "Application agent" in `apps/web/.env.example`. |
| `KESTREL_OWNER_EMAIL` | The operator's account: sees every account's reliability (Insights → operator view). |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_WEEK`, `STRIPE_PRICE_MONTH`, `STRIPE_PRICE_QUARTER` | Billing. Webhook URL `https://your-domain/api/billing/webhook`, events: `checkout.session.completed` and `customer.subscription.created`, `.updated`, `.deleted`. The week price is one-time; month and quarter are recurring. |
| `KESTREL_INBOUND_DOMAIN`, `KESTREL_INBOUND_SECRET` | Forwarding addresses for employers' mail (docs/mail.md). |
| `KESTREL_OPERATOR`, `KESTREL_CONTACT_EMAIL` | Shown on `/privacy`. |
| `KESTREL_GOOGLE_CLIENT_ID` | For the extension build, if Gmail is offered (docs/google-verification.md). |

## What a public deployment does differently

- **Accounts.**
  - Email confirmation by link; password reset by link (one hour, one use; signs other browsers out).
  - Limits on sign-in attempts (10 per account and 30 per network address per 15 minutes), sign-ups (10 per network address per hour) and reset requests.
  - Session cookies are `Secure` in production.
- **Plans.** Free, every week:

  | Agent applications | Drafted answers | AI ratings | Tailored resumes |
  |---|---|---|---|
  | 5 | 15 | 300 | 3 |

  Pro has no weekly limits (`lib/plans.ts`). A week pass is 7 days of Pro, and a second one adds 7 more. Subscriptions run until cancelled; a cancelled one lasts to the end of its period, and an unpaid one drops to free.
- **State that survives restarts and several servers:**
  - Agent conversations and the tickets clients poll live in Postgres.
  - Background work takes a lease, so with more than one machine only one runs it.
- **The extension** is built for the store with the app's https origin (docs/chrome-web-store.md).

## Before inviting users

1. Confirm `/privacy` and `/terms` name the operator and a contact address you read.
2. Set up the email provider, and send yourself a confirmation and a reset.
3. Run a test payment for each price in Stripe's test mode, and check the plan changes on `/app/billing`.
4. Publish the extension (docs/chrome-web-store.md), and decide how employers' mail reaches Kestrel: forwarding, or Gmail for up to 100 test users until Google verifies it.
