import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Kestrel } from "../src/client";
import { kestrelMcp } from "../src/mcp";
import { main } from "../src/kestrel";

const ROLE = { id: "greenhouse:stripe:1", title: "Senior PM, Payments", company: "Stripe", location: "Remote, US", remote: true, url: "https://x", applyUrl: "https://x/apply", postedAt: null, fit: 88, band: "strong", ai: { score: 90, reason: "Payments work at Paytm" }, reasons: ["You have held this kind of role before"], flags: [], state: null, vote: 0 };

/** A stand-in Kestrel app: records each call, answers like /api/v1 does. */
function fakeApp(token = "kst_good") {
  const calls: Array<{ method: string; path: string; body?: unknown; auth: string | null }> = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const auth = new Headers(init.headers).get("authorization");
    calls.push({ method: init.method ?? "GET", path: `${u.pathname}${u.search}`, body: init.body ? JSON.parse(String(init.body)) : undefined, auth });
    if (auth !== `Bearer ${token}`) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const p = u.pathname.replace("/api/v1/", "");
    if (p === "me") return Response.json({ email: "maya@example.com", name: "Maya", plan: "free", autopilot: { mode: "hybrid" } });
    if (p === "roles") return Response.json({ total: 1234, roles: [ROLE] });
    if (p === "queue") return Response.json({ queued: (JSON.parse(String(init.body)).ids as string[]).length });
    if (p === "autopilot/start") return Response.json({ ok: true, note: "Autopilot starts in your browser within five minutes" });
    if (p === "insights") return Response.json({ outcomes: { applied: 20, interviews: 3, interviewRate: 0.15, responseRate: 0.5, offers: 0, rejections: 7 }, reliability: { total: {}, sites: [{ ats: "workday", runs: 10, rate: 0.7 }] } });
    return Response.json({ error: "No such endpoint" }, { status: 404 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("the MCP server", () => {
  async function connect(token = "kst_good") {
    const app = fakeApp();
    const server = kestrelMcp(new Kestrel({ url: "http://kestrel.test", token }, app.f));
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1" });
    await Promise.all([server.connect(a), client.connect(b)]);
    return { client, app };
  }

  it("offers Kestrel's tools to an assistant, read-only ones marked so", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["autopilot_status", "get_role", "insights", "list_applications", "queue_applications", "rate_role", "refresh_roles", "search_roles", "start_autopilot", "update_application"]);
    expect(tools.find((t) => t.name === "search_roles")!.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === "queue_applications")!.description).toMatch(/Confirm with the candidate/);
  });

  it("searches roles and queues them through the API with the token", async () => {
    const { client, app } = await connect();
    const r = await client.callTool({ name: "search_roles", arguments: { query: "payments", remote: true, strong_only: true } });
    const out = JSON.parse((r.content as Array<{ text: string }>)[0].text);
    expect(out.roles[0]).toMatchObject({ id: ROLE.id, fit: 88, ai: "Payments work at Paytm" });
    expect(app.calls[0].path).toBe("/api/v1/roles?q=payments&remote=1&band=strong&limit=10");
    await client.callTool({ name: "queue_applications", arguments: { ids: [ROLE.id] } });
    expect(app.calls[1]).toMatchObject({ method: "POST", path: "/api/v1/queue", body: { ids: [ROLE.id] }, auth: "Bearer kst_good" });
  });

  it("reports a bad token as a tool error the assistant can relay", async () => {
    const { client } = await connect("kst_bad");
    const r = await client.callTool({ name: "insights", arguments: {} });
    expect(r.isError).toBe(true);
    expect((r.content as Array<{ text: string }>)[0].text).toMatch(/token was not accepted/);
  });
});

describe("the command line", () => {
  const run = async (...argv: string[]) => {
    process.env.KESTREL_TOKEN = "kst_good"; process.env.KESTREL_URL = "http://kestrel.test";
    const app = fakeApp();
    const lines: string[] = [];
    const code = await main(argv, (s) => lines.push(s), app.f);
    return { code, out: lines.join("\n"), app };
  };
  it("lists roles", async () => {
    const r = await run("roles", "payments", "--remote", "--limit", "5");
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/1234 open roles/);
    expect(r.out).toMatch(/88 {2}strong {3}Senior PM, Payments · Stripe/);
    expect(r.app.calls[0].path).toBe("/api/v1/roles?q=payments&remote=1&limit=5");
  });
  it("queues, starts Autopilot, shows insights", async () => {
    expect((await run("queue", "a", "b")).out).toMatch(/Queued 2 new/);
    expect((await run("autopilot", "start")).out).toMatch(/within five minutes/);
    expect((await run("insights")).out).toMatch(/interview rate 15%.*\n {2}workday {10}10 runs, 70% went through/);
  });
  it("explains usage", async () => {
    expect((await run("rate", "x", "maybe")).code).toBe(2);
    expect((await run("help")).out).toMatch(/kestrel mcp/);
  });
});
