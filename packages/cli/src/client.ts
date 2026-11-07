import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Talks to a Kestrel app's public API (/api/v1) with a personal token from the app's Connect page.
 * Where: KESTREL_URL and KESTREL_TOKEN, or ~/.config/kestrel/config.json (written by `kestrel login`).
 */
export interface Config { url: string; token: string }

export const configPath = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "kestrel", "config.json");

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config | null {
  if (env.KESTREL_TOKEN) return { url: (env.KESTREL_URL || "http://localhost:3000").replace(/\/$/, ""), token: env.KESTREL_TOKEN };
  try {
    const c = JSON.parse(readFileSync(configPath(), "utf8")) as Partial<Config>;
    return c.url && c.token ? { url: c.url.replace(/\/$/, ""), token: c.token } : null;
  } catch { return null; }
}

export function saveConfig(c: Config): string {
  const p = configPath();
  mkdirSync(join(p, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(p, JSON.stringify(c, null, 2), { mode: 0o600 });
  return p;
}

export class KestrelError extends Error { constructor(message: string, public status?: number) { super(message); } }

export interface Role { id: string; title: string; company: string; location: string; remote: boolean; url: string; applyUrl: string; postedAt: string | null; fit: number; band: string; ai: { score: number; reason: string } | null; reasons: string[]; flags: string[]; state: string | null; vote: number }

export class Kestrel {
  constructor(private c: Config, private f: typeof fetch = fetch) {}
  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.f(`${this.c.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${this.c.token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    } catch (e) {
      throw new KestrelError(`Kestrel at ${this.c.url} could not be reached (${e instanceof Error ? e.message : "network"}). Is the app running?`);
    }
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (res.status === 401) throw new KestrelError("The token was not accepted. Make a new one on the app's Connect page, then run `kestrel login`.", 401);
    if (!res.ok) throw new KestrelError(data.error || `Kestrel answered ${res.status}`, res.status);
    return data;
  }
  me() { return this.call<{ email: string; name: string; plan: string; autopilot: { mode: string } }>("GET", "me"); }
  roles(o: { q?: string; family?: string; remote?: boolean; band?: "strong" | "good"; fresh?: boolean; limit?: number } = {}) {
    const p = new URLSearchParams();
    if (o.q) p.set("q", o.q);
    if (o.family) p.set("family", o.family);
    if (o.remote) p.set("remote", "1");
    if (o.band) p.set("band", o.band);
    if (o.fresh) p.set("fresh", "1");
    p.set("limit", String(o.limit ?? 20));
    return this.call<{ total: number; roles: Role[] }>("GET", `roles?${p}`);
  }
  role(id: string) { return this.call<Role & { description: string; matched: string[]; missing: string[] }>("GET", `roles/${encodeURIComponent(id)}`); }
  rate(id: string, vote: "up" | "down" | "clear") { return this.call<{ ok: boolean }>("POST", `roles/${encodeURIComponent(id)}/rate`, { vote }); }
  queue(ids: string[]) { return this.call<{ queued: number }>("POST", "queue", { ids }); }
  autopilot() { return this.call<{ settings: Record<string, unknown>; runs: Array<{ id: string; title: string; company: string; state: string; stop: string; reason: string; updatedAt: string }> }>("GET", "autopilot"); }
  start() { return this.call<{ ok: boolean; note: string }>("POST", "autopilot/start"); }
  applications(status?: string) { return this.call<{ applications: Array<{ id: string; title: string; company: string; status: string; via: string; appliedAt: string | null; url: string }> }>("GET", `applications${status ? `?status=${encodeURIComponent(status)}` : ""}`); }
  setStatus(id: string, status: string) { return this.call<{ ok: boolean }>("PATCH", `applications/${encodeURIComponent(id)}`, { status }); }
  insights() { return this.call<{ outcomes: Record<string, unknown> & { applied: number; interviewRate: number | null }; reliability: { total: Record<string, unknown>; sites: Array<Record<string, unknown>> } }>("GET", "insights"); }
  refresh(discover = false) { return this.call<{ started: boolean }>("POST", "refresh", { discover }); }
}
