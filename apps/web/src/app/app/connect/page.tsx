import path from "node:path";
import { revokePersonalToken } from "@/app/actions";
import { NewToken } from "@/components/new-token";
import { ago } from "@/components/ui";
import { listTokens, requireUser } from "@/lib/auth";

export const metadata = { title: "Connect" };

export default async function Connect() {
  const user = await requireUser();
  const tokens = (await listTokens(user.id)).filter((t) => t.label !== "Chrome extension");
  // Where this copy of Kestrel's command line is, for an assistant on this machine to start it.
  const cli = path.resolve(process.cwd(), "..", "..", "packages", "cli", "dist", "kestrel.js");
  const base = process.env.KESTREL_PUBLIC_URL || "http://localhost:3000";
  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="display text-4xl">Connect an assistant or the command line</h1>
        <p className="mt-2 text-mute">Kestrel works as tools for Claude, ChatGPT, Cursor or any assistant that speaks MCP, and as a command line. An assistant can find and rate roles, queue them for Autopilot, start it, and report on outcomes. It cannot submit an application: Autopilot does that in your browser, under your rules.</p>
      </div>

      <section className="card p-5 space-y-3">
        <h2 className="font-display text-2xl">1. Make a token</h2>
        <NewToken />
        {tokens.length ? (
          <ul className="space-y-1 text-sm" data-testid="tokens">
            {tokens.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3"><span>{t.label} · made {ago(t.createdAt)}{t.lastUsedAt ? ` · last used ${ago(t.lastUsedAt)}` : " · not used yet"}</span>
                <form action={revokePersonalToken}><input type="hidden" name="id" value={t.id} /><button className="btn btn-ghost btn-sm">Revoke</button></form></li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="card p-5 space-y-3">
        <h2 className="font-display text-2xl">2. Claude Desktop, Claude Code, Cursor (MCP)</h2>
        <p className="text-sm text-mute">Build the command line once (<code>npm run build -w @kestrel/cli</code>), then add this to the assistant's MCP settings (Claude Desktop: Settings → Developer → Edit config), with your token:</p>
        <pre className="overflow-x-auto rounded-lg bg-sand p-3 text-xs">{JSON.stringify({ mcpServers: { kestrel: { command: "node", args: [cli, "mcp"], env: { KESTREL_URL: base, KESTREL_TOKEN: "kst_…" } } } }, null, 2)}</pre>
        <p className="text-sm text-mute">Claude Code: <code>claude mcp add kestrel -e KESTREL_URL={base} -e KESTREL_TOKEN=kst_… -- node {cli} mcp</code></p>
      </section>

      <section className="card p-5 space-y-3">
        <h2 className="font-display text-2xl">3. Command line</h2>
        <pre className="overflow-x-auto rounded-lg bg-sand p-3 text-xs">{`node ${cli} login --url ${base} --token kst_…
node ${cli} roles payments --remote --strong
node ${cli} queue <role id> <role id>
node ${cli} autopilot start
node ${cli} insights`}</pre>
        <p className="text-sm text-mute">Everything is also an HTTP API at <code>{base}/api/v1</code> with the token as a bearer token (docs/api.md).</p>
      </section>
    </div>
  );
}
