import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { discoverFields } from "../src/engine/discover";
import { classifyField } from "@kestrel/shared";

/** SmartRecruiters' one-click form (Versant, 30 Oct 2026): two <spl-dropzone> components whose file inputs say only "Choose a file". */
function smartRecruiters() {
  const dom = new JSDOM(`<!doctype html><body><form>
    <section><h2>Easy Apply</h2><p>Choose an option to autocomplete your application.</p><spl-dropzone id="a"></spl-dropzone></section>
    <section><h3>Resume <span>*</span></h3><spl-dropzone id="b"></spl-dropzone></section>
  </form></body>`, { url: "https://jobs.smartrecruiters.com/oneclick-ui/company/Versant3/publication/x", pretendToBeVisual: true });
  const doc = dom.window.document;
  for (const id of ["a", "b"]) {
    const root = doc.getElementById(id)!.attachShadow({ mode: "open" });
    root.innerHTML = `<div><a>Choose a file</a> or drop it here<input type="file" id="spl-dropzone-file-input-${id}" hidden></div>`;
  }
  return doc;
}

describe("an upload inside a web component", () => {
  it("is named after the section it sits in, so the resume goes to the Resume one", () => {
    const files = discoverFields(smartRecruiters()).filter((f) => f.kind === "file");
    expect(files.map((f) => f.label).sort()).toEqual(["Easy Apply", "Resume"]);
    const keys = files.map((f) => `${f.label}:${classifyField({ label: f.label, type: "file" }).key}`).sort();
    expect(keys).toEqual(["Easy Apply:custom", "Resume:resume"]);
  });
});
