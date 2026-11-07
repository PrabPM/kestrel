/**
 * Sends the app's own email (verify your address, reset your password). Resend or Postmark when configured;
 * otherwise printed to the server log, which is enough on one's own machine.
 *   RESEND_API_KEY or POSTMARK_SERVER_TOKEN, and KESTREL_MAIL_FROM ("Kestrel <hello@your-domain>").
 */
export interface Outgoing { to: string; subject: string; text: string }

const g = globalThis as unknown as { __kestrelOutbox?: Outgoing[] };
/** What was "sent" without a provider: for tests, and for reading a link off a development server. */
export const outbox = () => (g.__kestrelOutbox ??= []);

export async function sendMail(m: Outgoing): Promise<{ sent: boolean; via: string }> {
  const from = process.env.KESTREL_MAIL_FROM || "Kestrel <no-reply@localhost>";
  if (process.env.RESEND_API_KEY) {
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text }) });
    if (!r.ok) throw new Error(`Resend answered ${r.status}`);
    return { sent: true, via: "resend" };
  }
  if (process.env.POSTMARK_SERVER_TOKEN) {
    const r = await fetch("https://api.postmarkapp.com/email", { method: "POST", headers: { "x-postmark-server-token": process.env.POSTMARK_SERVER_TOKEN, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ From: from, To: m.to, Subject: m.subject, TextBody: m.text, MessageStream: "outbound" }) });
    if (!r.ok) throw new Error(`Postmark answered ${r.status}`);
    return { sent: true, via: "postmark" };
  }
  outbox().push(m);
  if (outbox().length > 50) outbox().shift();
  console.log(`[mail] to ${m.to}: ${m.subject}\n${m.text}`);
  return { sent: false, via: "log" };
}
