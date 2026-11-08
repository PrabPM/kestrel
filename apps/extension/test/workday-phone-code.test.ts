import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import { discoverFields } from "../src/engine/discover";
import { writeChoice } from "../src/engine/drivers";
import { answers, profile } from "./profile";

/**
 * Workday sets Country Phone Code from the browser's locale: "India (+91)" for this candidate. Kestrel searched for
 * "United States", then read that pill as the form's pick and gave up: "1 required question needs you: Country Phone
 * Code" (Caris, Collectors Universe, Cohesity, 8 Nov 2026). The prompt here is the fixture's own markup, made to behave
 * as Workday's does: Enter searches, a row is chosen by a click and takes the pill's place, the pill's charm clears it.
 */
const AT = "https://cohesity.wd5.myworkdayjobs.com/en-US/Careers/job/X/Y_R1/apply/applyManually";
const CODES = ["India (+91)", "United Arab Emirates (+971)", "United Kingdom (+44)", "United States Minor Outlying Islands (+1)", "United States of America (+1)"];

function page(pill: string, clears = true) {
  const doc = new JSDOM(readFileSync(fileURLToPath(new URL("./fixtures/workday-my-information.html", import.meta.url)), "utf8"), { url: AT, pretendToBeVisual: true }).window.document;
  const input = doc.getElementById("phoneNumber--countryPhoneCode") as HTMLInputElement;
  const id = input.getAttribute("data-uxi-multiselect-id")!;
  const list = doc.querySelector(`[data-automation-id='selectedItemList'][data-uxi-multiselect-id='${id}']`)!;
  const template = list.querySelector("li")!.cloneNode(true) as HTMLElement;
  const choose = (label: string) => {
    const li = template.cloneNode(true) as HTMLElement;
    li.querySelector("p")!.textContent = label;
    li.querySelector("[data-automation-id='DELETE_charm']")!.addEventListener("click", () => { if (clears) li.remove(); });
    list.replaceChildren(li);
    doc.querySelector("[data-automation-widget='wd-popup']")?.remove();
    input.value = "";
  };
  choose(pill);
  input.addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key !== "Enter") return;
    const hits = CODES.filter((c) => c.toLowerCase().includes(input.value.trim().toLowerCase()));
    setTimeout(() => {
      const popup = doc.createElement("div");
      popup.setAttribute("data-automation-widget", "wd-popup");
      popup.innerHTML = hits.map((h) => `<div role="option"><div data-automation-id="promptLeafNode" data-uxi-multiselect-id="${id}"><div data-automation-id="promptOption">${h}</div></div></div>`).join("");
      popup.querySelectorAll<HTMLElement>("[data-automation-id='promptOption']").forEach((o) => o.addEventListener("click", () => choose(o.textContent!)));
      doc.body.append(popup);
    }, 200);
  });
  const pills = () => Array.from(list.querySelectorAll("[data-automation-id='selectedItem'] p")).map((p) => p.textContent);
  const field = () => discoverFields(doc).find((f) => f.label === "Country Phone Code")!;
  return { doc, pills, field };
}

describe("Workday's Country Phone Code, set by the site to another country", () => {
  it("replaces India (+91) with the United States of America (+1)", async () => {
    const { doc, pills } = page("India (+91)");
    const r = await runAutofill({ doc, root: doc.querySelector("[aria-labelledby='Phone-section']")!, profile, answers, company: "Cohesity" });
    expect(r.items.find((i) => i.label === "Country Phone Code")).toMatchObject({ status: "filled", value: "United States of America (+1)" });
    expect(pills()).toEqual(["United States of America (+1)"]);
  });

  it("does not keep another +1 country as the United States", async () => {
    const { pills, field } = page("United States Minor Outlying Islands (+1)");
    expect(await writeChoice(field(), "phone_country", "United States")).toMatchObject({ ok: true, shown: "United States of America (+1)" });
    expect(pills()).toEqual(["United States of America (+1)"]);
  });

  it("takes the new pick when the old pill will not clear", async () => {
    const { pills, field } = page("India (+91)", false);
    expect(await writeChoice(field(), "phone_country", "United States")).toMatchObject({ ok: true, shown: "United States of America (+1)" });
    expect(pills()).toEqual(["United States of America (+1)"]);
  });
});
