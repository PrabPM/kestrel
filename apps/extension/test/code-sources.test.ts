import { describe, expect, it } from "vitest";
import { findVerification, mailSources, type CodeInbox, type GmailRead, type MailMessage } from "../src/engine/mail";

/**
 * Codes come from the candidate's Gmail and from Kestrel's own code inbox (apps/web lib/codes.ts), where an SMS or mail
 * service, a script or an orchestrator pushes them, and where the mock stand-in answers sites on this machine (8 Nov 2026).
 */
const say = { awaiting: "AWAITING", mismatch: (e: string) => `wrong mailbox ${e}`, failed: (m: string) => `failed: ${m}` };
const msg = (id: string, text: string, at = 2_000): MailMessage => ({ id, receivedAt: at, from: "Acme (sms) <codes@kestrel.local>", subject: "Acme: your verification code", text, html: "" });
const gmail = (email: string, messages: MailMessage[] = []): GmailRead => ({ ok: true, email, messages });
const none: GmailRead = { ok: false, why: "not_connected", message: "Gmail is not connected." };
const inbox = (live: boolean, messages: MailMessage[] = []): CodeInbox => ({ live, messages });

describe("where a code is looked for", () => {
  it("reads Gmail and Kestrel's code inbox together", () => {
    const r = mailSources(gmail("me@x.com", [msg("g1", "x")]), inbox(false, [msg("k1", "y")]), "me@x.com", say);
    expect(r.ok && r.messages.map((m) => m.id)).toEqual(["g1", "k1"]);
  });

  it("waits on the code inbox alone with no Gmail, when a code may still be pushed there", () => {
    expect(mailSources(none, inbox(true), "me@x.com", say)).toEqual({ ok: true, messages: [] });
  });

  it("stops for want of a mailbox only when neither source is there", () => {
    expect(mailSources(none, inbox(false), "me@x.com", say)).toEqual({ ok: false, reason: "AWAITING" });
    expect(mailSources({ ok: false, why: "expired", message: "Gmail access expired." }, inbox(false), "me@x.com", say)).toEqual({ ok: false, reason: "failed: Gmail access expired." });
  });

  it("never reads someone else's Gmail, but still the candidate's own code inbox", () => {
    expect(mailSources(gmail("other@x.com", [msg("g1", "x")]), inbox(false), "me@x.com", say)).toEqual({ ok: false, reason: "wrong mailbox other@x.com" });
    const r = mailSources(gmail("other@x.com", [msg("g1", "x")]), inbox(true, [msg("k1", "y")]), "me@x.com", say);
    expect(r.ok && r.messages.map((m) => m.id)).toEqual(["k1"]);
  });
});

describe("a code pushed into Kestrel's inbox", () => {
  // The words lib/codes.ts keeps a pushed code in.
  const pushed = (host: string, code = "482913") => msg("k1", `Acme\nYour verification code: ${code}\nSent for https://${host}/`);

  it("is taken on the site it was pushed for", () => {
    const v = findVerification([pushed("acme.wd5.myworkdayjobs.com")], { host: "acme.wd5.myworkdayjobs.com", since: 1_000, want: "code" });
    expect(v).toMatchObject({ kind: "code", code: "482913", messageId: "k1" });
  });

  it("is never taken on another site", () => {
    expect(findVerification([pushed("other.wd5.myworkdayjobs.com")], { host: "acme.wd5.myworkdayjobs.com", since: 1_000, want: "code" })).toBeNull();
  });

  it("is the mock stand-in's code on a site of this machine", () => {
    const mock = { ...pushed("localhost", "246810"), id: "mock:localhost:1000", from: "Kestrel mock code service (mock) <codes@kestrel.local>" };
    expect(findVerification([mock], { host: "localhost", since: 1_000, want: "code" })).toMatchObject({ code: "246810" });
  });
});
