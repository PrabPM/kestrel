import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { detectAts, detectGate } from "../src/engine";
import { sleep } from "../src/engine/dom";
import { awaitFrames, hearBusy, sayBusy } from "../src/engine/frames";
import { findApplyControl, pressMark } from "../src/engine/open";
import { candidateHome } from "../src/engine/workday";

/**
 * Runs that ended "No application form was found on this page" on postings that were open (8 Nov 2026). Each was
 * checked against the live posting (GET only): SmartRecruiters' Sportradar and Versant ("active": true in its API),
 * iCIMS's FUJIFILM, URBN and H&R Block (each showing "Apply for this job online"), Workday's Recar ("canApply": true)
 * and Flutter's (listed). None was closed: Kestrel missed each form.
 */
const fixture = (name: string, url: string) => new JSDOM(readFileSync(fileURLToPath(new URL(`./fixtures/${name}.html`, import.meta.url)), "utf8"), { url, pretendToBeVisual: true }).window;
// jsdom lays nothing out, so every element reports no box: give the ones under test a box (hidden ones stay out).
const boxed = (doc: Document) => { for (const el of Array.from(doc.querySelectorAll<HTMLElement>("a, button"))) el.getClientRects = () => [{}] as unknown as DOMRectList; return doc; };

describe("SmartRecruiters: a run tried again in the Autopilot window", () => {
  const POSTING = "https://jobs.smartrecruiters.com/Sportradar/744000157889352";
  const OPENED = "kestrel:ap-opened";

  it("finds the posting's own \"I'm interested\"", () => {
    const doc = boxed(fixture("smartrecruiters-posting", POSTING).document);
    expect(detectAts(new URL(POSTING)).id).toBe("smartrecruiters");
    const apply = findApplyControl(doc, "smartrecruiters");
    expect(apply?.id).toBe("st-apply");
    expect(apply?.getAttribute("href")).toMatch(/\/oneclick-ui\/company\/Sportradar\/publication\//);
  });

  it("presses it again on the retry, though the first try's mark is still in the window's storage", () => {
    const win = fixture("smartrecruiters-posting", POSTING);
    // As the content script decides: press only when this try has not pressed yet.
    const mayPress = (mark: string) => win.sessionStorage.getItem(OPENED) !== mark;
    // The first try pressed it, reached the form and stopped there (Facebook / X required). Its mark stayed: the
    // window's frames share one session storage per site for as long as the Autopilot page is open.
    const first = pressMark("run-217bf2b3", 1_762_580_000_000);
    win.sessionStorage.setItem(OPENED, first);
    // Within that try, the page "I'm interested" leads to sees the press, and does not press again.
    expect(mayPress(pressMark("run-217bf2b3", 1_762_580_000_000))).toBe(false);
    // The retry, handed out later, presses.
    expect(mayPress(pressMark("run-217bf2b3", 1_762_590_000_000))).toBe(true);
    // Before: the mark was the run's id alone, the same on every try, and the retry stopped at the posting.
    win.sessionStorage.setItem(OPENED, "run-217bf2b3");
    expect(mayPress("run-217bf2b3")).toBe(false);
  });

  it("keeps the old mark when the extension gives no attempt", () => {
    expect(pressMark("run-1")).toBe("run-1");
    expect(pressMark("run-1", 5)).toBe("run-1@5");
  });
});

describe("iCIMS: the careers page waits for the frame that holds the application", () => {
  const PAGE = "https://careers-hrblock.icims.com/jobs/77025/product-manager%2c-onboarding/candidate";

  it("the page around has no form and no gate; its frame shows iCIMS's email step", () => {
    const page = fixture("icims-careers-wrapper", PAGE).document;
    expect(detectAts(new URL(PAGE)).id).toBe("icims");
    expect(detectGate(page, "icims")).toBeNull();
    expect(page.querySelector("iframe[src*='icims']")?.getAttribute("src")).toMatch(/in_iframe=1$/);
    const frame = fixture("gates/icims-email", `${PAGE}?in_iframe=1`).document;
    expect(detectGate(frame, "icims")?.kind).toBe("email");
  });

  it("hears the frame say it is at work on the run, and only that run", async () => {
    const win = fixture("icims-careers-wrapper", PAGE);
    const child = win.document.querySelector("iframe")!.contentWindow as unknown as Window;
    const heardAt = hearBusy(win as unknown as Window, "run-90e58736");
    let working = true;
    sayBusy(child, "run-other", () => working, 5);
    await sleep(20);
    expect(heardAt()).toBe(0);
    sayBusy(child, "run-90e58736", () => working, 5);
    await sleep(20);
    expect(heardAt()).toBeGreaterThan(0);
    working = false;
  });

  /** A clock the waits move on, so a minute passes in no time. */
  const clock = () => { let t = 0; return { now: () => t, wait: async (ms: number) => { t += ms; } }; };

  it("says \"no form\" while no frame works on the run, after the same minute as before", async () => {
    const c = clock();
    expect(await awaitFrames({ heardAt: () => 0, stillOpen: async () => true, ...c })).toBe("no_form");
    expect(c.now()).toBe(40_000);
  });

  it("waits for as long as the frame is at work (its email step), and lets it report the run", async () => {
    const c = clock();
    // The frame speaks every 5 s until 3 minutes in, then reports the run (a gate, or the form).
    const heardAt = () => (c.now() <= 180_000 ? c.now() : 180_000);
    const open = async () => c.now() < 185_000;
    expect(await awaitFrames({ heardAt, stillOpen: open, ...c })).toBe("closed");
  });

  it("says \"no form\" once the frame has gone quiet with the run still open", async () => {
    const c = clock();
    const heardAt = () => Math.min(c.now(), 90_000);
    expect(await awaitFrames({ heardAt, stillOpen: async () => true, ...c })).toBe("no_form");
    expect(c.now()).toBeGreaterThanOrEqual(120_000);
  });
});

describe("Workday: Candidate Home is not the posting", () => {
  const HOME = "https://flutterbe.wd3.myworkdayjobs.com/en-US/FlutterInt_External/userHome";

  it("says when it already lists an application to this job", () => {
    const doc = fixture("workday-candidate-home", HOME).document;
    expect(candidateHome(doc, "Product Owner (Payments)")).toBe("listed");
  });

  it("says when it does not, so Autopilot goes back to the posting", () => {
    const doc = fixture("workday-candidate-home", HOME).document;
    expect(candidateHome(doc, "Senior Product Manager, Payments Platform")).toBe("elsewhere");
  });

  it("is no answer on any other page", () => {
    const doc = fixture("workday-candidate-home", "https://flutterbe.wd3.myworkdayjobs.com/en-US/FlutterInt_External/job/Tbilisi-Georgia/Product-Owner--Payments-_JR141875").document;
    expect(candidateHome(doc, "Product Owner (Payments)")).toBeNull();
  });
});
