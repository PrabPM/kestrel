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
