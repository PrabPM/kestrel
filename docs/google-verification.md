# Gmail access and Google's verification

Kestrel reads Gmail for two things: verification codes and links during sign-up on employers' sites, and employers' replies (outcome tracking). The scope is `gmail.readonly`, one of Google's **restricted** scopes.

## What Google requires (checked October 2026)

- An app in **Testing** status serves at most 100 test users, listed on the OAuth consent screen. The cap holds for the project's lifetime and cannot be reset.
- A **published but unverified** app shows the "unverified app" warning and is also capped at 100 users.
- Public use needs **restricted-scope verification**: brand verification, a privacy policy, a scope justification and a demo video.
- An app that can reach restricted data **from or through a third-party server** must also pass an annual security assessment (CASA) by a Google-approved lab, renewed every 12 months. Budget weeks of elapsed time and a fee per assessment.

Sources: Google's [restricted scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) and [production readiness](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview) pages.

## How Kestrel is built to keep that small

1. **The Gmail token never leaves the browser.** The extension gets it with `chrome.identity.launchWebAuthFlow` and calls the Gmail API directly (`apps/extension/src/gmail.ts`). Kestrel's server never holds a Google token.
2. **No email content reaches the server.**
   - Codes and links are found in the extension (`engine/mail.ts`) and typed into the page they belong to.
   - Employers' replies are classified in the extension (`packages/shared/src/outcomes.ts`). The server receives only a verdict: the kind (interview, rejection…), the rule that decided it, the matched application's id, the sender's domain and a hash of the message id (`apps/extension/src/outcomes.ts`, `POST /api/ext/outcomes`).
   - The route drops anything more an extension might send.
3. **There is a path with no Google scope at all:** forwarding (`docs/mail.md`). The user forwards employers' mail to their Kestrel address. That covers replies and codes, works with any mailbox, and needs no Gmail access.

Points 1 and 2 are the case to make to Google that Kestrel does not access restricted data "from or through a third-party server". Google's reviewers decide that, not us. If they decide otherwise, the security assessment applies, and forwarding remains the launch path while it runs.

## The plan

| When | What |
|---|---|
| Now (owner and pilot users) | Testing status, up to 100 named test users. |
| Public launch | Offer forwarding as the default. Gmail stays optional, for test users only, until verified. |
| In parallel | Submit for verification. Needs a verified domain, a homepage and `/privacy`, and a privacy policy with Google's Limited Use disclosure. Write a scope justification from the points above, and record a demo video of connecting Gmail, a code being filled, and a reply being classified. |
| If Google requires CASA | Pick an approved lab, run their scan against the hosted app, fix the findings, and renew yearly. |

The privacy policy must state that Gmail data is used only to find verification messages and classify employers' replies. It must also say that it is not transferred or sold, not used for ads, not read by humans, and that it stays in the browser.
