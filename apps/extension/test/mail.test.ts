import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAIL_WINDOW_MS, codeIn, describe as describeMail, findVerification, htmlToText, linksIn, readCode, safeVerificationLink, type MailMessage } from "../src/engine/mail";

const T0 = Date.UTC(2026, 9, 24, 18, 0, 0);
/** A fixture as the mailbox would hand it over, received `after` ms after the page asked. */
const mail = (file: string, after = 30_000): MailMessage => {
  const m = JSON.parse(readFileSync(new URL(`./fixtures/mail/${file}`, import.meta.url), "utf8")) as MailMessage;
  return { ...m, text: m.text ?? "", html: m.html ?? "", receivedAt: T0 + after };
};
const WD = "paloaltonetworks.wd5.myworkdayjobs.com";
const GM = "fa-exvu-saasfaprod1.fa.ocs.oraclecloud.com";
const DD = "ejep.fa.us2.oraclecloud.com";

describe("verification email: Workday's link", () => {
  it("takes the activation link written out in the message, on the site that asked", () => {
    const v = findVerification([mail("workday-activate.json")], { host: WD, since: T0 });
    expect(v?.kind).toBe("link");
    const url = new URL((v as { url: string }).url);
    expect(url.hostname).toBe(WD);
    expect(url.pathname).toMatch(/^\/panwexternalcareers\/activate\/fixturetoken/);
    expect(url.searchParams.get("redirect")).toMatch(/\/apply\/autofillWithResume$/);
  });

  it("takes the link from Workday's otp.workday.com sender (plain text only), on the tenant that asked", () => {
    const v = findVerification([mail("workday-activate-otp.json")], { host: "ncr.wd1.myworkdayjobs.com", since: T0 });
    expect(v?.kind).toBe("link");
    const url = new URL((v as { url: string }).url);
    expect(url.hostname).toBe("ncr.wd1.myworkdayjobs.com");
    expect(url.pathname).toMatch(/^\/ext_us\/activate\/fixturetokenncr/);
    expect(safeVerificationLink(url.href, "ncr.wd1.myworkdayjobs.com")).toBe(true);
  });

  it("finds the link of an account made on an earlier try, when told to look back a day", () => {
    const sinceYesterday = T0 - 24 * 3600_000 + 60 * 60_000; // the site said "verify your account" a day after asking
    expect(findVerification([mail("workday-activate-otp.json")], { host: "ncr.wd1.myworkdayjobs.com", since: sinceYesterday })).toBeNull();
    expect(findVerification([mail("workday-activate-otp.json")], { host: "ncr.wd1.myworkdayjobs.com", since: sinceYesterday, window: 25 * 3600_000 })?.kind).toBe("link");
  });

  it("reads the plain-text version too, even when it also mentions a password reset", () => {
    const v = findVerification([mail("workday-activate-reset-wording.json")], { host: "group1001wd.wd5.myworkdayjobs.com", since: T0 });
    expect(v).toMatchObject({ kind: "link" });
    expect((v as { url: string }).url).toContain("/Careers/activate/");
  });

  it("never takes another tenant's link, or any other site's", () => {
    expect(findVerification([mail("workday-activate.json")], { host: "nvidia.wd5.myworkdayjobs.com", since: T0 })).toBeNull();
    expect(findVerification([mail("oracle-cloud-signup.json")], { host: GM, since: T0 })).toBeNull();
  });

  it("only links that confirm something, and only on the same host, may be followed", () => {
    expect(safeVerificationLink(`https://${WD}/panwexternalcareers/activate/abc/?redirect=%2Fx`, WD)).toBe(true);
    expect(safeVerificationLink(`https://${WD}/panwexternalcareers/job/123`, WD)).toBe(false);
    expect(safeVerificationLink(`https://evil.example/activate/abc`, WD)).toBe(false);
    expect(safeVerificationLink(`http://${WD}/activate/abc`, WD)).toBe(false);
    expect(safeVerificationLink(`javascript:alert(1)//activate/`, WD)).toBe(false);
    expect(safeVerificationLink(`http://localhost:3999/practice/workday.html?account=activate&token=abc`, "localhost")).toBe(true);
  });
});

describe("verification email: Oracle's code", () => {
  it("finds the code in each wording Oracle employers send", () => {
    expect(findVerification([mail("oracle-code-gmfinancial.json")], { host: GM, since: T0 })).toMatchObject({ kind: "code", code: "482913" });
    expect(findVerification([mail("oracle-code-deltadental.json")], { host: DD, since: T0 })).toMatchObject({ kind: "code", code: "705128" });
    expect(findVerification([mail("oracle-code-onetime.json")], { host: GM, since: T0, names: ["GM Financial"] })).toMatchObject({ kind: "code", code: "361904" });
  });

  it("does not mistake a requisition number for the code", () => {
    // "Product Manager I - 1943" and "Technical Product Owner - 3037" come before the code in the same message.
    expect(codeIn(htmlToText(mail("oracle-code-gmfinancial.json").html))).toBe("482913");
    expect(codeIn(mail("oracle-code-deltadental.json").text)).toBe("705128");
    expect(codeIn("Your job requisition 2024-1188 has been received. Thank you.")).toBeNull();
  });

  it("prefers the message from this employer's own site over another that arrived later", () => {
    const own = mail("oracle-code-gmfinancial.json", 20_000);
    const other = mail("oracle-code-deltadental.json", 60_000);
    expect(findVerification([other, own], { host: GM, since: T0 })).toMatchObject({ code: "482913" });
  });

  it("never types one Oracle site's code at another, even when it is the only one (Goldman's at CX 3, 30 Oct 2026)", () => {
    const ejko = { ...mail("oracle-code-onetime.json", 20_000), id: "ejko1", from: "ejko.fa.sender.2 <ejko.fa.sender.2@workflow.mail.us2.cloud.oracle.com>" };
    const etgw = { ...mail("oracle-code-onetime.json", 25_000), id: "etgw1", from: "etgw.fa.sender.cnstag.1818504615@workflow.mail.us2.cloud.oracle.com", text: "You must confirm your identity using the one-time pass code : 118822" };
    expect(findVerification([ejko], { host: "eoje.fa.us2.oraclecloud.com", since: T0 })).toBeNull();
    expect(findVerification([ejko, etgw], { host: "ejko.fa.us2.oraclecloud.com", since: T0 })).toMatchObject({ code: "361904" });
    expect(findVerification([ejko, etgw], { host: "fa-etgw-saasfaprod1.fa.ocs.oraclecloud.com", since: T0 })).toMatchObject({ code: "118822" });
  });

  it("does not take a code sent more than half a minute before the page asked", () => {
    expect(findVerification([mail("oracle-code-onetime.json", -60_000)], { host: "careers.example.com", since: T0, names: ["GM Financial"] })).toBeNull();
    expect(findVerification([mail("oracle-code-onetime.json", -10_000)], { host: "careers.example.com", since: T0, names: ["GM Financial"] })).toMatchObject({ code: "361904" });
  });

  it("never uses a code from a message that names neither the site nor the employer; naming the employer, it does", () => {
    const a = mail("oracle-code-onetime.json", 20_000);
    expect(findVerification([a], { host: "careers.example.com", since: T0 })).toBeNull();
    expect(findVerification([a], { host: "careers.example.com", since: T0, names: ["GM Financial"] })).toMatchObject({ code: "361904" });
    const b = { ...mail("oracle-code-onetime.json", 40_000), id: "or3b", text: "You must confirm your identity using the one-time pass code : 118822" };
    expect(findVerification([a, b], { host: "careers.example.com", since: T0 })).toBeNull();
  });

  it("reads the code by Kestrel's exact rule first, then by the owner's older reader, never from a web address", () => {
    expect(readCode("Delta Dental: Confirm your identity for job Technical Product Owner - 3037. Use the one-time pass code: 705128")).toBe("705128");
    expect(readCode("Copy and paste this code into the security code field on your application: OZiancJR")).toBe("OZiancJR");
    expect(readCode("Your verification code is ABC-123 for your application to Toast", ["Toast"])).toBe("ABC123");
    expect(readCode("Verify your account: https://acme.wd5.myworkdayjobs.com/x/activate/tok3n12345abc")).toBeNull();
  });
});

describe("verification email: what is never used", () => {
  it("ignores messages from before the page asked, and long after", () => {
    expect(findVerification([mail("oracle-code-gmfinancial.json", -10 * 60_000)], { host: GM, since: T0 })).toBeNull();
    expect(findVerification([mail("oracle-code-gmfinancial.json", MAIL_WINDOW_MS + 60_000)], { host: GM, since: T0 })).toBeNull();
    // Half a minute of clock difference is allowed; a minute is the site before (Autopilot asks one after another).
    expect(findVerification([mail("oracle-code-gmfinancial.json", -20_000)], { host: GM, since: T0 })).toMatchObject({ code: "482913" });
    expect(findVerification([mail("oracle-code-gmfinancial.json", -60_000)], { host: GM, since: T0 })).toBeNull();
  });

  it("ignores security alerts and password resets", () => {
    expect(findVerification([mail("icims-blocked.json")], { host: "careers-acme.icims.com", since: T0 })).toBeNull();
    const reset = { ...mail("oracle-code-gmfinancial.json"), id: "r1", subject: "Reset your password" };
    expect(findVerification([reset], { host: GM, since: T0 })).toBeNull();
  });

  it("never uses the same message twice", () => {
    expect(findVerification([mail("oracle-code-gmfinancial.json")], { host: GM, since: T0, used: ["or1"] })).toBeNull();
  });

  it("asked for a code, does not return a link (and the other way round)", () => {
    expect(findVerification([mail("workday-activate.json")], { host: WD, since: T0, want: "code" })).toBeNull();
    expect(findVerification([mail("oracle-code-gmfinancial.json")], { host: GM, since: T0, want: "link" })).toBeNull();
  });

  it("collects every address in a message, from its text and its markup", () => {
    const links = linksIn({ text: "", html: mail("oracle-code-gmfinancial.json").html });
    expect(links.every((l) => new URL(l).hostname === GM)).toBe(true);
    expect(links.length).toBe(2);
  });
});

describe("Check Gmail: what would be taken from messages already there", () => {
  it("names the link's site, and hides all but the last two characters of a code", () => {
    expect(describeMail(mail("workday-activate.json"))).toEqual({ kind: "link", host: WD });
    expect(describeMail(mail("oracle-code-gmfinancial.json"))).toEqual({ kind: "code", hint: "••••13" });
    expect(describeMail(mail("icims-blocked.json"))).toBeNull();
    expect(describeMail(mail("oracle-cloud-signup.json"))).toEqual({ kind: "link", host: "signup.cloud.oracle.com" });
  });
});

describe("verification email: which of several", () => {
  it("a message linking back to this very site beats a later one that only names the system", () => {
    const own = mail("oracle-code-gmfinancial.json", 2_000);
    const later = { ...mail("oracle-code-deltadental.json", 4_000), from: "acme.fa.sender@oracle.acme.example", text: mail("oracle-code-deltadental.json").text.replace(/https:\/\/ejep[^\s)]*/g, "") };
    expect(findVerification([later, own], { host: GM, since: T0, names: ["oracle"] })).toMatchObject({ code: "482913" });
  });
  it("a message naming the employer beats an unplaced one", () => {
    const named = mail("oracle-code-onetime.json", 2_000);
    const other = { ...mail("oracle-code-onetime.json", 5_000), id: "o2", from: "x@y.example", text: "Confirm your identity using the one-time pass code : 777777" };
    expect(findVerification([other, named], { host: "careers.example.com", since: T0, names: ["GM Financial"] })).toMatchObject({ code: "361904" });
  });
});

describe("getEmailOtp's reader (engine/otp.ts pickOtp with Kestrel's readCode in front)", () => {
  it("takes Delta Dental's code, not the job number the owner's older reader took", async () => {
    const { pickOtp } = await import("../src/engine/otp");
    const dd = mail("oracle-code-deltadental.json", 20_000);
    const msg = { id: dd.id, receivedAt: Date.now() - 60_000, from: dd.from, subject: dd.subject, text: dd.text, html: dd.html };
    expect(pickOtp([msg], { companyHints: ["Delta Dental"], extract: readCode })).toMatchObject({ otp: "705128" });
    expect(pickOtp([msg], { companyHints: ["Delta Dental"] })).toMatchObject({ otp: "3037" }); // why readCode goes first
  });
});

