import { beforeAll, describe, expect, it } from "vitest";

/**
 * One Autopilot tab in front at a time (background.ts bringForward). A tab that came forward and then left without giving
 * the window back (its page went to the account step's confirmation link; its application ended) held it on: every
 * other tab's request then waited the full 45 s. 5 of the 6 stuck runs whose Save and Continue was off stopped 78.8 s
 * after the press, which is 15 s + that 45 s + 3 s + 15 s (Sysco, Ensemble, Dataminr, Thyssenkrupp, Rgare, 8 Nov 2026).
 */
type Tab = { id: number; windowId: number; active: boolean };
const tabs = new Map<number, Tab>();
const session: Record<string, unknown> = {};
const local: Record<string, unknown> = {};
const windows = new Map<number, { id: number; state: string; left: number; top: number; width: number; height: number }>();
let onMessage: ((req: unknown, sender: unknown, reply: (r: unknown) => void) => boolean | void) | undefined;

const event = () => ({ addListener: () => {}, removeListener: () => {} });
const area = (store: Record<string, unknown>) => ({
  get: async (k?: string | string[]) => Object.fromEntries((Array.isArray(k) ? k : k ? [k] : Object.keys(store)).map((x) => [x, store[x]])),
  set: async (o: Record<string, unknown>) => { Object.assign(store, o); },
  remove: async (k: string) => { delete store[k]; },
});

beforeAll(async () => {
  Object.assign(globalThis, {
    __DEFAULT_APP_ORIGIN__: "http://localhost:3000", __GOOGLE_CLIENT_ID__: "", __MAIL_STUB__: true,
    chrome: {
      runtime: { onMessage: { addListener: (fn: typeof onMessage) => { onMessage = fn; } }, onStartup: event(), onInstalled: event(), getManifest: () => ({ version: "0" }) },
      alarms: { get: async () => null, create: async () => {}, clear: async () => true, onAlarm: event() },
      storage: { session: area(session), local: area(local), onChanged: event() },
      tabs: {
        onRemoved: event(), onUpdated: event(),
        query: async (q: { active?: boolean; windowId?: number }) => [...tabs.values()].filter((t) => t.windowId === q.windowId && (q.active === undefined || t.active === q.active)),
        get: async (id: number) => { const t = tabs.get(id); if (!t) throw new Error(`No tab with id: ${id}`); return t; },
        update: async (id: number, p: { active?: boolean }) => {
          const t = tabs.get(id)!;
          if (p.active) for (const o of tabs.values()) if (o.windowId === t.windowId) o.active = o.id === id;
          return t;
        },
      },
      windows: {
        get: async (id: number) => { const w = windows.get(id); if (!w) throw new Error(`No window with id: ${id}`); return w; },
        update: async (id: number, p: Record<string, number>) => Object.assign(windows.get(id)!, p),
      },
      declarativeNetRequest: { updateSessionRules: async () => {} },
    },
  });
  await import("../src/background");
});

const lane = (tabId: number, id: string) => ({ run: { id, url: `https://t${tabId}.wd1.myworkdayjobs.com/x/apply`, title: "PM", company: "Acme" }, settings: {}, tabId, account: true, startedAt: Date.now() });
const ask = (tabId: number, on: boolean) => new Promise<unknown>((resolve) => {
  onMessage!({ type: "autopilot:front", on }, { tab: tabs.get(tabId) }, (r) => resolve((r as { data: unknown }).data));
});

describe("bringing an Autopilot tab forward", () => {
  it("does not wait on a tab whose application is over, and still gives the candidate's tab back", async () => {
    for (const id of [1, 2, 3]) tabs.set(id, { id, windowId: 7, active: id === 1 });
    session.autopilot = { running: true, note: "", done: 0, lanes: [lane(2, "a"), lane(3, "b")] };
    expect(await ask(2, true)).toBe(true); // tab 2 in front; the candidate was on tab 1
    expect(tabs.get(2)!.active).toBe(true);
    // Tab 2's page went to the account confirmation link without giving the window back, and its run then ended.
    session.autopilot = { running: true, note: "", done: 1, lanes: [lane(3, "b")] };
    const t0 = Date.now();
    expect(await ask(3, true)).toBe(true);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(tabs.get(3)!.active).toBe(true);
    await ask(3, false);
    expect(tabs.get(1)!.active).toBe(true);
  });

  it("does not wait on a tab that was closed", async () => {
    tabs.clear();
    for (const id of [1, 4, 5]) tabs.set(id, { id, windowId: 7, active: id === 1 });
    session.autopilot = { running: true, note: "", done: 0, lanes: [lane(4, "c"), lane(5, "d")] };
    await ask(4, true);
    tabs.delete(4);
    tabs.get(1)!.active = true;
    const t0 = Date.now();
    await ask(5, true);
    expect(Date.now() - t0).toBeLessThan(2000);
    await ask(5, false);
  });

  it("still waits for a tab at work in front to give the window back", async () => {
    tabs.clear();
    for (const id of [1, 6, 8]) tabs.set(id, { id, windowId: 7, active: id === 1 });
    session.autopilot = { running: true, note: "", done: 0, lanes: [lane(6, "e"), lane(8, "f")] };
    await ask(6, true);
    let second = false;
    const waiting = ask(8, true).then(() => { second = true; });
    await new Promise((r) => setTimeout(r, 1200));
    expect(second).toBe(false);
    expect(tabs.get(6)!.active).toBe(true);
    await ask(6, false);
    await waiting;
    expect(tabs.get(8)!.active).toBe(true);
    await ask(8, false);
    expect(tabs.get(1)!.active).toBe(true);
  });

  // SmartRecruiters' form runs in a frame of Kestrel's Autopilot page, and stayed on its first page after Next once the
  // candidate was on another tab: the frame's ask was refused (Sportradar, Mirantis, Versant, 8 Nov 2026).
  const framedLane = (host: number, frameId: number, id: string) => ({ run: { id, url: `https://jobs.smartrecruiters.com/c${frameId}/1`, title: "PM", company: "Acme" }, settings: {}, tabId: host, framed: true, frameId, startedAt: Date.now(), helloAt: Date.now() });
  const askFrom = (tabId: number, frameId: number, on: boolean) => new Promise<unknown>((resolve) => {
    onMessage!({ type: "autopilot:front", on }, { tab: tabs.get(tabId), frameId }, (r) => resolve((r as { data: unknown }).data));
  });

  it("brings Kestrel's Autopilot tab forward for an application in one of its frames", async () => {
    tabs.clear();
    for (const id of [1, 10]) tabs.set(id, { id, windowId: 7, active: id === 1 });
    session.autopilot = { running: true, note: "", done: 0, host: 10, lanes: [framedLane(10, 3, "g")] };
    expect(await askFrom(10, 3, true)).toBe(true);
    expect(tabs.get(10)!.active).toBe(true);
    await askFrom(10, 3, false);
    expect(tabs.get(1)!.active).toBe(true);
  });

  it("keeps the page in front until the last frame that asked is done", async () => {
    tabs.clear();
    for (const id of [1, 10]) tabs.set(id, { id, windowId: 7, active: id === 1 });
    session.autopilot = { running: true, note: "", done: 0, host: 10, lanes: [framedLane(10, 3, "h"), framedLane(10, 4, "i")] };
    const t0 = Date.now();
    await askFrom(10, 3, true);
    await askFrom(10, 4, true);
    expect(Date.now() - t0).toBeLessThan(2000);
    await askFrom(10, 3, false);
    expect(tabs.get(10)!.active).toBe(true);
    await askFrom(10, 4, false);
    expect(tabs.get(1)!.active).toBe(true);
  });

  it("does not keep the page in front for a frame whose application ended", async () => {
    tabs.clear();
    for (const id of [1, 10]) tabs.set(id, { id, windowId: 7, active: id === 1 });
    session.autopilot = { running: true, note: "", done: 0, host: 10, lanes: [framedLane(10, 3, "j"), framedLane(10, 4, "k")] };
    await askFrom(10, 3, true);
    await askFrom(10, 4, true);
    session.autopilot = { running: true, note: "", done: 1, host: 10, lanes: [framedLane(10, 4, "k")] };
    await askFrom(10, 4, false);
    expect(tabs.get(1)!.active).toBe(true);
  });

  it("still refuses a page that is not an application under way", async () => {
    tabs.clear();
    for (const id of [1, 10, 11]) tabs.set(id, { id, windowId: 7, active: id === 1 });
    session.autopilot = { running: true, note: "", done: 0, host: 10, lanes: [framedLane(10, 3, "l")] };
    expect(await askFrom(11, 0, true)).toBe(false);
    expect(tabs.get(1)!.active).toBe(true);
  });

  // A Chrome window opened for Claude in Chrome sat just below the screen (top 956, work area 32 to 956): its
  // SmartRecruiters tabs came forward and still were never drawn (Sportradar, Versant, 9 Nov 2026).
  const askAt = (tabId: number, place: Record<string, number>) => new Promise<unknown>((resolve) => {
    onMessage!({ type: "autopilot:front", on: true, place }, { tab: tabs.get(tabId) }, (r) => resolve((r as { data: unknown }).data));
  });
  const below = { x: 0, y: 956, w: 1464, h: 732, sx: 0, sy: 32, sw: 1470, sh: 924 };

  it("puts a window that is off the screen back on it", async () => {
    tabs.clear();
    for (const id of [1, 12]) tabs.set(id, { id, windowId: 9, active: id === 1 });
    windows.set(9, { id: 9, state: "normal", left: 0, top: 956, width: 1464, height: 732 });
    session.autopilot = { running: true, note: "", done: 0, lanes: [lane(12, "m")] };
    expect(await askAt(12, below)).toBe(true);
    expect(windows.get(9)).toMatchObject({ left: 0, top: 32, width: 1464, height: 732 });
    await ask(12, false);
  });

  it("goes by the window's own bounds when the page reports it as 0 x 0 (a tab that is not drawn)", async () => {
    tabs.clear();
    for (const id of [1, 14]) tabs.set(id, { id, windowId: 9, active: id === 1 });
    windows.set(9, { id: 9, state: "normal", left: 0, top: 956, width: 1464, height: 732 });
    session.autopilot = { running: true, note: "", done: 0, lanes: [lane(14, "o")] };
    await askAt(14, { ...below, x: 0, y: 0, w: 0, h: 0 });
    expect(windows.get(9)).toMatchObject({ left: 0, top: 32, width: 1464, height: 732 });
    await ask(14, false);
  });

  // Raised only when it came forward and still was not drawn, and only a normal or maximised window (review, 9 Nov 2026).
  const raiseAt = (tabId: number) => new Promise<unknown>((resolve) => {
    onMessage!({ type: "autopilot:front", on: true, raise: true, place: { ...below, y: 100 } }, { tab: tabs.get(tabId) }, (r) => resolve((r as { data: unknown }).data));
  });
  it("raises Chrome's window for a tab that asks, unless the window is minimised or full screen", async () => {
    tabs.clear();
    for (const id of [1, 15]) tabs.set(id, { id, windowId: 9, active: id === 1 });
    session.autopilot = { running: true, note: "", done: 0, lanes: [lane(15, "p")] };
    windows.set(9, { id: 9, state: "normal", left: 0, top: 100, width: 1000, height: 700 });
    expect(await raiseAt(15)).toBe(true);
    expect((windows.get(9) as { focused?: boolean }).focused).toBe(true);
    await ask(15, false);
    windows.set(9, { id: 9, state: "minimized", left: 0, top: 100, width: 1000, height: 700 });
    expect(await raiseAt(15)).toBe(false);
    expect((windows.get(9) as { focused?: boolean }).focused).toBeUndefined();
    await ask(15, false);
  });

  it("leaves a window on the screen, or a minimised one, where it is", async () => {
    tabs.clear();
    for (const id of [1, 13]) tabs.set(id, { id, windowId: 9, active: id === 1 });
    windows.set(9, { id: 9, state: "normal", left: 200, top: 100, width: 900, height: 700 });
    session.autopilot = { running: true, note: "", done: 0, lanes: [lane(13, "n")] };
    await askAt(13, { ...below, x: 200, y: 100, w: 900, h: 700 });
    expect(windows.get(9)).toMatchObject({ left: 200, top: 100 });
    await ask(13, false);
    windows.set(9, { id: 9, state: "minimized", left: 0, top: 956, width: 1464, height: 732 });
    await askAt(13, below);
    expect(windows.get(9)).toMatchObject({ top: 956 });
    await ask(13, false);
  });
});
