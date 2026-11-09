import { JSDOM } from "jsdom";
import { normalizeQuestion } from "@kestrel/shared";
import { describe, expect, it } from "vitest";
import { applyAnswer, applyAnswers, runAutofill } from "../src/engine";
import { advanceLabel, findAdvanceButton } from "../src/engine/advance";
import { discoverFields } from "../src/engine/discover";
import { coerceForInput } from "../src/engine/drivers";
import type { Field } from "../src/engine/discover";
import { refusedLabels, refusedWith } from "../src/engine/workday";
import { answers, profile } from "./profile";

/**
 * The agent's answers, written into the page as the field takes them (agent, 9 Nov 2026): a Workday date group, several rows
 * of a pick-several list, a number box, a date box, a list's exact row.
 */
const dom = (html: string, url = "https://acme.example/apply") => new JSDOM(`<!doctype html><body>${html}</body>`, { url, pretendToBeVisual: true }).window.document;

describe("a Workday date group", () => {
  const page = () => dom(`<div data-automation-id="applyFlowMyQuestionsPage">
    <div data-automation-id="formField-startDate"><label>What is your desired start date?</label><div data-automation-id="dateInputWrapper">
      <input data-automation-id="dateSectionMonth-input" aria-label="Month" value="">
      <input data-automation-id="dateSectionDay-input" aria-label="Day" value="">
      <input data-automation-id="dateSectionYear-input" aria-label="Year" value="">
    </div></div></div>`, "https://thyssenkrupp.wd3.myworkdayjobs.com/en-US/careers/job/x/apply/applyManually");

  it("takes the agent's date in its parts (it threw, and the run hung, before)", async () => {
    const doc = page();
    const f = discoverFields(doc).find((x) => x.kind === "date_parts")!;
    expect(f).toBeTruthy();
    const r = await applyAnswer(doc, f.uid, "2026-12-01");
    expect(r.ok).toBe(true);
    const v = (a: string) => (doc.querySelector(`[data-automation-id='${a}']`) as HTMLInputElement).value;
    expect([v("dateSectionMonth-input"), v("dateSectionDay-input"), v("dateSectionYear-input")]).toEqual(["12", "01", "2026"]);
    expect(await applyAnswer(doc, f.uid, "next month")).toMatchObject({ ok: false, reason: "Give the date as YYYY-MM-DD" });
  });
});

describe("a pick-several Workday list", () => {
  function page() {
    const id = "b2c3d4e5-0000-4000-8000-000000000002";
    const doc = dom(`<div data-automation-id="applyFlowMyQuestionsPage"><div data-automation-id="formField-languages">
      <label for="lang"><span>Which languages do you speak?</span></label>
      <div data-automation-id="multiSelectContainer" id="${id}" data-uxi-widget-type="multiselect">
        <div data-automation-id="multiselectInputContainer">
          <input placeholder="Search" autocomplete="off" data-uxi-widget-type="selectinput" data-uxi-multiselect-id="${id}" id="lang" value="">
          <div data-automation-id="promptSelectionLabel"></div>
          <ul role="listbox" data-automation-id="selectedItemList" data-uxi-multiselect-id="${id}"></ul>
          <span data-automation-id="promptIcon"></span>
        </div></div></div></div>`, "https://acme.wd1.myworkdayjobs.com/en-US/careers/job/x/apply/applyManually");
    const input = doc.getElementById("lang") as HTMLInputElement;
    const chosen = doc.querySelector("[data-automation-id='selectedItemList']")!;
    const popup = () => doc.querySelector("[data-automation-widget='wd-popup']");
    const pill = (name: string) => `<li role="presentation" data-uxi-widget-type="selectinputlistitem"><div role="option" data-automation-id="selectedItem"><div data-automation-id="DELETE_charm"></div><p data-automation-id="promptOption">${name}</p></div></li>`;
    const show = (q: string) => setTimeout(() => {
      popup()?.remove();
      const p = doc.createElement("div");
      p.setAttribute("data-automation-widget", "wd-popup");
      const hits = ["English", "Hindi", "Spanish"].filter((s) => s.toLowerCase().includes(q));
      p.innerHTML = hits.map((h) => `<div role="option"><div data-automation-id="promptLeafNode" data-uxi-multiselect-id="${id}"><div data-automation-id="promptOption">${h}</div><div data-automation-id="checkboxPanel"></div></div></div>`).join("");
      p.querySelectorAll<HTMLElement>("[data-automation-id='promptLeafNode']").forEach((o) => o.addEventListener("click", () => {
        if (![...chosen.querySelectorAll("p")].some((x) => x.textContent === o.textContent)) chosen.insertAdjacentHTML("beforeend", pill(o.textContent!));
        input.value = "";
        popup()?.remove();
      }));
      doc.body.append(p);
    }, 100);
    input.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter") show(input.value.trim().toLowerCase()); });
    input.addEventListener("click", () => show(""));
    // Workday's charm takes its pill away.
    doc.addEventListener("click", (e) => { const t = e.target as HTMLElement; if (t.getAttribute?.("data-automation-id") === "DELETE_charm") t.closest("li")?.remove(); });
    return { doc, pills: () => Array.from(chosen.querySelectorAll("p")).map((p) => p.textContent), uid: () => discoverFields(doc).find((f) => f.kind === "multiselect")!.uid };
  }

  it("keeps every row the agent chose", async () => {
    const { doc, pills, uid } = page();
    const r = await applyAnswers(doc, uid(), ["English", "Hindi"]);
    expect(r.ok).toBe(true);
    expect(pills()).toEqual(["English", "Hindi"]);
  }, 30_000);

  it("(one at a time, each write cleared the last: only Hindi was left)", async () => {
    const { doc, pills, uid } = page();
    await applyAnswer(doc, uid(), "English");
    await applyAnswer(doc, uid(), "Hindi");
    expect(pills()).toEqual(["Hindi"]);
  }, 30_000);
});

describe("a list's exact row", () => {
  it("is chosen as written, whatever kind of question it is", async () => {
    const doc = dom(`<form><fieldset><legend>Please acknowledge the statement above</legend>
      <label><input type="radio" name="ack" value="a"> I agree</label><label><input type="radio" name="ack" value="b"> I acknowledge</label></fieldset></form>`);
    const f = discoverFields(doc).find((x) => x.kind === "radio")!;
    expect(await applyAnswers(doc, f.uid, ["I acknowledge"], undefined, "custom")).toMatchObject({ ok: true, shown: "I acknowledge" });
    expect((doc.querySelector("input[value=b]") as HTMLInputElement).checked).toBe(true);
  });
});

describe("number and date boxes", () => {
  it("types the number a figure means, not its first group of digits", () => {
    const f = { inputType: "number", maxLength: null } as unknown as Field;
    expect(coerceForInput(f, "150,000")).toBe("150000");
    expect(coerceForInput(f, "$1,200.50")).toBe("1200.50");
    expect(coerceForInput(f, "150k")).toBe("150000");
    expect(coerceForInput(f, "about 5")).toBe("5");
  });

  it("tells the agent what a box takes: its type, its hint, its format", async () => {
    const doc = dom(`<form><label for="y">Years of experience</label><input type="number" id="y" placeholder="e.g. 5">
      <label for="d">Desired start date</label><input type="date" id="d">
      <label for="u">Personal website</label><input type="url" id="u"></form>`);
    const r = await runAutofill({ doc, profile: { ...profile, extras: { ...profile.extras, yearsExperience: null } }, answers, company: "Acme", write: false });
    const by = (l: string) => r.items.find((i) => i.label === l);
    expect(by("Years of experience")).toMatchObject({ format: "number", inputType: "number", placeholder: "e.g. 5" });
    expect(by("Desired start date")).toMatchObject({ format: "date", inputType: "date" });
    expect(by("Personal website")).toMatchObject({ format: "url" });
  });

  it("writes a date in the box's own shape", async () => {
    const doc = dom(`<form><label for="d">Desired start date</label><input type="date" id="d"><label for="t">Available from</label><input type="text" id="t" placeholder="MM/DD/YYYY"></form>`);
    const [d, t] = discoverFields(doc);
    expect(await applyAnswer(doc, d.uid, "12/01/2026")).toMatchObject({ ok: true });
    expect((doc.getElementById("d") as HTMLInputElement).value).toBe("2026-12-01");
    expect(await applyAnswer(doc, t.uid, "2026-12-01")).toMatchObject({ ok: true });
    expect((doc.getElementById("t") as HTMLInputElement).value).toBe("12/01/2026");
  });

  it("writes a month and year, or a year, at that precision: no made-up day (review, 9 Nov 2026)", async () => {
    const doc = dom(`<form><label for="g">Graduation date</label><input type="text" id="g" placeholder="MM/YYYY" maxlength="7">
      <label for="y">Graduation date</label><input type="text" id="y" placeholder="YYYY" maxlength="4"></form>`);
    const [g, y] = discoverFields(doc);
    const box = (id: string) => (doc.getElementById(id) as HTMLInputElement).value;
    expect(await applyAnswer(doc, g.uid, "2020-05")).toMatchObject({ ok: true });
    expect(box("g")).toBe("05/2020");
    // A whole date given for a month-and-year box: still its month and year.
    expect(await applyAnswer(doc, g.uid, "2020-05-01")).toMatchObject({ ok: true });
    expect(box("g")).toBe("05/2020");
    expect(await applyAnswer(doc, y.uid, "2020")).toMatchObject({ ok: true });
    expect(box("y")).toBe("2020");
    expect(await applyAnswer(doc, y.uid, "2020-05-01")).toMatchObject({ ok: true });
    expect(box("y")).toBe("2020");
  });
});

describe("the buttons that move a form on", () => {
  it("knows more ways of saying Next, and says when Next is switched off", () => {
    expect(findAdvanceButton(dom(`<form><input name="a"><button type="button">Save &amp; Next</button></form>`))).toMatchObject({ kind: "next" });
    expect(findAdvanceButton(dom(`<form><input name="a"><button type="button">Continue to review</button></form>`))).toMatchObject({ kind: "next" });
    expect(findAdvanceButton(dom(`<form><input name="a"><button type="button">Review application</button></form>`))).toMatchObject({ kind: "next" });
    const off = findAdvanceButton(dom(`<form><input name="a"><button type="button" disabled>Next</button></form>`));
    expect(off).toMatchObject({ kind: "next", disabled: true });
    expect(advanceLabel(off!.el)).toBe("Next");
    expect(findAdvanceButton(dom(`<form><input name="a"><a href="#">Review</a></form>`))).toBeNull();
    expect(findAdvanceButton(dom(`<form><input name="a"><button type="button">Review</button></form>`))).toBeNull();
  });
});

describe("what a refused Workday step says about each field", () => {
  it("keeps the message with the field it names", () => {
    expect(refusedWith(["Error-Desired pay The number entered is too large."], ["Desired pay", "Phone"])).toEqual([{ label: "Desired pay", message: "The number entered is too large." }]);
    expect(refusedLabels(["Error-Desired pay The number entered is too large."], ["Desired pay"])).toEqual(["Desired pay"]);
  });
});

describe("memory for questions the record does not settle", () => {
  it("fills them only from the candidate's own saved answer, never one the agent wrote (review, 9 Nov 2026)", async () => {
    const q = "Have you ever been refused a bond by a previous employer?";
    const page = () => dom(`<form><label for="b">${q}</label><select id="b" required><option value="">Select…</option><option>Yes</option><option>No</option></select></form>`);
    const saved = (source: "user" | "ai_accepted") => [...answers, { id: "b1", question: q, normalized: normalizeQuestion(q, "Frost"), answer: "No", kind: "choice" as const, source }];
    const ai = await runAutofill({ doc: page(), profile, answers: saved("ai_accepted"), company: "Frost" });
    expect(ai.items[0]).toMatchObject({ status: "unanswered", reason: expect.stringContaining("bond") });
    const own = await runAutofill({ doc: page(), profile, answers: saved("user"), company: "Frost" });
    expect(own.items[0]).toMatchObject({ status: "filled", value: "No" });
  });
});
