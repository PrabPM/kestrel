import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findVerification } from "../src/engine/mail";
import { toMailMessage } from "../src/gmail";

/** Gmail's API returns bodies base64url-encoded, in nested MIME parts. */
const b64url = (s: string) => Buffer.from(s, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

describe("a message as Gmail's API returns it", () => {
  const wd = JSON.parse(readFileSync(new URL("./fixtures/mail/workday-activate.json", import.meta.url), "utf8")) as { html: string };
  const api = {
    id: "18f0c0ffee", internalDate: String(Date.UTC(2026, 9, 24, 18, 0, 30)),
    payload: {
      mimeType: "multipart/related",
      headers: [{ name: "From", value: "Workday <Workday@paloaltonetworks.com>" }, { name: "Subject", value: "Verify your candidate account" }],
      parts: [
        { mimeType: "multipart/alternative", parts: [
          { mimeType: "text/plain", body: { data: b64url("Click this link to confirm your email address — café ✓\n") } },
          { mimeType: "text/html", body: { data: b64url(wd.html) } },
        ] },
        { mimeType: "image/gif", body: {} },
      ],
    },
  };

  it("decodes headers, text and HTML from nested parts, UTF-8 included", () => {
    const m = toMailMessage(api);
    expect(m).toMatchObject({ id: "18f0c0ffee", subject: "Verify your candidate account", from: "Workday <Workday@paloaltonetworks.com>", receivedAt: Date.UTC(2026, 9, 24, 18, 0, 30) });
    expect(m.text).toContain("café ✓");
    expect(m.html).toContain("/panwexternalcareers/activate/");
  });

  it("…and the result is read like any other: the activation link on the same host", () => {
    const v = findVerification([toMailMessage(api)], { host: "paloaltonetworks.wd5.myworkdayjobs.com", since: Date.UTC(2026, 9, 24, 18, 0, 0) });
    expect(v?.kind).toBe("link");
    expect((v as { url: string }).url).toMatch(/^https:\/\/paloaltonetworks\.wd5\.myworkdayjobs\.com\/panwexternalcareers\/activate\//);
  });
});
