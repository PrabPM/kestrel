import { JSDOM } from "jsdom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountStatus, Request, Response } from "../src/messages";

/**
 * The job-site password and the candidate's older one, as the service worker keeps them (background.ts), against a
 * stand-in chrome.storage. Both passwords here are made up for these tests and belong to no account.
 */
const MAIN = "Test-only-Passw0rd!";
const OLD = "old-pass-1";
const ID = "kestrelid";
const local: Record<string, unknown> = {};
const session: Record<string, unknown> = {};
const area = (s: Record<string, unknown>) => ({
  get: async (k: string | string[]) => Object.fromEntries((Array.isArray(k) ? k : [k]).map((x) => [x, structuredClone(s[x])])),
  set: async (o: Record<string, unknown>) => { Object.assign(s, structuredClone(o)); },
  remove: async (k: string | string[]) => { for (const x of Array.isArray(k) ? k : [k]) delete s[x]; },
});
/** Anything the worker touches at load that these tests do not look at: listeners, alarms, tabs. */
const anything: unknown = new Proxy(function () { /* stand-in */ }, { get: (_t, k) => (k === "then" ? undefined : anything), apply: () => Promise.resolve(undefined) });
let listener: (req: Request, sender: chrome.runtime.MessageSender, reply: (r: Response<unknown>) => void) => boolean;
const runtime = new Proxy({
  id: ID,
  getURL: (p: string) => `chrome-extension://${ID}/${p}`,
  getManifest: () => ({ version: "0.1.0" }),
  onMessage: { addListener: (l: typeof listener) => { listener = l; } },
  sendMessage: (req: Request, cb: (r: Response<unknown>) => void) => { listener(req, POPUP, cb); },
  lastError: undefined,
}, { get: (t, k) => (k in t ? t[k as keyof typeof t] : anything) });
vi.stubGlobal("chrome", new Proxy({ runtime, storage: { local: area(local), session: area(session) } }, { get: (t, k) => (k in t ? t[k as keyof typeof t] : anything) }));
vi.stubGlobal("__DEFAULT_APP_ORIGIN__", "http://localhost:3000");
vi.stubGlobal("__MAIL_STUB__", false);
// Nothing in here may go to the Kestrel server (or anywhere): any request fails the test.
const fetched = vi.fn(async () => { throw new Error("no network in these tests"); });
vi.stubGlobal("fetch", fetched);

await import("../src/background");

const POPUP: chrome.runtime.MessageSender = { id: ID, url: `chrome-extension://${ID}/popup.html` };
const APP: chrome.runtime.MessageSender = { id: ID, tab: { id: 2 } as chrome.tabs.Tab, url: "http://localhost:3000/app/profile" };
const page = (url: string, tab = 7, id = ID): chrome.runtime.MessageSender => ({ id, tab: { id: tab } as chrome.tabs.Tab, url });
const WORKDAY = page("https://acme.wd5.myworkdayjobs.com/en-US/Careers/login");
const call = <T = unknown>(req: Request, sender: chrome.runtime.MessageSender) => new Promise<Response<T>>((resolve) => listener(req, sender, resolve as (r: Response<unknown>) => void));
const status = async () => (await call<AccountStatus>({ type: "account:status" }, POPUP)) as { ok: true; data: AccountStatus };
type Held = { password: string; known: boolean; fallback?: string; fallbackFirst: boolean } | null;
const secret = async (sender = WORKDAY) => ((await call<Held>({ type: "account:secret" }, sender)) as { ok: true; data: Held }).data;

beforeEach(async () => {
  for (const k of Object.keys(local)) delete local[k];
  for (const k of Object.keys(session)) delete session[k];
  await call({ type: "account:set", password: MAIN }, POPUP);
});

describe("the older password, kept with the job-site password", () => {
  it("is saved beside it from the popup or the Kestrel app, keeps it, and is cleared with it", async () => {
    expect((await status()).data).toEqual({ saved: true, sites: 0, fallback: false, fallbackSites: 0 });
    expect((await call({ type: "account:set", fallback: OLD }, APP)).ok).toBe(true);
    expect((await status()).data).toMatchObject({ saved: true, fallback: true });
    expect(await secret()).toMatchObject({ password: MAIN, fallback: OLD });
    // A new job-site password leaves the older one where it is.
    await call({ type: "account:set", password: "Another-test-0nly!" }, POPUP);
    expect(await secret()).toMatchObject({ password: "Another-test-0nly!", fallback: OLD });
    await call({ type: "account:clear" }, POPUP);
    expect((await status()).data).toEqual({ saved: false, sites: 0, fallback: false, fallbackSites: 0 });
    expect(await secret()).toBeNull();
    expect(local.account).toBeUndefined();
  });

  it("is removed on its own with an empty one", async () => {
    await call({ type: "account:set", fallback: OLD }, POPUP);
    await call({ type: "account:set", fallback: "" }, POPUP);
    expect((await status()).data).toMatchObject({ saved: true, fallback: false });
    expect((await secret())?.fallback).toBeUndefined();
  });

  it("is never the job-site password itself, and never saved without one", async () => {
    const same = await call({ type: "account:set", fallback: MAIN }, POPUP);
    expect(same).toMatchObject({ ok: false, error: expect.stringMatching(/different/) });
    expect((await status()).data.fallback).toBe(false);
    await call({ type: "account:clear" }, POPUP);
    expect(await call({ type: "account:set", fallback: OLD }, POPUP)).toMatchObject({ ok: false, error: expect.stringMatching(/job-site password first/) });
    expect(local.account).toBeUndefined();
  });

  it("is set only from Kestrel itself, never from an application page", async () => {
    expect(await call({ type: "account:set", fallback: OLD }, WORKDAY)).toMatchObject({ ok: false });
    expect(await call({ type: "account:set", fallback: OLD }, page("https://evil.example.com/", 7, "another-extension"))).toMatchObject({ ok: false });
    expect((await status()).data.fallback).toBe(false);
  });

  it("is handed only to Kestrel's own script on a page candidates apply through", async () => {
    await call({ type: "account:set", fallback: OLD }, POPUP);
    expect(await secret(WORKDAY)).toEqual({ password: MAIN, known: false, fallback: OLD, fallbackFirst: false });
    // Not another site, not a staff sign-in on the same system, not another extension, not the popup or the app.
    for (const s of [page("https://evil.example.com/login"), page("https://wd5.myworkday.com/acme/login.htmld"), page(WORKDAY.url!, 7, "another-extension"), POPUP, APP]) expect(await secret(s)).toBeNull();
  });

  it("goes first on a site where it got through, and back to second once the job-site password does", async () => {
    await call({ type: "account:set", fallback: OLD }, POPUP);
    // Signed in with the older password; the tab then reached the application form.
    await call({ type: "account:known", fallback: true }, WORKDAY);
    expect((await secret())?.fallbackFirst).toBe(false);
    await call({ type: "account:through" }, WORKDAY);
    expect(await secret()).toMatchObject({ known: true, fallbackFirst: true });
    expect((await status()).data).toMatchObject({ sites: 1, fallbackSites: 1 });
    // Only on that site.
    expect((await secret(page("https://other.wd1.myworkdayjobs.com/en-US/Jobs/login", 8)))?.fallbackFirst).toBe(false);
    // A new job-site password starts its own list of sites afresh; the older password's site still has an account.
    await call({ type: "account:set", password: "Another-test-0nly!" }, POPUP);
    expect(await secret()).toMatchObject({ known: true, fallbackFirst: true });
    // Later the job-site password got through there (the owner reset it on the site).
    await call({ type: "account:known" }, WORKDAY);
    await call({ type: "account:through" }, WORKDAY);
    expect(await secret()).toMatchObject({ known: true, fallbackFirst: false });
  });

  it("is forgotten for a site where it was turned down, and an older-password sign-in waiting there no longer counts", async () => {
    await call({ type: "account:set", fallback: OLD }, POPUP);
    await call({ type: "account:known", fallback: true }, WORKDAY);
    await call({ type: "account:through" }, WORKDAY);
    // The next run: the older password went first and was turned down.
    await call({ type: "account:known", fallback: true }, WORKDAY);
    await call({ type: "account:forget" }, WORKDAY);
    expect(await secret()).toMatchObject({ known: false, fallbackFirst: false });
    // The candidate then signs in by hand: an account exists, but which password it takes is not known.
    await call({ type: "account:through" }, WORKDAY);
    expect(await secret()).toMatchObject({ known: true, fallbackFirst: false });
  });

  it("starts over on its sites when it is replaced", async () => {
    await call({ type: "account:set", fallback: OLD }, POPUP);
    await call({ type: "account:known", fallback: true }, WORKDAY);
    await call({ type: "account:through" }, WORKDAY);
    await call({ type: "account:set", fallback: OLD }, POPUP);
    expect((await secret())?.fallbackFirst).toBe(true);
    await call({ type: "account:set", fallback: "old-pass-2" }, POPUP);
    expect((await secret())?.fallbackFirst).toBe(false);
  });

  it("is never sent anywhere: nothing here makes a request", () => {
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("the toolbar popup", () => {
  /** The popup as the candidate opens it, talking to the worker above. Resolves once it shows `ready`. */
  async function popup(ready: RegExp) {
    const dom = new JSDOM(`<main id="app"></main>`, { url: `chrome-extension://${ID}/popup.html` });
    vi.stubGlobal("document", dom.window.document);
    local.auth = { token: "t", apiBase: "http://localhost:3000", email: "maya.raman@example.com" };
    vi.resetModules();
    await import("../src/popup/popup");
    const app = dom.window.document.getElementById("app")!;
    await vi.waitFor(() => expect(app.textContent).toMatch(ready));
    return app;
  }

  it("offers the older password beside a saved job-site password, and saves it in this browser", async () => {
    const app = await popup(/job-site password is saved/);
    const box = app.querySelector<HTMLInputElement>("[data-testid='account-fallback']")!;
    expect(box.type).toBe("password");
    box.value = OLD;
    Array.from(app.querySelectorAll("button")).find((b) => b.textContent === "Save older password")!.click();
    await vi.waitFor(() => expect(app.textContent).toMatch(/An older password is saved too/));
    expect((local.account as { fallback?: string }).fallback).toBe(OLD);
    // Nothing on the popup shows it.
    expect(app.innerHTML).not.toContain(OLD);
  });

  it("does not offer it before there is a job-site password", async () => {
    await call({ type: "account:clear" }, POPUP);
    const app = await popup(/No job-site password saved/);
    expect(app.querySelector("[data-testid='account-fallback']")).toBeNull();
  });
});
