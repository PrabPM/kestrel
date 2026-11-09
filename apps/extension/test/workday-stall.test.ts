import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { NOT_DRAWN, pressNext, untilDrawn, type Front } from "../src/content/front";
import { runAutofill } from "../src/engine";
import { findAdvanceButton, switchedOff } from "../src/engine/advance";
import { discoverFields } from "../src/engine/discover";
import { click } from "../src/engine/dom";
import { refusedLabels, workdayStep } from "../src/engine/workday";
import { answers, profile } from "./profile";

/**
 * 31 Workday runs stopped between steps on 8 Nov 2026: 20 (and Recar, as "no form") on a My Information step that never
 * drew its fields or its footer in a background tab; 6 whose Save and Continue was switched off when it was pressed and
 * when Kestrel gave up; 3 refused with "Errors Found", whose repair press was judged on the old summary 9 ms after it.
 *
 * The simulator below is the live markup (fixtures captured from Workday tenants) with the one behaviour those runs
 * point to: Workday finishes a step only while Chrome draws its tab, and Chrome draws a tab only when it is in front of a
 * window that is on screen.
 */
const AT = "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/X/Y_R1/apply/applyManually";
const fixture = (name: string) => new JSDOM(readFileSync(fileURLToPath(new URL(`./fixtures/${name}.html`, import.meta.url)), "utf8"), { url: AT, pretendToBeVisual: true }).window.document;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Autopilot's tab in Chrome: hidden until brought forward, and drawn then only if its window is on screen. */
function chromeTab(doc: Document, window: "on screen" | "covered") {
  let vis: DocumentVisibilityState = "hidden";
  Object.defineProperty(doc, "visibilityState", { get: () => vis, configurable: true });
  const asked: boolean[] = [];
  const onDrawn: Array<() => void> = [];
  const front: Front = {
    ask: async (on) => {
      asked.push(on);
      vis = on && window === "on screen" ? "visible" : "hidden";
      if (vis === "visible") for (const fn of onDrawn) setTimeout(fn, 0);
      return true;
    },
    hidden: () => vis === "hidden",
  };
  /** Runs `fn` once the tab has been drawn for `ms` (Workday's step finishing, which needs frames). */
  const whileDrawn = (ms: number, fn: () => void) => onDrawn.push(() => setTimeout(() => { if (vis === "visible") fn(); }, ms));
  return { front, asked, whileDrawn, drawn: () => vis === "visible" };
}

/** My Information as the stuck runs left it: the step bar and the header, no step under it and no footer. */
function undrawnMyInformation() {
  const doc = fixture("workday-my-information");
  const body = doc.querySelector("[data-automation-id='applyFlowMyInfoPage']")!;
  const footer = doc.querySelector("[data-automation-id='pageFooter']")!;
  const parent = body.parentElement!;
  const footParent = footer.parentElement!;
  body.remove();
  footer.remove();
  return { doc, draw: () => { parent.append(body); footParent.append(footer); } };
}

describe("a Workday step that has not drawn (\"The step did not finish loading\", 20 runs)", () => {
  it("is waited for with the tab in front, then the window is given back", async () => {
    const { doc, draw } = undrawnMyInformation();
    const tab = chromeTab(doc, "on screen");
    tab.whileDrawn(1200, draw);
    expect(workdayStep(doc)).toBe("My Information");
    expect(findAdvanceButton(doc)).toBeNull();
    const r = await untilDrawn(() => !!findAdvanceButton(doc), tab.front, { here: 400, front: 5000 });
    expect(r).toEqual({ ready: true, fronted: true, shown: true });
    expect(tab.asked).toEqual([true, false]);
    expect(discoverFields(doc).length).toBeGreaterThan(5);
  });

  it("says the window is not on screen when the tab, brought forward, is still not drawn", async () => {
    const { doc, draw } = undrawnMyInformation();
    const tab = chromeTab(doc, "covered");
    tab.whileDrawn(300, draw);
    const r = await untilDrawn(() => !!findAdvanceButton(doc), tab.front, { here: 300, front: 800 });
    expect(r).toEqual({ ready: false, fronted: true, shown: false });
    expect(tab.asked).toEqual([true, false]);
    expect(NOT_DRAWN).toMatch(/window is minimised or covered/);
  });

  it("never takes the window when the step draws where it is", async () => {
    const { doc, draw } = undrawnMyInformation();
    const tab = chromeTab(doc, "on screen");
    setTimeout(draw, 200);
    const r = await untilDrawn(() => !!findAdvanceButton(doc), tab.front, { here: 3000, front: 3000 });
    expect(r.ready && !r.fronted).toBe(true);
    expect(tab.asked).toEqual([]);
  });
});

/** Workday's Save and Continue: the press saves the step and the next one comes up. */
function saveAndContinue(doc: Document, tab: ReturnType<typeof chromeTab>, opts: { ignoredWhileHidden?: boolean } = {}) {
  const btn = doc.querySelector<HTMLButtonElement>("[data-automation-id='pageFooterNextButton']")!;
  const presses = { all: 0, whileOff: 0, taken: 0 };
  btn.addEventListener("mousedown", () => { presses.all++; if (switchedOff(btn)) presses.whileOff++; });
  btn.addEventListener("click", () => {
    if (switchedOff(btn) || (opts.ignoredWhileHidden && !tab.drawn())) return;
    presses.taken++;
    setTimeout(() => {
      const label = Array.from(doc.querySelectorAll("[data-automation-id='progressBarActiveStep'] label")).pop()!;
      label.textContent = "Voluntary Disclosures";
    }, 300);
  });
  return { btn, presses };
}
const page = (doc: Document, errors: () => string = () => "") => ({
  button: () => findAdvanceButton(doc), off: switchedOff, step: () => workdayStep(doc), page: () => doc.body.textContent!.slice(0, 400),
  errors, confirmed: () => false, click, workday: true,
});
const WAITS = { off: 300, offFront: 4000, move: 1500 };

describe("Workday's Save and Continue switched off (6 runs stopped as \"Could not move to the next step\")", () => {
  it("is not pressed while off: the tab comes forward, the button comes on, and it is pressed there", async () => {
    // NVIDIA's Application Questions, captured live with its Save and Continue `disabled`.
    const doc = fixture("workday-application-questions");
    const tab = chromeTab(doc, "on screen");
    const { btn, presses } = saveAndContinue(doc, tab);
    expect(switchedOff(btn)).toBe(true);
    tab.whileDrawn(500, () => { btn.disabled = false; });
    const r = await pressNext(page(doc), tab.front, WAITS);
    expect(r).toMatchObject({ answered: true, presses: 1, off: false, fronted: true, shown: true });
    expect(presses).toEqual({ all: 1, whileOff: 0, taken: 1 });
    expect(workdayStep(doc)).toBe("Voluntary Disclosures");
    expect(tab.asked).toEqual([true, false]);
  });

  it("is reported as off, not pressed, when it stays off in a drawn tab", async () => {
    const doc = fixture("workday-application-questions");
    const tab = chromeTab(doc, "on screen");
    await tab.front.ask(true); // already in front (and so never asked for again)
    tab.asked.length = 0;
    const { presses } = saveAndContinue(doc, tab);
    const r = await pressNext(page(doc), tab.front, WAITS);
    expect(r).toMatchObject({ answered: false, presses: 0, off: true, fronted: false });
    expect(presses.all).toBe(0);
    expect(tab.asked).toEqual([]);
  });

  it("is reported as a window not drawn when the tab, brought forward, is still hidden", async () => {
    const doc = fixture("workday-application-questions");
    const tab = chromeTab(doc, "covered");
    const { btn, presses } = saveAndContinue(doc, tab);
    tab.whileDrawn(200, () => { btn.disabled = false; });
    const r = await pressNext(page(doc), tab.front, { ...WAITS, offFront: 600 });
    expect(r).toMatchObject({ presses: 0, off: true, fronted: true, shown: false });
    expect(presses.all).toBe(0);
    expect(tab.asked).toEqual([true, false]);
  });

  it("is pressed again in front when the press in the background did not take", async () => {
    const doc = fixture("workday-my-information");
    const tab = chromeTab(doc, "on screen");
    const { presses } = saveAndContinue(doc, tab, { ignoredWhileHidden: true });
    const r = await pressNext(page(doc), tab.front, WAITS);
    expect(r).toMatchObject({ answered: true, presses: 2, fronted: true, shown: true });
    expect(presses.taken).toBe(1);
    expect(workdayStep(doc)).toBe("Voluntary Disclosures");
    expect(tab.asked).toEqual([true, false]);
  });

  it("is pressed once, as before, when the step moves", async () => {
    const doc = fixture("workday-my-information");
    const tab = chromeTab(doc, "on screen");
    const { presses } = saveAndContinue(doc, tab);
    const r = await pressNext(page(doc), tab.front, WAITS);
    expect(r).toMatchObject({ answered: true, presses: 1, fronted: false });
    expect(presses.taken).toBe(1);
    expect(tab.asked).toEqual([]);
  });
});

describe("a Next on another system that does nothing in a background tab (SmartRecruiters, 8 Nov 2026)", () => {
  /** SmartRecruiters' one-click form: its Next moves to /screening, but not while Chrome is not drawing the tab. */
  function oneClick(tab: ReturnType<typeof chromeTab>) {
    const doc = new JSDOM(`<!doctype html><body><main><h1>Product Manager</h1><p id="where">Personal information</p><button type="button" id="next">Next</button></main></body>`, { url: "https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/1", pretendToBeVisual: true }).window.document;
    const presses = { all: 0, taken: 0 };
    doc.getElementById("next")!.addEventListener("click", () => {
      presses.all++;
      if (!tab.drawn()) return;
      presses.taken++;
      setTimeout(() => { doc.getElementById("where")!.textContent = "Preliminary questions"; }, 200);
    });
    return { doc, presses };
  }
  const other = (doc: Document) => ({ ...page(doc), step: () => null, workday: false });

  it("is pressed again in front, once, and the window given back", async () => {
    const tab = chromeTab(doc0(), "on screen");
    const { doc, presses } = oneClick(tab);
    Object.defineProperty(doc, "visibilityState", { get: () => (tab.drawn() ? "visible" : "hidden"), configurable: true });
    const r = await pressNext(other(doc), tab.front, WAITS);
    expect(r).toMatchObject({ answered: true, presses: 2, fronted: true, shown: true });
    expect(presses).toEqual({ all: 2, taken: 1 });
    expect(tab.asked).toEqual([true, false]);
  });

  it("is pressed once, and the window left alone, when the page moves where it is", async () => {
    const tab = chromeTab(doc0(), "on screen");
    await tab.front.ask(true);
    tab.asked.length = 0;
    const { doc, presses } = oneClick(tab);
    const r = await pressNext(other(doc), tab.front, WAITS);
    expect(r).toMatchObject({ answered: true, presses: 1, fronted: false });
    expect(presses.taken).toBe(1);
    expect(tab.asked).toEqual([]);
  });
});
const doc0 = () => new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true }).window.document;

describe("a press after Workday refused the step (Belron, Q2, Nabancard)", () => {
  /** Workday's summary, left on the page by the refused press. */
  const refused = (doc: Document) => {
    const bar = doc.createElement("div");
    bar.innerHTML = `<button type="button">Errors Found</button><ul><li><button type="button">Error-Facebook Invalid URL</button></li></ul>`;
    doc.body.prepend(bar);
    const errors = () => Array.from(bar.querySelectorAll("button")).map((b) => b.textContent!.trim()).join(" ");
    return { bar, errors };
  };

  it("is judged by what the page does after it, not by the summary already up", async () => {
    const doc = fixture("workday-my-experience");
    const tab = chromeTab(doc, "on screen");
    await tab.front.ask(true);
    const { bar, errors } = refused(doc);
    const { btn } = saveAndContinue(doc, tab);
    btn.addEventListener("click", () => setTimeout(() => bar.remove(), 250));
    const t0 = Date.now();
    const r = await pressNext(page(doc, errors), tab.front, WAITS);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
    expect(r.answered).toBe(true);
    expect(workdayStep(doc)).toBe("Voluntary Disclosures");
  });

  it("is still refused when the same summary stays up", async () => {
    const doc = fixture("workday-my-experience");
    const tab = chromeTab(doc, "on screen");
    await tab.front.ask(true);
    const { errors } = refused(doc);
    const btn = doc.querySelector<HTMLButtonElement>("[data-automation-id='pageFooterNextButton']")!;
    let pressed = 0;
    btn.addEventListener("click", () => { pressed++; });
    const r = await pressNext(page(doc, errors), tab.front, { ...WAITS, move: 600 });
    expect(pressed).toBe(1);
    expect(r.answered).toBe(false);
    expect(errors()).toMatch(/Errors Found/);
  });
});

describe("the fields a refused Workday step names", () => {
  it("are the labels its summary rows start with", () => {
    expect(refusedLabels(["Error-Facebook Invalid URL", "Error-Twitter Invalid URL"], ["LinkedIn", "Facebook", "Twitter"])).toEqual(["Facebook", "Twitter"]);
    const pay = "What is your desired hourly pay rate / annual salary for the position you are applying to?*";
    expect(refusedLabels(["Error-What is your desired hourly pay rate / annual salary for the position you are applying to? The number entered is too large."], [pay, "Phone Extension"])).toEqual([pay]);
    expect(refusedLabels(["Error-Phone Number The field Phone Number is required and must have a value."], ["Phone", "Phone Number", "Phone Extension"])).toEqual(["Phone Number"]);
    expect(refusedLabels(["Error-Phone Number"], ["Phone Number"])).toEqual(["Phone Number"]);
    // A row naming no field on the step is passed on as it reads.
    expect(refusedLabels(["Error-Something else entirely"], ["Phone Number"])).toEqual(["Something else entirely"]);
  });

  it("are entered afresh on the retry (Q2: \"N/A\" in its optional Facebook and Twitter boxes)", async () => {
    const doc = new JSDOM(`<!doctype html><title>Acme</title><body><form>
      <label for="fb">Facebook</label><input id="fb" type="text" value="N/A">
      <label for="tw">Twitter</label><input id="tw" type="text" value="N/A">
    </form></body>`, { url: AT, pretendToBeVisual: true }).window.document;
    const kept = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(kept.items.every((i) => i.status === "kept")).toBe(true);
    const redo = refusedLabels(["Error-Facebook Invalid URL", "Error-Twitter Invalid URL"], kept.items.map((i) => i.label));
    await runAutofill({ doc, profile, answers, company: "Acme", redo });
    expect((doc.getElementById("fb") as HTMLInputElement).value).not.toBe("N/A");
    expect((doc.getElementById("tw") as HTMLInputElement).value).not.toBe("N/A");
  });
});

describe("the simulator", () => {
  it("draws nothing while the tab is hidden", async () => {
    const { doc, draw } = undrawnMyInformation();
    const tab = chromeTab(doc, "on screen");
    tab.whileDrawn(100, draw);
    await sleep(400);
    expect(findAdvanceButton(doc)).toBeNull();
  });
});

// The tab came forward and Chrome still did not draw it: its window was behind the Claude app's (Sportradar, Versant,
// 9 Nov 2026). Chrome's window is raised, and the step goes on.
describe("a tab in front of a window that another app covers", () => {
  it("raises Chrome's window, and the step draws", async () => {
    const { doc, draw } = undrawnMyInformation();
    const tab = chromeTab(doc, "covered");
    let raised = 0;
    tab.front.raise = async () => { raised++; Object.defineProperty(doc, "visibilityState", { get: () => "visible", configurable: true }); setTimeout(draw, 200); return true; };
    tab.front.hidden = () => doc.visibilityState === "hidden";
    const r = await untilDrawn(() => !!findAdvanceButton(doc), tab.front, { here: 300, front: 5000 });
    expect(r).toEqual({ ready: true, fronted: true, shown: true });
    expect(raised).toBe(1);
  });
});
