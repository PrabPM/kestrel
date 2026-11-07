import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Kestrel, KestrelError, loadConfig, saveConfig, type Role } from "./client";
import { kestrelMcp } from "./mcp";

const HELP = `kestrel: Kestrel from the command line

  kestrel login --url <app url> --token <kst_…>   save where Kestrel is (token: the app's Connect page)
  kestrel whoami
  kestrel roles [words] [--remote] [--strong] [--week] [--limit N] [--json]
  kestrel role <id> [--json]
  kestrel rate <id> up|down|clear
  kestrel queue <id> [<id>…]                      hand roles to Autopilot
  kestrel autopilot [status|start]
  kestrel apps [--status S] [--json]
  kestrel apps set <id> <status>                   saved | applied | interviewing | offer | rejected
  kestrel insights [--json]
  kestrel refresh [--discover]
  kestrel mcp                                      run as an MCP server on stdio (for Claude, ChatGPT, Cursor…)

  KESTREL_URL and KESTREL_TOKEN override the saved login.`;

export async function main(argv: string[], out: (s: string) => void = (s) => process.stdout.write(`${s}\n`), f: typeof fetch = fetch): Promise<number> {
  const flags = new Map<string, string | true>();
  const args: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) { const next = argv[i + 1]; if (next && !next.startsWith("--") && ["--url", "--token", "--limit", "--status"].includes(a)) { flags.set(a.slice(2), next); i++; } else flags.set(a.slice(2), true); }
    else args.push(a);
  }
  const [cmd, ...rest] = args;
  const json = flags.has("json");
  if (!cmd || cmd === "help" || flags.has("help")) { out(HELP); return 0; }
  if (cmd === "login") {
    const url = String(flags.get("url") ?? "http://localhost:3000"), token = String(flags.get("token") ?? "");
    if (!/^kst_/.test(token)) { out("Give --token kst_… (make one on the app's Connect page)."); return 2; }
    const me = await new Kestrel({ url, token }, f).me();
    out(`Signed in as ${me.email}. Saved to ${saveConfig({ url, token })}`);
    return 0;
  }
  const c = loadConfig();
  if (!c) { out("Not signed in. Run: kestrel login --url <app url> --token <kst_…>"); return 2; }
  const k = new Kestrel(c, f);
  if (cmd === "mcp") { await kestrelMcp(k).connect(new StdioServerTransport()); return -1; }

  const line = (r: Role) => `${String(r.fit).padStart(3)}  ${r.band.padEnd(8)} ${r.title} · ${r.company}${r.location ? ` · ${r.location}` : ""}${r.state ? ` [${r.state}]` : ""}\n     ${r.id}${r.ai ? `\n     AI: ${r.ai.reason}` : ""}`;
  switch (cmd) {
    case "whoami": { const me = await k.me(); out(json ? JSON.stringify(me, null, 2) : `${me.email} (${me.plan}) · Autopilot: ${me.autopilot.mode}`); return 0; }
    case "roles": {
      const r = await k.roles({ q: rest.join(" ") || undefined, remote: flags.has("remote"), band: flags.has("strong") ? "strong" : undefined, fresh: flags.has("week"), limit: Number(flags.get("limit")) || 20 });
      out(json ? JSON.stringify(r, null, 2) : [`${r.total} open roles; best ${r.roles.length}:`, ...r.roles.map(line)].join("\n"));
      return 0;
    }
    case "role": { if (!rest[0]) { out("kestrel role <id>"); return 2; } const r = await k.role(rest[0]); out(json ? JSON.stringify(r, null, 2) : `${line(r)}\n\nWhy: ${r.reasons.join("; ")}\nHas: ${r.matched.join(", ") || "–"}\nMissing: ${r.missing.join(", ") || "–"}\nApply: ${r.applyUrl}\n\n${r.description.slice(0, 1500)}`); return 0; }
    case "rate": { const v = rest[1]; if (!rest[0] || !["up", "down", "clear"].includes(v)) { out("kestrel rate <id> up|down|clear"); return 2; } await k.rate(rest[0], v as "up" | "down" | "clear"); out("Rated."); return 0; }
    case "queue": { if (!rest.length) { out("kestrel queue <id> [<id>…]"); return 2; } const r = await k.queue(rest); out(`Queued ${r.queued} new. Start Autopilot from the app, the extension, or: kestrel autopilot start`); return 0; }
    case "autopilot": {
      if (rest[0] === "start") { out((await k.start()).note); return 0; }
      const a = await k.autopilot();
      out(json ? JSON.stringify(a, null, 2) : [`Mode: ${String(a.settings.mode)}`, ...a.runs.slice(0, 25).map((r) => `${r.state.padEnd(10)} ${r.title} · ${r.company}${r.reason ? `\n           ${r.reason.slice(0, 140)}` : ""}`)].join("\n"));
      return 0;
    }
    case "apps": {
      if (rest[0] === "set") { if (!rest[1] || !rest[2]) { out("kestrel apps set <id> <status>"); return 2; } await k.setStatus(rest[1], rest[2]); out("Updated."); return 0; }
      const r = await k.applications(typeof flags.get("status") === "string" ? String(flags.get("status")) : undefined);
      out(json ? JSON.stringify(r, null, 2) : r.applications.map((a) => `${a.status.padEnd(13)} ${a.title} · ${a.company}  ${a.id}`).join("\n") || "No applications yet.");
      return 0;
    }
    case "insights": {
      const r = await k.insights();
      const o = r.outcomes as { applied: number; interviews: number; interviewRate: number | null; responseRate: number | null; offers: number; rejections: number };
      const pct = (x: number | null) => (x == null ? "–" : `${Math.round(x * 100)}%`);
      out(json ? JSON.stringify(r, null, 2) : `Applied ${o.applied} · interview rate ${pct(o.interviewRate)} · heard back ${pct(o.responseRate)} · offers ${o.offers} · rejections ${o.rejections}\n${r.reliability.sites.map((s) => `  ${String(s.ats).padEnd(16)} ${s.runs} runs, ${pct(s.rate as number | null)} went through`).join("\n")}`);
      return 0;
    }
    case "refresh": { await k.refresh(flags.has("discover")); out(flags.has("discover") ? "Looking for more employers, then reading every board, in the background." : "Reading every board again, in the background."); return 0; }
    default: out(`Unknown command: ${cmd}\n\n${HELP}`); return 2;
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("kestrel.js") || process.argv[1]?.endsWith("kestrel.ts")) {
  main(process.argv.slice(2)).then((code) => { if (code >= 0) process.exit(code); }, (e) => { process.stderr.write(`${e instanceof KestrelError ? e.message : e instanceof Error ? e.stack : e}\n`); process.exit(1); });
}
