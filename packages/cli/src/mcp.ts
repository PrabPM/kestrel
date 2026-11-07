import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Kestrel, KestrelError } from "./client";

/**
 * Kestrel as tools for an AI assistant (Claude Desktop, Claude Code, ChatGPT, Cursor…): find and rate roles,
 * queue them for Autopilot, follow applications and outcomes. Nothing here submits an application: Autopilot
 * does that in the candidate's own browser, under their rules.
 */
export function kestrelMcp(k: Kestrel): McpServer {
  const server = new McpServer({ name: "kestrel", version: "0.1.0" }, { instructions: "Kestrel finds job postings on employers' own boards, ranks them by fit to the candidate's profile, and applies through Autopilot in the candidate's browser. Use search_roles to find roles, queue_applications to hand them to Autopilot, and insights for how applications are going. Applications are never submitted by these tools directly." });
  const text = (x: unknown) => ({ content: [{ type: "text" as const, text: typeof x === "string" ? x : JSON.stringify(x, null, 2) }] });
  const safe = <A,>(fn: (a: A) => Promise<unknown>) => async (a: A) => {
    try { return text(await fn(a)); } catch (e) { return { ...text(e instanceof KestrelError ? e.message : `Failed: ${e instanceof Error ? e.message : String(e)}`), isError: true }; }
  };

  server.registerTool("search_roles", {
    title: "Search roles",
    description: "Open roles from employers' own job boards, ranked by fit to the candidate (0-100, with an AI rating when there is one). Practice postings are left out.",
    inputSchema: { query: z.string().optional().describe("Words in the title, company or location"), family: z.string().optional().describe("Role family id, e.g. product, engineering"), remote: z.boolean().optional(), strong_only: z.boolean().optional().describe("Only strong fits"), posted_this_week: z.boolean().optional(), limit: z.number().int().min(1).max(50).optional() },
    annotations: { readOnlyHint: true },
  }, safe(async (a: { query?: string; family?: string; remote?: boolean; strong_only?: boolean; posted_this_week?: boolean; limit?: number }) => {
    const r = await k.roles({ q: a.query, family: a.family, remote: a.remote, band: a.strong_only ? "strong" : undefined, fresh: a.posted_this_week, limit: a.limit ?? 10 });
    return { total: r.total, roles: r.roles.map((x) => ({ id: x.id, title: x.title, company: x.company, location: x.location, remote: x.remote, fit: x.fit, band: x.band, ai: x.ai?.reason, why: x.reasons.slice(0, 2), flags: x.flags, state: x.state, url: x.url })) };
  }));

  server.registerTool("get_role", {
    title: "Role details", description: "One role: the description, the fit score and why, what the posting asks for that the profile has and lacks.",
    inputSchema: { id: z.string() }, annotations: { readOnlyHint: true },
  }, safe((a: { id: string }) => k.role(a.id)));

  server.registerTool("rate_role", {
    title: "Rate a role", description: "Teach the ranking: 'up' for more like this, 'down' for not for me (it leaves the feed), 'clear' to undo.",
    inputSchema: { id: z.string(), vote: z.enum(["up", "down", "clear"]) }, annotations: { idempotentHint: true },
  }, safe((a: { id: string; vote: "up" | "down" | "clear" }) => k.rate(a.id, a.vote)));

  server.registerTool("queue_applications", {
    title: "Queue for Autopilot", description: "Hand roles to Autopilot. It applies in the candidate's browser under their rules (review, hybrid or submit mode; per-employer limits; minimum fit), and skips with a reason any that break them. Confirm with the candidate before queuing.",
    inputSchema: { ids: z.array(z.string()).min(1).max(50) },
  }, safe((a: { ids: string[] }) => k.queue(a.ids)));

  server.registerTool("start_autopilot", {
    title: "Start Autopilot", description: "Ask the candidate's browser to start working through the queue. It starts within five minutes if Chrome is open with the Kestrel extension connected.",
    inputSchema: {},
  }, safe(() => k.start()));

  server.registerTool("autopilot_status", {
    title: "Autopilot status", description: "Autopilot's rules and its latest runs: what went through, what waits for the candidate, and why.",
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, safe(() => k.autopilot()));

  server.registerTool("list_applications", {
    title: "Applications", description: "The candidate's applications and where each stands (applied, interviewing, offer, rejected, saved).",
    inputSchema: { status: z.enum(["saved", "applied", "interviewing", "offer", "rejected"]).optional() }, annotations: { readOnlyHint: true },
  }, safe((a: { status?: string }) => k.applications(a.status)));

  server.registerTool("update_application", {
    title: "Update an application", description: "Set an application's status, e.g. after the candidate says they have an interview.",
    inputSchema: { id: z.string(), status: z.enum(["saved", "applied", "interviewing", "offer", "rejected"]) }, annotations: { idempotentHint: true },
  }, safe((a: { id: string; status: string }) => k.setStatus(a.id, a.status)));

  server.registerTool("insights", {
    title: "Insights", description: "Interview rate, response rate and days to a reply from employers' emails; Autopilot's success rate by job site.",
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, safe(() => k.insights()));

  server.registerTool("refresh_roles", {
    title: "Refresh roles", description: "Read every employer board again now (it runs in the background). With find_more_employers, look for new employers first.",
    inputSchema: { find_more_employers: z.boolean().optional() },
  }, safe((a: { find_more_employers?: boolean }) => k.refresh(!!a.find_more_employers)));

  return server;
}
