import { classifyMail, matchApplication, type AppRef, type OutcomeKind } from "@kestrel/shared";
import type { MailMessage } from "./engine/mail";

/**
 * Employers' replies in the candidate's Gmail, read here in their browser. What leaves the browser is the
 * verdict only: the kind of news, the rule that decided it, the application it is about, the sender's domain,
 * and a hash of the message id so it is counted once. Never a subject, a body or an address.
 */

/** Gmail's own search narrows the mailbox to likely candidates before anything is opened. */
export const OUTCOME_QUERY = "-in:sent -in:drafts -in:spam -category:promotions -category:social -category:forums (application OR applying OR applied OR interview OR candidacy OR candidate OR position OR role OR assessment OR offer OR \"next steps\")";

export interface Verdict { key: string; ref: string | null; kind: OutcomeKind; rule: string; receivedAt: number; sender: string }

export async function keyOf(id: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`gmail:${id}`));
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const senderDomain = (from: string) => ((/<([^>]+)>/.exec(from)?.[1] ?? from).split("@")[1] ?? "").trim().toLowerCase().replace(/[^a-z0-9.-]/g, "");

const FORWARDED = /^\s*(fwd?|fw)\s*:/i;

export async function verdicts(messages: MailMessage[], refs: AppRef[]): Promise<Verdict[]> {
  const out: Verdict[] = [];
  for (const m of messages) {
    // A message forwarded by hand ("Fwd: …") is the candidate passing old mail along, often to themselves, not an employer's reply.
    if (FORWARDED.test(m.subject)) continue;
    const c = classifyMail(m);
    if (!c) continue;
    const match = matchApplication(m, refs);
    out.push({ key: await keyOf(m.id), ref: match?.id ?? null, kind: c.kind, rule: c.rule, receivedAt: m.receivedAt, sender: senderDomain(m.from) });
  }
  return out;
}
