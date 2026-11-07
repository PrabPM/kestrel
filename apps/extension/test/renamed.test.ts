import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { discoverFields } from "../src/engine/discover";
import { prepareWorkday } from "../src/engine/workday";
import { profile } from "./profile";

/** NCR Voyix's tenant calls Work Experience "Where have you worked?" and Education "Schools Attended". */
function tenant() {
  const doc = new JSDOM(`<!doctype html><body>
    <div role="group" aria-labelledby="Where-have-you-worked?-section"><h4 id="Where-have-you-worked?-section">Where have you worked?</h4>
      <div class="blocks"></div><button type="button" data-automation-id="add-button">Add</button></div>
    <div role="group" aria-labelledby="Schools-Attended-section"><h4 id="Schools-Attended-section">Schools Attended</h4>
      <div class="blocks"></div><button type="button" data-automation-id="add-button">Add</button></div>
    <div role="group" aria-labelledby="Fluent-Languages-section"><h4 id="Fluent-Languages-section">Fluent Languages</h4>
      <div class="blocks"></div><button type="button" data-automation-id="add-button">Add</button></div>
  </body>`, { url: "https://ncr.wd1.myworkdayjobs.com/en-US/ext_us/apply", pretendToBeVisual: true }).window.document;
  let n = 7;
  for (const g of Array.from(doc.querySelectorAll<HTMLElement>("[role=group]"))) {
    const name = (g.getAttribute("aria-labelledby") || "").replace(/-section$/, "");
    const prefix = /worked/.test(name) ? "workExperience" : /Schools/.test(name) ? "education" : "language";
    g.querySelector("button")!.addEventListener("click", () => {
      const k = g.querySelectorAll("[role=group]").length + 1;
      const id = `${prefix}-${n++}`;
      g.querySelector(".blocks")!.insertAdjacentHTML("beforeend", `<div role="group" aria-labelledby="${name}-${k}-panel"><h5 id="${name}-${k}-panel">${g.querySelector("h4")!.textContent} ${k}</h5>
        <div data-automation-id="formField-title"><label for="${id}--title">${prefix === "education" ? "School or University" : "Job Title"}</label><input id="${id}--title" type="text"></div></div>`);
    });
  }
  return doc;
}

describe("Workday tenants that rename their repeating sections", () => {
  it("opens one block per job and per school, and none for languages", async () => {
    const doc = tenant();
    await prepareWorkday(doc, profile);
    const blocks = (h: string) => doc.querySelectorAll(`[aria-labelledby="${h}"] [role=group]`).length;
    expect(blocks("Where-have-you-worked?-section")).toBe(Math.min(profile.experience.length, 5));
    expect(blocks("Schools-Attended-section")).toBe(Math.min(profile.education.length, 3));
    expect(blocks("Fluent-Languages-section")).toBe(0);
  });

  it("reads each renamed block as the job or school it holds", async () => {
    const doc = tenant();
    await prepareWorkday(doc, profile);
    const fields = discoverFields(doc);
    const job2 = fields.filter((f) => f.label === "Job Title")[1];
    expect(job2.section).toMatchObject({ kind: "experience", index: 1 });
    expect(fields.find((f) => f.label === "School or University")?.section).toMatchObject({ kind: "education", index: 0 });
  });

  it("does not read a long question that mentions employment as a work-experience block", () => {
    const doc = new JSDOM(`<!doctype html><body><fieldset role="group"><legend>Are you subject to a non-compete agreement, a non-solicitation agreement, or any other potential restriction to your employment? Failure to advise the Company may result in revocation of an offer.</legend>
      <button type="button" aria-haspopup="listbox" id="q1">Select One</button></fieldset></body>`, { url: "https://ncr.wd1.myworkdayjobs.com/x", pretendToBeVisual: true }).window.document;
    expect(discoverFields(doc)[0].section).toBeNull();
  });
});
