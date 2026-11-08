# Kestrel's API, command line and MCP server

Make a token on the app's **Connect** page (`/app/connect`). Each token is listed there with its last use, and can be revoked. Send it as `Authorization: Bearer kst_…`.

## HTTP: `/api/v1`

| Method | Path | What |
|---|---|---|
| GET | `/me` | The account, its plan and Autopilot mode. |
| GET | `/roles?q=&family=&remote=1&band=strong\|good&fresh=1&limit=` | Open roles ranked by fit. Practice postings are left out. |
| GET | `/roles/:id` | One role: its description, fit, and the skills the posting asks for that the profile has and lacks. |
| POST | `/roles/:id/rate` `{vote: up\|down\|clear}` | Teach the ranking. |
| POST | `/queue` `{ids: [...]}` | Hand roles to Autopilot. The reputation rules apply when each is opened. |
| GET | `/autopilot` | Settings and the latest 100 runs. |
| POST | `/autopilot/start` | The browser starts Autopilot on its next check (within 5 minutes; Chrome must be open). |
| GET | `/applications?status=` | The tracker. |
| PATCH | `/applications/:id` `{status}` | Set a status: saved, applied, interviewing, offer or rejected. |
| GET | `/insights` | Interview and response rates, and success rate by job site. |
| POST | `/refresh` `{discover?: true}` | Read every board again; with `discover`, look for new employers first. |
| POST | `/codes` `{code?, link?, company?, host?, source?, receivedAt?}` | Hand Kestrel a verification code (4–12 letters, digits or hyphens) or link an applicant site sent: from an SMS or mail service's webhook, a script, or an orchestrator. The extension enters it on that site's code step (`host` ties it to the site, `company` to the application). |
| GET | `/codes?since=` | Codes and verification mail that came in since a moment (default: the last hour): id, time, sender, subject. |

**Verification codes.** The extension looks for an applicant site's code or link in the candidate's Gmail and in Kestrel's own code inbox: mail forwarded to their Kestrel address, and codes pushed to `POST /codes`. `KESTREL_CODES` sets how it behaves. `inbox` (default) waits for a code only where a mailbox is connected. `api` also waits with none, for a service or orchestrator to push it. `mock` is `api` plus a stand-in that answers a code step on a site served from this machine with `KESTREL_MOCK_CODE` (default 246810), so the step runs end to end with no mailbox. It never answers for an employer's real site. A code a site sends at Submit to check for automated applications (Greenhouse's security code) is found and offered, and the candidate presses "Enter the code".

Nothing in the API submits an application. Autopilot does that in the candidate's browser, under their rules.

## Command line (`packages/cli`)

```
npm run build -w @kestrel/cli
node packages/cli/dist/kestrel.js login --url http://localhost:3000 --token kst_…
node packages/cli/dist/kestrel.js roles payments --remote --strong
node packages/cli/dist/kestrel.js queue <id> <id>
node packages/cli/dist/kestrel.js autopilot start
node packages/cli/dist/kestrel.js insights --json
```

`KESTREL_URL` and `KESTREL_TOKEN` override the saved login, which lives in `~/.config/kestrel/config.json` with mode 600.

## MCP server

`kestrel mcp` runs it on stdio. Its tools:

| Tool | Notes |
|---|---|
| `search_roles`, `get_role` | Read only. |
| `rate_role` | |
| `queue_applications` | Its description tells the assistant to confirm with the candidate first. |
| `start_autopilot` | |
| `autopilot_status`, `list_applications`, `insights` | Read only. |
| `update_application` | |
| `refresh_roles` | |

Setup for Claude Desktop, Claude Code and Cursor is on the Connect page.

Tests:
- `packages/cli/test/cli.test.ts` drives the server through a real MCP client over an in-memory transport.
- A stdio smoke test, a real client spawning `kestrel mcp` against a running app, was run during development (see HANDOVER).
