import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import { discoverFields } from "../src/engine/discover";
import { writeChoice } from "../src/engine/drivers";
import { answers, profile } from "./profile";

/**
 * Workday's "How Did You Hear About Us?" is a list with branches: its first level is "Campus", "Company Website",
 * "Job Board"…, and the answer sits a level down ("Job Board" › "LinkedIn"). Myhrabc stopped on it with "Could not
 * select the option", Westlake with nothing chosen (8 Nov 2026). The prompt here is the fixture's own field, made to
 * behave as live tenants are recorded to (Adobe, Blue Origin): a row is menuItem › promptLeafNode › promptOption, a
 * branch has a chevron and no radio, its rows are fetched and drawn in place of the first level under a Back button,
 * a leaf has a radio, and choosing one draws a pill and closes the list. Escape does not close it; a click outside does.
 */
const AT = "https://myhrabc.wd5.myworkdayjobs.com/en-US/Global/job/X/Y_R1/apply/applyManually";
type Row = { label: string; rows?: Row[]; chevron?: boolean };

interface Options {
  /** What Enter on a typed word shows: matching leaves from every level, matching first-level rows (inert), or nothing. */
  search?: "leaves" | "first" | "none";
  /** A click on a leaf's name is swallowed: only the row itself takes it. */
  nameSwallows?: boolean;
}

function page(catalog: Row[], o: Options = {}) {
  const doc = new JSDOM(readFileSync(fileURLToPath(new URL("./fixtures/workday-my-information.html", import.meta.url)), "utf8"), { url: AT, pretendToBeVisual: true }).window.document;
  const input = doc.getElementById("source--source") as HTMLInputElement;
  const id = input.getAttribute("data-uxi-multiselect-id")!;
  const box = doc.getElementById(id)!;
  const chosen = doc.createElement("ul");
  chosen.setAttribute("role", "listbox");
  chosen.setAttribute("data-automation-id", "selectedItemList");
  chosen.setAttribute("data-uxi-multiselect-id", id);
  box.querySelector("[data-automation-id='multiselectInputContainer']")!.append(chosen);
  const opened: string[] = [];
  const committed: string[] = [];
  const el = (tag: string, attrs: Record<string, string>, text = "") => {
    const e = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text) e.textContent = text;
    return e;
  };
  const popup = () => doc.querySelector<HTMLElement>("[data-automation-widget='wd-popup']");
  const close = () => popup()?.remove();
  const commit = (label: string) => {
    committed.push(label);
    const li = el("li", { role: "presentation", "data-automation-id": "menuItem", "data-uxi-widget-type": "selectinputlistitem", "data-uxi-multiselect-id": id });
    const pill = el("div", { role: "option", "data-automation-id": "selectedItem" });
    const charm = el("div", { "data-automation-id": "DELETE_charm" });
    charm.addEventListener("click", () => li.remove());
    pill.append(charm, el("p", { "data-automation-id": "promptOption", "data-automation-label": label }, label));
    li.append(pill);
    chosen.replaceChildren(li);
    input.value = "";
    close();
  };
  const row = (r: Row, inert = false) => {
    const item = el("div", { role: "option", "data-automation-id": "menuItem", "aria-selected": "false" });
    const leaf = el("div", { "data-automation-id": "promptLeafNode", "data-uxi-multiselect-id": id });
    const name = el("div", { "data-automation-id": "promptOption", "data-automation-label": r.label }, r.label);
    leaf.append(name);
    if (r.rows && r.chevron !== false) leaf.append(el("span", { class: "wd-icon-chevron-right wd-icon" }));
    if (!r.rows) leaf.append(el("div", { "data-automation-id": "radioBtn" }));
    if (!r.rows && o.nameSwallows) name.addEventListener("click", (e) => e.stopPropagation());
    item.addEventListener("click", () => item.setAttribute("aria-selected", "true")); // a highlight, not a choice
    if (!inert) leaf.addEventListener("click", () => (r.rows ? branch(r) : commit(r.label)));
    item.append(leaf);
    return item;
  };
  const paint = (rows: Row[], back?: string, inert = false) => {
    let p = popup();
    if (!p) { p = el("div", { "data-automation-widget": "wd-popup" }); p.append(el("div", { role: "listbox" })); doc.body.append(p); }
    const list = p.querySelector("[role='listbox']")!;
    list.replaceChildren();
    if (back) { const b = el("button", { type: "button", "data-automation-id": "backButton" }, back); b.addEventListener("click", () => paint(catalog)); list.append(b); }
    if (!rows.length) list.append(el("div", { "data-automation-id": "noItems" }, "No Items."));
    for (const r of rows) list.append(row(r, inert && !!r.rows));
  };
  // A branch's rows come from the server: the first level goes, and its rows arrive a moment later.
  const branch = (r: Row) => { opened.push(r.label); popup()!.querySelector("[role='listbox']")!.replaceChildren(); setTimeout(() => paint(r.rows!, r.label), 400); };
  const leaves = (rows: Row[]): Row[] => rows.flatMap((r) => (r.rows ? leaves(r.rows) : [r]));
  input.addEventListener("click", () => { if (!popup()) paint(catalog); });
  input.addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key !== "Enter") return;
    const q = input.value.trim().toLowerCase();
    if (!q) return;
    setTimeout(() => {
      const pool = o.search === "leaves" ? leaves(catalog) : o.search === "first" ? catalog : [];
      paint(pool.filter((r) => r.label.toLowerCase().includes(q)), undefined, true);
    }, 200);
  });
  doc.addEventListener("click", (e) => { const t = e.target as Node; if (popup() && !popup()!.contains(t) && !box.contains(t)) close(); });
  const field = () => discoverFields(doc).find((f) => f.label === "How Did You Hear About Us?")!;
  const pills = () => Array.from(chosen.querySelectorAll("[data-automation-id='selectedItem'] p")).map((p) => p.textContent);
  return { doc, field, pills, opened, committed, popup };
}

/** Myhrabc's list as far as the run saw it ("Campus", "Company Website"), with the branches such lists have below. */
const MYHRABC: Row[] = [
  { label: "Campus", rows: [{ label: "Career Fair" }, { label: "On-Campus Event" }] },
  { label: "Company Website", rows: [{ label: "Cencora.com" }] },
  { label: "Job Board", rows: [{ label: "Indeed" }, { label: "LinkedIn" }, { label: "Glassdoor" }] },
  { label: "Social Media", rows: [{ label: "Facebook" }, { label: "LinkedIn" }] },
  { label: "Other", rows: [{ label: "Other" }] },
];
const LINKEDIN = "LinkedIn"; // the owner's profile.extras.howHeard

describe("Workday's How Did You Hear About Us?, a list with branches", () => {
  it("takes LinkedIn when the search finds it, though a click on its name is swallowed", async () => {
    const { field, pills, committed } = page(MYHRABC, { search: "leaves", nameSwallows: true });
    expect(await writeChoice(field(), "how_heard", LINKEDIN)).toMatchObject({ ok: true, shown: "LinkedIn" });
    expect(committed).toEqual(["LinkedIn"]);
    expect(pills()).toEqual(["LinkedIn"]);
  }, 30_000);

  it("finds LinkedIn under Job Board when the search does not reach a second level, and does not settle for Other", async () => {
    const { field, pills, committed, opened, popup } = page(MYHRABC, { search: "none", nameSwallows: true });
    expect(await writeChoice(field(), "how_heard", LINKEDIN)).toMatchObject({ ok: true, shown: "LinkedIn" });
    expect(opened).toEqual(["Job Board"]);
    expect(committed).toEqual(["LinkedIn"]);
    expect(pills()).toEqual(["LinkedIn"]);
    expect(popup()).toBeNull();
  }, 30_000);

  it("walks the list when the search lists a branch that will not open from there", async () => {
    // A saved answer that names a first-level branch (the memory path the Myhrabc run took): the old writer clicked the
    // search result, nothing happened, and it stopped with "Could not select the option".
    const { field, pills, opened } = page(MYHRABC, { search: "first", nameSwallows: true });
    expect(await writeChoice(field(), "custom", "Company Website")).toMatchObject({ ok: true, shown: "Cencora.com" });
    expect(opened).toEqual(["Company Website"]);
    expect(pills()).toEqual(["Cencora.com"]);
  }, 40_000);

  it("opens a branch with no chevron when its name says it holds job sites (Blue Origin's Job Sites)", async () => {
    const blue: Row[] = [
      { label: "Career Websites", rows: [{ label: "Blue Origin Website" }] },
      { label: "College/University", rows: [{ label: "Career Fair" }] },
      { label: "Job Sites", chevron: false, rows: [{ label: "LinkedIn" }, { label: "Indeed" }] },
      { label: "Other", chevron: false, rows: [{ label: "Other" }] },
    ];
    const { field, pills, opened } = page(blue, { search: "none" });
    expect(await writeChoice(field(), "how_heard", LINKEDIN)).toMatchObject({ ok: true, shown: "LinkedIn" });
    expect(opened).toEqual(["Job Sites"]);
    expect(pills()).toEqual(["LinkedIn"]);
  }, 30_000);

  it("says Other when no branch has LinkedIn and the list offers Other", async () => {
    const list: Row[] = [
      { label: "Campus", rows: [{ label: "Career Fair" }] },
      { label: "Job Board", rows: [{ label: "Indeed" }] },
      { label: "Other", rows: [{ label: "Other" }] },
    ];
    const { field, pills, committed } = page(list, { search: "none" });
    expect(await writeChoice(field(), "how_heard", LINKEDIN)).toMatchObject({ ok: true, shown: "Other" });
    expect(committed).toEqual(["Other"]);
    expect(pills()).toEqual(["Other"]);
  }, 30_000);

  it("leaves the field empty, and the list shut, when nothing says LinkedIn or Other", async () => {
    const list: Row[] = [
      { label: "Campus", rows: [{ label: "Career Fair" }] },
      { label: "Job Board", rows: [{ label: "Indeed" }] },
    ];
    const { field, pills, committed, popup } = page(list, { search: "none" });
    const r = await writeChoice(field(), "how_heard", LINKEDIN);
    expect(r).toMatchObject({ ok: false, noMatch: true });
    expect(committed).toEqual([]);
    expect(pills()).toEqual([]);
    expect(popup()).toBeNull();
  }, 30_000);

  it("still follows the branch a saved answer names (NVIDIA's Website › NVIDIA.COM)", async () => {
    const nvidia: Row[] = [
      { label: "Job Board", rows: [{ label: "Indeed" }] },
      { label: "Website", rows: [{ label: "NVIDIA.COM" }] },
    ];
    const { field, pills } = page(nvidia, { search: "none" });
    expect(await writeChoice(field(), "how_heard", "Company careers page")).toMatchObject({ ok: true, shown: "NVIDIA.COM" });
    expect(pills()).toEqual(["NVIDIA.COM"]);
  }, 30_000);

  it("fills the question in a whole run of the step", async () => {
    const { doc, pills } = page(MYHRABC, { search: "none", nameSwallows: true });
    const owner = { ...profile, extras: { ...profile.extras, howHeard: LINKEDIN } };
    const r = await runAutofill({ doc, root: doc.querySelector("[aria-labelledby='source-section']")!, profile: owner, answers, company: "Myhrabc" });
    expect(r.items.find((i) => i.key === "how_heard")).toMatchObject({ status: "filled", value: "LinkedIn" });
    expect(pills()).toEqual(["LinkedIn"]);
  }, 60_000);
});
