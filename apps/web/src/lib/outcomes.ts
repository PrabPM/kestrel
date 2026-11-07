import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { classifyMail, matchApplication, type AppRef, type OutcomeKind } from "@kestrel/shared";
import { logApplication } from "./applications";
import { getDb, schema } from "./db";

/**
 * Employers' replies, turned into what happened to each application: a confirmation, an assessment, an
 * interview, an offer, a rejection. They arrive two ways:
 *   - gmail    the extension classifies the candidate's mail in their browser (shared/outcomes.ts) and sends the
 *              verdict only. No message content reaches this server, which matters for Google's review of
 *              Gmail access (docs/google-verification.md).
 *   - forward  mail the candidate forwards to their Kestrel address, classified here.
 */

export const KINDS: OutcomeKind[] = ["offer", "rejection", "interview", "assessment", "received"];
export interface OutcomeEvent { key: string; ref: string | null; kind: OutcomeKind; rule: string; receivedAt: number; sender?: string; subject?: string }

/** The applications an email could be about: recent ones, and Autopilot runs that may have gone through unconfirmed. */
export async function refsFor(userId: string): Promise<AppRef[]> {
  const db = await getDb();
  const since = new Date(Date.now() - 365 * 864e5);
  const [apps, runs] = await Promise.all([
    db.select().from(schema.applications).where(and(eq(schema.applications.userId, userId), gte(schema.applications.createdAt, since))),
    db.select().from(schema.autopilotRuns).where(and(eq(schema.autopilotRuns.userId, userId), inArray(schema.autopilotRuns.state, ["needs_you", "ready"]), gte(schema.autopilotRuns.updatedAt, since))),
  ]);
  const host = (u: string) => { try { return new URL(u).hostname; } catch { return undefined; } };
  const known = new Set(apps.map((a) => a.jobId).filter(Boolean));
  return [
    ...apps.map((a) => ({ id: a.id, company: a.company, title: a.title, host: host(a.url), appliedAt: (a.appliedAt ?? a.createdAt).getTime() })),
    ...runs.filter((r) => !known.has(r.jobId) && !r.jobId.startsWith("practice:")).map((r) => ({ id: `run:${r.id}`, company: r.company, title: r.title, host: host(r.url), appliedAt: r.createdAt.getTime() })),
  ];
}

type Status = "saved" | "applied" | "interviewing" | "offer" | "rejected";
/** What an application's status becomes on this news. A confirmation never undoes later news. */
export function statusAfter(kind: OutcomeKind, current: Status): Status {
  if (kind === "received") return current === "saved" ? "applied" : current;
  if (kind === "offer") return "offer";
  if (kind === "rejection") return "rejected";
  return current === "offer" ? "offer" : "interviewing";
}

export async function recordOutcomes(userId: string, source: "gmail" | "forward", events: OutcomeEvent[]): Promise<{ recorded: number; updated: number }> {
  const db = await getDb();
  let recorded = 0, updated = 0;
  // Oldest first: a mailbox lists newest first, and the latest news must be the one that stands.
  for (const e of events.filter((x) => KINDS.includes(x.kind) && x.key).sort((a, b) => a.receivedAt - b.receivedAt)) {
    let appId = e.ref && !e.ref.startsWith("run:") ? e.ref : null;
    // An employer writing about an application Autopilot could not confirm: it went through.
    if (e.ref?.startsWith("run:")) {
      const [run] = await db.select().from(schema.autopilotRuns).where(and(eq(schema.autopilotRuns.id, e.ref.slice(4)), eq(schema.autopilotRuns.userId, userId))).limit(1);
      if (run) {
        await db.update(schema.autopilotRuns).set({ state: "submitted", reason: "Confirmed by the employer's email", updatedAt: new Date() }).where(eq(schema.autopilotRuns.id, run.id));
        await logApplication({ userId, jobId: run.jobId, url: run.url, title: run.title, company: run.company, status: "applied", via: "autopilot" });
        const [app] = await db.select({ id: schema.applications.id }).from(schema.applications).where(and(eq(schema.applications.userId, userId), eq(schema.applications.jobId, run.jobId))).limit(1);
        appId = app?.id ?? null;
      }
    }
    const [row] = await db.insert(schema.outcomeEvents).values({
      userId, applicationId: appId, kind: e.kind, rule: e.rule.slice(0, 60), source, key: e.key.slice(0, 80),
      sender: (e.sender ?? "").slice(0, 200), subject: source === "forward" ? (e.subject ?? "").slice(0, 300) : "", receivedAt: new Date(e.receivedAt),
    }).onConflictDoNothing().returning({ id: schema.outcomeEvents.id });
    if (!row) continue;
    recorded++;
    if (!appId) continue;
    const [app] = await db.select().from(schema.applications).where(and(eq(schema.applications.id, appId), eq(schema.applications.userId, userId))).limit(1);
    if (!app) continue;
    // A status the candidate set by hand after this email was sent is theirs, and stands.
    const fromRun = e.ref?.startsWith("run:");
    if (!fromRun && app.updatedAt.getTime() > e.receivedAt && app.status !== "saved" && app.status !== "applied") continue;
    const next = statusAfter(e.kind, app.status);
    if (next !== app.status) {
      // Stamped with the email's date, so a later email still counts and a hand edit after it still wins.
      await db.update(schema.applications).set({ status: next, appliedAt: app.appliedAt ?? new Date(e.receivedAt), updatedAt: new Date(Math.max(e.receivedAt, app.appliedAt?.getTime() ?? 0)) }).where(eq(schema.applications.id, app.id));
      updated++;
    }
  }
  return { recorded, updated };
}

// ---- forwarding ---------------------------------------------------------------------------------------

export const inboundDomain = () => (process.env.KESTREL_INBOUND_DOMAIN || "").trim().toLowerCase();

export async function inboxFor(userId: string, create = false): Promise<{ token: string; address: string | null } | null> {
  const db = await getDb();
  let [row] = await db.select().from(schema.mailInboxes).where(eq(schema.mailInboxes.userId, userId)).limit(1);
  if (!row && create) [row] = await db.insert(schema.mailInboxes).values({ userId, token: `k${randomBytes(9).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "")}` }).onConflictDoNothing().returning();
  if (!row) [row] = await db.select().from(schema.mailInboxes).where(eq(schema.mailInboxes.userId, userId)).limit(1);
  if (!row) return null;
  return { token: row.token, address: inboundDomain() ? `${row.token}@${inboundDomain()}` : null };
}

export interface Inbound { to: string[]; from: string; subject: string; text: string; html: string; messageId: string; date?: number }

/** Webhook bodies from Postmark, Mailgun / SendGrid (form fields), or plain JSON. */
export function parseInbound(body: Record<string, unknown>): Inbound {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  const list = (v: unknown) => s(v).split(/[,;]/).map((x) => (/<([^>]+)>/.exec(x)?.[1] ?? x).trim().toLowerCase()).filter(Boolean);
  const to = [
    ...list(body.OriginalRecipient), ...list(body.To), ...(Array.isArray(body.ToFull) ? (body.ToFull as Array<{ Email?: string }>).map((t) => (t.Email ?? "").toLowerCase()) : []),
    ...list(body.recipient), ...list(body.to), ...list(body.envelope ? (() => { try { return (JSON.parse(s(body.envelope)) as { to?: string[] }).to?.join(","); } catch { return ""; } })() : ""),
  ];
  return {
    to: [...new Set(to)],
    from: s(body.From) || s(body.from) || s(body.sender),
    subject: s(body.Subject) || s(body.subject),
    text: s(body.TextBody) || s(body["body-plain"]) || s(body.text) || s(body["stripped-text"]),
    html: s(body.HtmlBody) || s(body["body-html"]) || s(body.html),
    messageId: s(body.MessageID) || s(body["Message-Id"]) || s(body["message-id"]) || "",
    date: Date.parse(s(body.Date) || s(body.date)) || undefined,
  };
}

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 24);

/** One forwarded email: kept briefly (codes, links), and read for what it says about an application. */
export async function receive(m: Inbound): Promise<{ user: string | null; kind: OutcomeKind | null; matched: string | null }> {
  const domain = inboundDomain();
  const tokens = m.to.filter((a) => !domain || a.endsWith(`@${domain}`)).map((a) => a.split("@")[0].split("+")[0]);
  if (!tokens.length) return { user: null, kind: null, matched: null };
  const db = await getDb();
  const [box] = await db.select().from(schema.mailInboxes).where(inArray(schema.mailInboxes.token, tokens)).limit(1);
  if (!box) return { user: null, kind: null, matched: null };
  const receivedAt = m.date ?? Date.now();
  await db.insert(schema.inboundMail).values({ userId: box.userId, sender: m.from.slice(0, 300), subject: m.subject.slice(0, 500), text: m.text.slice(0, 40_000), html: m.html.slice(0, 120_000), receivedAt: new Date(receivedAt) });
  const c = classifyMail(m);
  if (!c) return { user: box.userId, kind: null, matched: null };
  const match = matchApplication({ ...m, receivedAt }, await refsFor(box.userId));
  await recordOutcomes(box.userId, "forward", [{ key: hash(m.messageId || `${m.from}|${m.subject}|${receivedAt}`), ref: match?.id ?? null, kind: c.kind, rule: c.rule, receivedAt, sender: m.from, subject: m.subject }]);
  return { user: box.userId, kind: c.kind, matched: match?.id ?? null };
}

/** Forwarded mail since a moment, for the extension to find a verification code or link in (no Gmail access needed). */
export async function inboundSince(userId: string, since: number) {
  const db = await getDb();
  const rows = await db.select().from(schema.inboundMail).where(and(eq(schema.inboundMail.userId, userId), gte(schema.inboundMail.receivedAt, new Date(since - 120_000)))).orderBy(desc(schema.inboundMail.receivedAt)).limit(20);
  return rows.map((r) => ({ id: r.id, receivedAt: r.receivedAt.getTime(), from: r.sender, subject: r.subject, text: r.text, html: r.html }));
}

/** Gmail's "confirm forwarding" message, when it is waiting: the candidate pastes its code into Gmail's settings. */
export async function forwardingConfirmation(userId: string): Promise<{ code: string | null; link: string | null; at: Date } | null> {
  const db = await getDb();
  const rows = await db.select().from(schema.inboundMail).where(eq(schema.inboundMail.userId, userId)).orderBy(desc(schema.inboundMail.receivedAt)).limit(40);
  const r = rows.find((x) => /forwarding-noreply@google\.com/i.test(x.sender) || /gmail forwarding confirmation/i.test(x.subject));
  if (!r) return null;
  const body = `${r.subject}\n${r.text}`;
  const code = /confirmation code:\s*(\d{6,12})/i.exec(body)?.[1] ?? /\(#(\d{6,12})\)/.exec(body)?.[1] ?? null;
  const link = /https:\/\/mail(?:-settings)?\.google\.com\/mail\/[^\s"<>]+/.exec(`${r.text} ${r.html}`)?.[0] ?? null;
  return { code, link, at: r.receivedAt };
}

export async function sweepInbound(): Promise<void> {
  const db = await getDb();
  await db.delete(schema.inboundMail).where(lt(schema.inboundMail.receivedAt, new Date(Date.now() - 3 * 864e5)));
}

// ---- the numbers --------------------------------------------------------------------------------------

export interface OutcomeStats {
  applied: number; responded: number; interviews: number; rejections: number; offers: number;
  interviewRate: number | null; responseRate: number | null; medianDaysToReply: number | null;
  byVia: Array<{ via: string; applied: number; interviews: number; rate: number | null }>;
  recent: Array<{ kind: string; company: string; title: string; at: Date; source: string; subject: string }>;
}

export async function outcomeStats(userId: string): Promise<OutcomeStats> {
  const db = await getDb();
  const [apps, events] = await Promise.all([
    db.select().from(schema.applications).where(and(eq(schema.applications.userId, userId), inArray(schema.applications.status, ["applied", "interviewing", "offer", "rejected"]))),
    db.select().from(schema.outcomeEvents).where(eq(schema.outcomeEvents.userId, userId)).orderBy(desc(schema.outcomeEvents.receivedAt)),
  ]);
  const byApp = new Map<string, typeof events>();
  for (const e of events) if (e.applicationId) byApp.set(e.applicationId, [...(byApp.get(e.applicationId) ?? []), e]);
  const interviewed = (a: (typeof apps)[number]) => a.status === "interviewing" || a.status === "offer" || (byApp.get(a.id) ?? []).some((e) => e.kind === "interview" || e.kind === "assessment" || e.kind === "offer");
  const replied = (a: (typeof apps)[number]) => interviewed(a) || a.status === "rejected" || (byApp.get(a.id) ?? []).some((e) => e.kind !== "received");
  const days = apps.flatMap((a) => {
    const first = (byApp.get(a.id) ?? []).filter((e) => e.kind !== "received").map((e) => e.receivedAt.getTime()).sort((x, y) => x - y)[0];
    const sent = (a.appliedAt ?? a.createdAt).getTime();
    return first && first >= sent ? [(first - sent) / 864e5] : [];
  }).sort((x, y) => x - y);
  const n = apps.length;
  const interviews = apps.filter(interviewed).length;
  const vias = [...new Set(apps.map((a) => a.via))];
  const titles = new Map(apps.map((a) => [a.id, a]));
  return {
    applied: n, responded: apps.filter(replied).length, interviews,
    rejections: apps.filter((a) => a.status === "rejected").length, offers: apps.filter((a) => a.status === "offer").length,
    interviewRate: n ? interviews / n : null, responseRate: n ? apps.filter(replied).length / n : null,
    medianDaysToReply: days.length ? Math.round(days[Math.floor(days.length / 2)] * 10) / 10 : null,
    byVia: vias.map((via) => { const as = apps.filter((a) => a.via === via); const i = as.filter(interviewed).length; return { via, applied: as.length, interviews: i, rate: as.length ? i / as.length : null }; }),
    recent: events.filter((e) => e.kind !== "received").slice(0, 15).map((e) => ({ kind: e.kind, company: titles.get(e.applicationId ?? "")?.company ?? e.sender, title: titles.get(e.applicationId ?? "")?.title ?? "", at: e.receivedAt, source: e.source, subject: e.subject })),
  };
}
