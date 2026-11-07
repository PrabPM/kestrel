import { beforeEach, describe, expect, it, vi } from "vitest";

/** The Gmail reader against a stand-in Gmail API: Google's rate limit, its other refusals, and pacing. */
const store: Record<string, unknown> = { gmail: { email: "maya@example.com", clientId: "cid" } };
const session: Record<string, unknown> = { gmailToken: { token: "tok", expires: Date.now() + 3600_000 } };
const area = (s: Record<string, unknown>) => ({ get: async (k: string) => ({ [k]: s[k] }), set: async (o: Record<string, unknown>) => Object.assign(s, o), remove: async (k: string) => { delete s[k]; } });
vi.stubGlobal("chrome", { storage: { local: area(store), session: area(session) } });
vi.stubGlobal("__MAIL_STUB__", false);

const { GmailError, listIds, readMessage, setTiming } = await import("../src/gmail");
setTiming({ paceMs: 0, backoffMs: 1, tries: 5 });

const msg = (id: string) => ({ id, internalDate: "1761400000000", payload: { mimeType: "text/plain", headers: [{ name: "Subject", value: `S ${id}` }, { name: "From", value: "a@b.c" }], body: { data: Buffer.from("hello").toString("base64url") } } });
const refusal = (status: number, reason: string, message: string) => new Response(JSON.stringify({ error: { code: status, message, errors: [{ reason, message }] } }), { status });

let calls: string[] = [];
function gmailApi(answers: Array<() => Response>) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(String(url).replace("https://gmail.googleapis.com/gmail/v1/users/me", ""));
    const next = answers.shift();
    return next ? next() : new Response("{}", { status: 500 });
  }));
}
beforeEach(() => setTiming({ paceMs: 0, backoffMs: 1, tries: 5 }));

describe("reading Gmail within Google's limits", () => {
  it("waits out a 403 rate limit and carries on", async () => {
    gmailApi([
      () => refusal(403, "userRateLimitExceeded", "User-rate limit exceeded"),
      () => refusal(429, "rateLimitExceeded", "Too many requests"),
      () => Response.json(msg("m1")),
    ]);
    expect((await readMessage("m1")).subject).toBe("S m1");
    expect(calls).toHaveLength(3);
  });

  it("gives up after several refusals, saying it will carry on later", async () => {
    gmailApi(Array.from({ length: 5 }, () => () => refusal(403, "rateLimitExceeded", "Rate Limit Exceeded")));
    await expect(readMessage("m2")).rejects.toMatchObject({ status: 403, reason: "rateLimitExceeded", message: expect.stringMatching(/slow down.*carries on/) });
    expect(calls).toHaveLength(5);
  });

  it("does not retry any other refusal, and says Google's reason", async () => {
    gmailApi([() => refusal(403, "insufficientPermissions", "Request had insufficient authentication scopes.")]);
    const e = await readMessage("m3").catch((x) => x);
    expect(e).toBeInstanceOf(GmailError);
    expect(e.message).toBe("Gmail refused (403 insufficientPermissions): Request had insufficient authentication scopes.");
    expect(calls).toHaveLength(1);
  });

  it("lists ids page by page, up to the limit, without opening any message", async () => {
    gmailApi([
      () => Response.json({ messages: [{ id: "a" }, { id: "b" }], nextPageToken: "p2" }),
      () => Response.json({ messages: [{ id: "c" }] }),
    ]);
    const r = await listIds("in:inbox", Date.parse("2026-09-01"), 10);
    expect(r).toEqual({ ok: true, email: "maya@example.com", ids: ["a", "b", "c"] });
    expect(calls.every((c) => c.startsWith("/messages?"))).toBe(true);
    expect(calls[1]).toContain("pageToken=p2");
  });

  it("spaces requests out", async () => {
    setTiming({ paceMs: 60 });
    gmailApi([() => Response.json(msg("p1")), () => Response.json(msg("p2")), () => Response.json(msg("p3"))]);
    const t0 = Date.now();
    for (const id of ["p1", "p2", "p3"]) await readMessage(id);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(110);
  });
});
