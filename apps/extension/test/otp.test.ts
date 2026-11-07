import { describe, expect, it } from "vitest";
import {
  OTP_WINDOW_MS, base64UrlDecode, extractMessageText, extractOtp, firstOtpCandidateFromText, isLikelyOtpToken,
  messageText, normalizeOtpCompanyHints, otpMessageMatchesCompanyHints, pickOtp, stripHtml, type GmailPart, type OtpMessage,
} from "../src/engine/otp";

const NOW = Date.UTC(2026, 9, 30, 18, 0, 0);
const MIN = 60_000;
/** A message as Kestrel holds it, received `ago` ms before NOW. */
const msg = (id: string, ago: number, m: Partial<OtpMessage>): OtpMessage =>
  ({ id, receivedAt: NOW - ago, subject: "", text: "", html: "", ...m });
const b64url = (s: string) => Buffer.from(s, "utf8").toString("base64url");

/** Greenhouse's security-code email, as it sends it: HTML only, all on one line. */
const GREENHOUSE_HTML = '<html><head><style>p{margin:0}</style></head><body><div><p>Hi Prab,</p><p>Copy and paste this code into the security code field on your application:</p><h1 style="font-family:monospace">OZiancJR</h1><p>After you enter the code, resubmit your application.</p><p>Thank you for applying to Toast!</p></div></body></html>';

describe("otp: reading the code out of a message", () => {
  it("takes Greenhouse's 8-letter mixed-case code from its one-line HTML, case kept", () => {
    expect(stripHtml(GREENHOUSE_HTML)).not.toContain("\n");
    const m = msg("gh1", 2 * MIN, { subject: "Security code for your application to Toast", html: GREENHOUSE_HTML });
    expect(extractOtp(`${messageText(m)}\n${m.subject}`)).toBe("OZiancJR");
    expect(pickOtp([m], { companyHints: ["Toast"], now: NOW })).toEqual({ otp: "OZiancJR", messageId: "gh1", seenMessageIds: ["gh1"] });
  });

  it("takes a numeric code from one-line table HTML", () => {
    const html = "<table><tr><td>Your verification code is</td><td><b>482913</b></td></tr></table>";
    const m = msg("n1", 3 * MIN, { subject: "Rush Street Interactive verification code", html });
    expect(messageText(m)).toBe("Your verification code is 482913");
    expect(extractOtp(messageText(m))).toBe("482913");
    expect(pickOtp([m], { companyHints: ["Rush Street Interactive"], now: NOW })).toMatchObject({ otp: "482913", messageId: "n1" });
  });

  it("joins a split code: 'Your code: ABC-123' gives ABC123", () => {
    expect(extractOtp("Your code: ABC-123")).toBe("ABC123");
    expect(firstOtpCandidateFromText(": ABC-123")).toBe("ABC123");
  });

  it("never takes the year or the company's name next to the code", () => {
    const html = "<div><p>© 2026 Toast, Inc. All rights reserved.</p><p>Your security code for your application to Toast is <b>739201</b></p><p>Toast · 2026</p></div>";
    const m = msg("t1", 5 * MIN, { subject: "Security code for your application to Toast", html });
    const text = `${messageText(m)}\n${m.subject}`;
    expect(extractOtp(text, ["Toast"])).toBe("739201");
    expect(extractOtp(text)).toBe("739201");
    expect(pickOtp([m], { companyHints: ["Toast"], now: NOW })).toMatchObject({ otp: "739201", messageId: "t1" });
    expect(isLikelyOtpToken("2026")).toBe(false);
    expect(isLikelyOtpToken("Toast", ["Toast"])).toBe(false);
  });

  it("keeps the source's token rules: stop words, title-case words and short mixed-case words are not codes; all-caps codes are", () => {
    expect(isLikelyOtpToken("code")).toBe(false);
    expect(isLikelyOtpToken("Lever")).toBe(false);
    expect(isLikelyOtpToken("toFlip")).toBe(false);
    expect(isLikelyOtpToken("QWERTZ")).toBe(true);
    expect(isLikelyOtpToken("OZiancJR")).toBe(true);
    expect(isLikelyOtpToken("a1b2c3")).toBe(true);
    expect(isLikelyOtpToken("1234567890")).toBe(false);
    expect(isLikelyOtpToken("rush1", ["Rush1 Labs"])).toBe(false);
  });

  it("reads a Gmail API payload: base64url parts, plain text before the stripped HTML", () => {
    const payload: GmailPart = {
      mimeType: "multipart/mixed",
      headers: [{ name: "Subject", value: "Security code for your application to Toast" }],
      parts: [{
        mimeType: "multipart/alternative",
        parts: [
          { mimeType: "text/html", body: { data: b64url("<p>HTML: your security code is <b>OZiancJR</b></p>") } },
          { mimeType: "text/plain", body: { data: b64url("Plain: your security code is OZiancJR — Café") } },
        ],
      }],
    };
    expect(extractMessageText({ payload })).toBe("Plain: your security code is OZiancJR — Café\nHTML: your security code is OZiancJR");
    expect(extractOtp(extractMessageText({ payload }))).toBe("OZiancJR");
    expect(extractMessageText({})).toBe("");
    // base64url's own alphabet ("-" and "_") and missing padding
    expect(b64url("ûÿ?>")).toMatch(/[-_]/);
    expect(base64UrlDecode(b64url("ûÿ?>"))).toBe("ûÿ?>");
  });
});

describe("otp: choosing the message (pickOtp)", () => {
  it("rejects another company's code", () => {
    const nametag = msg("nt1", 2 * MIN, {
      from: "Nametag <no-reply@getnametag.com>",
      subject: "Your Nametag verification code",
      text: "Hi, use this code to verify your identity with Nametag: 618204. Nametag Inc.",
    });
    expect(extractOtp(nametag.text)).toBe("618204"); // a code is there…
    expect(otpMessageMatchesCompanyHints(`${nametag.subject}\n${nametag.text}`, ["Rush Street Interactive"])).toBe(false);
    expect(pickOtp([nametag], { companyHints: ["Rush Street Interactive"], now: NOW })).toEqual({
      otp: null, reason: "Found 1 recent OTP email(s), but none matched this company.", seenMessageIds: ["nt1"],
    });
  });

  it("rejects a code more than an hour old, and takes one ten minutes old", () => {
    const body = { subject: "Security code for your application to Toast", text: "Your security code for your application to Toast is 739201" };
    const old = msg("old", OTP_WINDOW_MS + MIN, body);
    expect(pickOtp([old], { companyHints: ["Toast"], now: NOW })).toEqual({
      otp: null, reason: "Found 1 candidate email(s) but none were recent enough.", seenMessageIds: ["old"],
    });
    const fresh = msg("fresh", 10 * MIN, body);
    expect(pickOtp([old, fresh], { companyHints: ["Toast"], now: NOW })).toEqual({ otp: "739201", messageId: "fresh", seenMessageIds: ["old", "fresh"] });
  });

  it("refuses without a usable company hint", () => {
    const m = msg("a", MIN, { subject: "Security code", text: "Your security code is 482913" });
    const refusal = { otp: null, reason: "No company context available for safe OTP matching.", seenMessageIds: ["a"] };
    expect(pickOtp([m], { companyHints: [], now: NOW })).toEqual(refusal);
    expect(normalizeOtpCompanyHints(["Greenhouse", "Remote", "  "])).toEqual([]);
    expect(pickOtp([m], { companyHints: ["Greenhouse", "Remote", "  "], now: NOW })).toEqual(refusal);
  });

  it("takes the newest matching message, skips ignored ids, and lists every id it was given", () => {
    const body = (code: string) => ({ subject: "Security code for your application to Toast", text: `Your security code for your application to Toast is ${code}` });
    const older = msg("older", 20 * MIN, body("222222"));
    const newer = msg("newer", 5 * MIN, body("111111"));
    expect(pickOtp([older, newer], { companyHints: ["Toast"], now: NOW })).toEqual({ otp: "111111", messageId: "newer", seenMessageIds: ["older", "newer"] });
    expect(pickOtp([older, newer], { companyHints: ["Toast"], ignoreMessageIds: ["newer"], now: NOW }))
      .toEqual({ otp: "222222", messageId: "older", seenMessageIds: ["older", "newer"] });
    expect(pickOtp([older, newer], { companyHints: ["Toast"], ignoreMessageIds: ["newer", "older"], now: NOW }))
      .toEqual({ otp: null, reason: "No recent OTP email found.", seenMessageIds: ["older", "newer"] });
  });

  it("skips messages from before the baseline, allowing a minute of clock skew", () => {
    const body = { subject: "Security code for your application to Toast", text: "Your security code for your application to Toast is 739201" };
    const baselineTimestamp = NOW - 5 * MIN;
    const before = msg("before", 7 * MIN, body); // two minutes before the baseline
    expect(pickOtp([before], { companyHints: ["Toast"], baselineTimestamp, now: NOW }))
      .toEqual({ otp: null, reason: "No recent OTP email found.", seenMessageIds: ["before"] });
    const skewed = msg("skewed", 5 * MIN + 30_000, body); // thirty seconds before it
    expect(pickOtp([before, skewed], { companyHints: ["Toast"], baselineTimestamp, now: NOW })).toMatchObject({ otp: "739201", messageId: "skewed" });
  });

  it("matches the company named only in the sender's address, but never reads the sender for the code", () => {
    const text = "Your verification code is 552901. It expires in 10 minutes.";
    const fromAddress = msg("bb1", 2 * MIN, { from: "talent.acquisitionteam@blackbox.com", subject: "Your one-time passcode", text });
    expect(pickOtp([fromAddress], { companyHints: ["Black Box"], now: NOW })).toEqual({ otp: "552901", messageId: "bb1", seenMessageIds: ["bb1"] });
    const fromHeader = { ...fromAddress, from: "TA Team - Black Box <talent.acquisitionteam@blackbox.com>" };
    expect(pickOtp([fromHeader], { companyHints: ["Black Box"], now: NOW })).toMatchObject({ otp: "552901" });
    // Without the sender, nothing in it says Black Box.
    const { from: _from, ...anonymous } = fromAddress;
    expect(pickOtp([anonymous], { companyHints: ["Black Box"], now: NOW }))
      .toMatchObject({ otp: null, reason: "Found 1 recent OTP email(s), but none matched this company." });
    // A code-like run in the sender is never taken as the code.
    const noCode = msg("bb2", 2 * MIN, { from: "Black Box <careers-778899@blackbox.com>", subject: "Your one-time passcode", text: "Your verification code is below." });
    expect(pickOtp([noCode], { companyHints: ["Black Box"], now: NOW }))
      .toEqual({ otp: null, reason: "Found 1 recent email(s) but no OTP detected.", seenMessageIds: ["bb2"] });
  });
});
