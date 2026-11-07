# Publishing the extension

## Build the package

```
KESTREL_APP_ORIGINS=https://app.your-domain KESTREL_GOOGLE_CLIENT_ID=… npm run package -w @kestrel/extension
```

This writes `apps/extension/kestrel-extension-<version>.zip`:
- a production build (no test hooks), connected only to your app's https origin;
- **without** the development `key`, which the store does not accept.

The store gives the extension a new ID. So:
- In Google Cloud, add the redirect URI `https://<new id>.chromiumapp.org/` to the OAuth client.
- `KESTREL_APP_ORIGINS` must match the deployed app exactly.

## The listing

- **Single purpose:** fills and tracks job applications on employers' own application pages, from the user's Kestrel profile.
- **Category:** Productivity.
- **Privacy policy:** `https://app.your-domain/privacy`.

### Permission justifications

| Permission | Why |
|---|---|
| `storage` | The connection to the user's Kestrel account, Autopilot's progress, and the password the user chose for employers' sites. All of it is kept in the browser. |
| `activeTab`, `scripting` | "Fill this page" on an application page outside the supported list. Runs only when the user clicks. |
| `alarms` | Autopilot's watchdog (a stalled tab must not block the queue), the user's daily scheduled run, and the half-hourly look for employers' replies (only if the user turns it on). |
| `identity` | Google's sign-in window, when the user connects Gmail to read verification codes and employers' replies. Read-only. The token stays in the browser. |
| Host access to applicant systems (Workday, Greenhouse, Lever, Ashby, iCIMS…) | Reading and filling the application form the user is applying through. Nowhere else. |
| Host access to the Kestrel app | Connecting the extension to the user's account. |
| `gmail.googleapis.com`, `oauth2.googleapis.com` | Reading the user's Gmail (read-only) and revoking access on disconnect. |

### Data disclosure (the store's privacy form)

- **Collected:** personally identifiable information, employment history, authentication information and email content. See the next two points for where each goes.
- **Email content:** read in the browser for codes and replies. It is not sent to Kestrel's servers; only the verdict about an application is.
- **The employer-site password:** stored in the browser only.
- **Not sold**, not used for advertising, not used for creditworthiness.

## Review risks to prepare for

- **Broad host permissions** are reviewed carefully. Every pattern is an applicant system's application pages (`apps/extension/src/engine/ats.ts`), and the description should say so.
- **Gmail** needs Google's own verification before more than 100 users can connect it (docs/google-verification.md). The extension works without it: forwarding covers codes and replies.
- **Autopilot submits forms.** The listing should say that submitting happens only in the mode the user turns on, and never past a CAPTCHA.
