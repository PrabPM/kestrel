import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import { text } from "../src/engine/dom";
import { uploaded } from "../src/engine/drivers";
import { discoverFields } from "../src/engine/discover";
import { findAdvanceButton } from "../src/engine/advance";
import { answers, profile } from "./profile";

/**
 * SmartRecruiters' one-click form as read from the live page (Sportradar, 8 Nov 2026). A list row is a host element whose
 * words are its own light text, shown through a slot in a <div role="option"> inside its shadow root, with a second copy
 * in a hidden tooltip. The résumé box is <spl-dropzone>, whose file input sits at the top of its shadow root beside the
 * list of files it holds.
 */
const URL_ = "https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/8f4ad790";
const CITIES = ["San Francisco, CA, US", "San Fernando, CA, US", "Santa Fe, NM, US"];

function row(doc: Document, words: string): { host: HTMLElement; option: HTMLElement } {
  const host = doc.createElement("spl-select-option");
  host.textContent = words;
  host.attachShadow({ mode: "open" }).innerHTML = `<div role="option"><slot></slot><spl-tooltip role="tooltip" style="display:none"></spl-tooltip></div>`;
  host.shadowRoot!.querySelector("spl-tooltip")!.attachShadow({ mode: "open" }).innerHTML = `<span>${words}</span>`;
  return { host, option: host.shadowRoot!.querySelector<HTMLElement>("[role='option']")! };
}

function page(): Document {
  const doc = new JSDOM(`<!doctype html><title>Acme</title><body><form>
    <div><label for="fn">First name</label><input id="fn" name="firstName"></div>
    <div><label for="city" id="city-l">City</label>
      <input id="city" type="text" role="combobox" aria-autocomplete="list" aria-controls="city-list" aria-expanded="false" aria-labelledby="city-l" required>
      <div role="listbox" id="city-list" hidden></div></div>
    <section><h3>Resume <span>*</span></h3><spl-dropzone id="cv"></spl-dropzone></section>
  </form></body>`, { url: URL_, pretendToBeVisual: true }).window.document;
  const box = doc.getElementById("city") as HTMLInputElement;
  const list = doc.getElementById("city-list")!;
  const draw = () => {
    const typed = box.value.trim().toLowerCase();
    list.hidden = false;
    list.replaceChildren();
    for (const c of typed ? CITIES.filter((x) => x.toLowerCase().startsWith(typed)) : []) {
      const r = row(doc, c);
      r.option.addEventListener("click", () => { box.value = c; list.hidden = true; });
      list.append(r.host);
    }
  };
  box.addEventListener("input", draw);
  // The dropzone takes the file, lists it, and empties its input again.
  const root = doc.getElementById("cv")!.attachShadow({ mode: "open" });
  root.innerHTML = `<input type="file" id="spl-dropzone-file-input-1" accept=".pdf,.docx"><div><a>Choose a file</a> or drop it here</div><ul class="c-spl-file-list"></ul>`;
  const input = root.querySelector<HTMLInputElement>("input")!;
  input.addEventListener("change", () => {
    const f = input.files?.[0];
    if (!f) return;
    root.querySelector("ul")!.innerHTML = `<li><span class="c-spl-file-list-item-name">${f.name}</span></li>`;
    input.value = "";
  });
  return doc;
}

describe("SmartRecruiters' slotted rows and its own file box", () => {
  it("reads a row's words through its slot, once", () => {
    const doc = page();
    const r = row(doc, "Atlanta, GA, US");
    expect(text(r.option)).toBe("Atlanta, GA, US");
    expect(text(r.host)).toBe("Atlanta, GA, US");
  });

  it("chooses the city from them", async () => {
    const r = await runAutofill({ doc: page(), profile, answers, company: "Acme" });
    expect(r.items.find((i) => i.label === "City")).toMatchObject({ status: "filled", value: "San Francisco, CA, US" });
  });

  it("leaves the phone-country list's own search box out of the fields", () => {
    const doc = page();
    const host = doc.createElement("spl-select");
    doc.querySelector("form")!.append(host);
    host.attachShadow({ mode: "open" }).innerHTML = `<button type="button" role="combobox" aria-haspopup="listbox" aria-label="Country code">+ 1</button><spl-dropdown-search></spl-dropdown-search>`;
    host.shadowRoot!.querySelector("spl-dropdown-search")!.attachShadow({ mode: "open" }).innerHTML =
      `<input type="text" role="combobox" aria-haspopup="listbox" aria-autocomplete="list" aria-label="Search by country/region or code" placeholder="Search by country/region or code">`;
    const labels = discoverFields(doc).map((f) => f.label);
    expect(labels).toContain("City");
    expect(labels.some((l) => /search by country/i.test(l))).toBe(false);
  });

  it("finds its Next, a <spl-button> whose <button> is in its shadow root with the word slotted in", () => {
    const doc = page();
    const mk = (words: string, type: string) => {
      const host = doc.createElement("spl-button");
      host.setAttribute("type", type);
      host.textContent = words;
      host.attachShadow({ mode: "open" }).innerHTML = `<button type="button"><slot></slot></button>`;
      doc.querySelector("form")!.append(host);
      return host.shadowRoot!.querySelector("button")!;
    };
    mk("Add", "secondary");
    const next = mk("Next", "primary");
    const light = doc.createElement("button");
    light.type = "button";
    light.textContent = "Apply With Indeed";
    doc.body.prepend(light);
    expect(findAdvanceButton(doc)).toMatchObject({ el: next, kind: "next" });
  });

  it("sees the file its dropzone took, listed beside an input with no box around it", () => {
    // JSDOM has no DataTransfer, so the list is drawn as the dropzone draws it once it has the file.
    const doc = page();
    const root = doc.getElementById("cv")!.shadowRoot!;
    const input = root.querySelector<HTMLInputElement>("input")!;
    expect(uploaded(input, "Prabhjot_Ahluwalia_PM_Resume_US_Citizen.pdf")).toBe("");
    root.querySelector("ul")!.innerHTML = `<li><span class="c-spl-file-list-item-name">Prabhjot_Ahluwalia_PM_Resume_US_Citizen.pdf</span></li>`;
    expect(uploaded(input, "Prabhjot_Ahluwalia_PM_Resume_US_Citizen.pdf")).toBe("Prabhjot_Ahluwalia_PM_Resume_US_Citizen.pdf");
  });
});
