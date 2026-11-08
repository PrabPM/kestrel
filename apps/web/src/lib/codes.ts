import { and, desc, eq, gte } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

/**
 * Kestrel's code inbox (8 Nov 2026): the verification codes and links applicant sites send the candidate, from every
 * source Kestrel has besides their Gmail (which the extension reads in the browser):
 * - mail forwarded to the candidate's Kestrel address (lib/outcomes.ts);
 * - codes pushed through the API (POST /api/v1/codes): an SMS or mail service's webhook, a script, or an orchestrator
 *   working alongside Autopilot;
 * - with KESTREL_CODES=mock, a stand-in for such a service, the way KESTREL_AGENT=mock stands in for a model: it answers a
 *   code step on a site served from this machine (the practice employer, a test site) with a fixed code, so the step runs
 *   end to end with no mailbox. Never for an employer's real site: a made-up code there would only be turned down.
 * The extension reads this inbox beside Gmail and enters what it finds itself (background.ts).
 *
 * Modes: "inbox" (default) reads all of it, and waits for a code only where a mailbox is connected; "api" also waits with
 * none, for a service or orchestrator to push the code; "mock" is "api" plus the stand-in.
 */
export type CodeMode = "inbox" | "api" | "mock";
export function codeMode(): CodeMode {
  const m = (process.env.KESTREL_CODES || "").trim().toLowerCase();
  return m === "api" || m === "mock" ? m : "inbox";
}
export const mockCode = () => (process.env.KESTREL_MOCK_CODE || "246810").trim();
/** The sender every message made here carries: no real mailbox. */
export const CODE_ADDRESS = "codes@kestrel.local";

export interface CodeMessage { id: string; receivedAt: number; from: string; subject: string; text: string; html: string }
export interface PushedCode {
  /** The code itself: 4 to 12 letters, digits or hyphens. */
  code?: string;
  /** Or a link to open (an activation link). */
  link?: string;
  /** The employer, as the application names it: the extension matches the code to the page by it. */
  company?: string;
  /** The applicant site's host, or its address: a code for one site is never entered on another. */
  host?: string;
  /** Where it came from: "sms", "mail", "orchestrator"… */
  source?: string;
  receivedAt?: number;
}

export class CodeError extends Error {}

/** A site on this machine: the only kind the stand-in answers. */
export const localHost = (h: string) => /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$|\.test$/i.test(h);

const hostOf = (h: string) => {
  const s = h.trim().toLowerCase();
  if (!s) return "";
  try { return new URL(/^https?:\/\//.test(s) ? s : `https://${s}`).hostname; } catch { throw new CodeError("host: a host name or an address"); }
};

/**
 * A pushed code in the words the extension reads: its reader takes "verification code: …" before anything else
 * (engine/mail.ts readCode), the employer's name ties it to the application, and a link to the site marks it as that
 * site's, never another's.
 */
export function codeMessage(p: PushedCode): Omit<CodeMessage, "id" | "receivedAt"> {
  const code = (p.code ?? "").trim();
  const link = (p.link ?? "").trim();
  if (!code && !link) throw new CodeError("code or link: what the site sent");
  if (code && !/^[A-Za-z0-9-]{4,12}$/.test(code)) throw new CodeError("code: 4 to 12 letters, digits or hyphens");
  if (link && !/^https?:\/\/\S+$/i.test(link)) throw new CodeError("link: a web address");
  const host = hostOf(p.host ?? "");
  const company = (p.company ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const source = (p.source ?? "api").replace(/[^\w .-]/g, "").trim().slice(0, 40) || "api";
  return {
    from: `${company || host || "Kestrel"} (${source}) <${CODE_ADDRESS}>`,
    subject: code ? `${company ? `${company}: ` : ""}your verification code` : `${company ? `${company}: ` : ""}confirm your email`,
    text: [company, code && `Your verification code: ${code}`, link && `Confirm your email: ${link}`, host && `Sent for https://${host}/`].filter(Boolean).join("\n"),
    html: "",
  };
}

export async function pushCode(userId: string, p: PushedCode): Promise<{ id: string; receivedAt: number }> {
  const m = codeMessage(p);
  const at = Number(p.receivedAt) > 0 ? new Date(Number(p.receivedAt)) : new Date();
  const db = await getDb();
  const [row] = await db.insert(schema.inboundMail).values({ userId, sender: m.from, subject: m.subject, text: m.text, html: m.html, receivedAt: at }).returning({ id: schema.inboundMail.id });
  return { id: row.id, receivedAt: at.getTime() };
}

/**
 * Everything in the inbox since a moment (less two minutes, for clocks that differ), newest first; with the stand-in on
 * and a site of this machine asking, its code too.
 */
export async function codeInbox(userId: string, since: number, host?: string): Promise<CodeMessage[]> {
  const db = await getDb();
  const rows = await db.select().from(schema.inboundMail)
    .where(and(eq(schema.inboundMail.userId, userId), gte(schema.inboundMail.receivedAt, new Date(since - 120_000))))
    .orderBy(desc(schema.inboundMail.receivedAt)).limit(50);
  const out: CodeMessage[] = rows.map((r) => ({ id: r.id, receivedAt: r.receivedAt.getTime(), from: r.sender, subject: r.subject, text: r.text, html: r.html }));
  const site = host ? hostOf(host) : "";
  if (codeMode() === "mock" && site && localHost(site)) {
    // One message per request window: the extension uses each message once, and a later step asks again from a later moment.
    out.unshift({ id: `mock:${site}:${since}`, receivedAt: Date.now(), ...codeMessage({ code: mockCode(), host: site, company: "Kestrel mock code service", source: "mock" }) });
  }
  return out;
}

/** Whether the extension should wait for a code here even with no mailbox of the candidate's connected. */
export async function codesLive(userId: string): Promise<boolean> {
  if (codeMode() !== "inbox") return true;
  const db = await getDb();
  const [box] = await db.select().from(schema.mailInboxes).where(eq(schema.mailInboxes.userId, userId)).limit(1);
  return !!box;
}
