import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * Workday sets Country from the browser's locale (India, for this candidate) and draws Name, Address and Phone for that
 * country: "Local Given Name(s)", "Local Family Name", India's states. When Kestrel chooses the United States, Workday
 * draws them again a moment later, the new blocks beside the old ones for an instant. Guidewire's run filled the old
 * ones, reported both, and left Phone Device Type and Phone Number empty; GSK's State failed (8 Nov 2026).
 * Here: Workday's listbox buttons (a body-level popup of options), the sections drawn again 900 ms after the country
 * changes (or later than Kestrel waits for it), the old ones removed 300 ms after that.
 */
const STATES: Record<string, string[]> = { IN: ["Delhi", "Karnataka"], US: ["California", "Georgia"] };

function sections(c: "IN" | "US", n: number): string {
  const text = (id: string, label: string) => `<div data-automation-id="formField-${id}"><label for="${id}-${n}"><span>${label}<abbr aria-hidden="true">*</abbr></span></label><input type="text" id="${id}-${n}" name="${id}" aria-required="true" value=""></div>`;
  const list = (id: string, label: string, options: string[]) => `<div data-automation-id="formField-${id}"><label for="${id}-${n}"><span>${label}<abbr aria-hidden="true">*</abbr></span></label><button type="button" aria-haspopup="listbox" id="${id}-${n}" name="${id}" aria-label="${label} Select One Required" data-options='${JSON.stringify(options)}'>Select One</button></div>`;
  return `<div class="drawn" data-country="${c}">
    <div role="group" aria-labelledby="Legal-Name-section-${n}"><h4 id="Legal-Name-section-${n}">Legal Name</h4>
      ${text("legalName--firstName", "First Name")}${text("legalName--lastName", "Last Name")}
      ${c === "IN" ? text("legalName--firstNameLocal", "Local Given Name(s)") + text("legalName--lastNameLocal", "Local Family Name") : ""}
    </div>
    <div role="group" aria-labelledby="Address-section-${n}"><h4 id="Address-section-${n}">Address</h4>
      ${text("addressLine1", "Address Line 1")}${text("city", "City")}${list("countryRegion", "State", STATES[c])}${text("postalCode", "Postal Code")}
    </div>
    <div role="group" aria-labelledby="Phone-section-${n}"><h4 id="Phone-section-${n}">Phone</h4>
      ${list("phoneType", "Phone Device Type", ["Home", "Mobile"])}${text("phoneNumber", "Phone Number")}
    </div></div>`;
}

function page(redraw = 900) {
  const doc = new JSDOM(`<!doctype html><title>Guidewire</title><body>
    <div data-automation-id="progressBarActiveStep"><label>current step 1 of 5</label><label>My Information</label></div>
    <div data-automation-id="applyFlowMyInfoPage">
      <div role="group" aria-labelledby="country-section"><div data-automation-id="formField-country">
        <label for="country--country"><span>Country<abbr aria-hidden="true">*</abbr></span></label>
        <button type="button" aria-haspopup="listbox" id="country--country" name="country" aria-label="Country India Required" data-options='["India","United States of America"]'>India</button>
      </div></div>
      <div id="sections">${sections("IN", 1)}</div>
    </div>
    <div data-automation-id="pageFooter"><button data-automation-id="pageFooterNextButton">Save and Continue</button></div>
  </body>`, { url: "https://guidewire.wd5.myworkdayjobs.com/en-US/external/job/X/apply/applyManually", pretendToBeVisual: true }).window.document;
  const popup = () => doc.querySelector("[data-automation-widget='wd-popup']");
  let drawn = 1;
  doc.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const btn = t.closest<HTMLButtonElement>("button[aria-haspopup='listbox']");
    if (btn) {
      popup()?.remove();
      const p = doc.createElement("div");
      p.setAttribute("data-automation-widget", "wd-popup");
      const ul = doc.createElement("ul");
      ul.setAttribute("role", "listbox");
      for (const o of JSON.parse(btn.dataset.options!) as string[]) {
        const li = doc.createElement("li");
        li.setAttribute("role", "option");
        li.textContent = o;
        li.addEventListener("click", () => {
          btn.textContent = o;
          btn.setAttribute("aria-label", `${btn.getAttribute("aria-label")!.split(" ")[0]} ${o}`);
          p.remove();
          if (btn.id !== "country--country") return;
          const c = o === "India" ? "IN" : "US";
          // Drawn again for the new country: the new blocks first, the old ones a moment later.
          setTimeout(() => {
            const old = Array.from(doc.querySelectorAll(".drawn"));
            doc.getElementById("sections")!.insertAdjacentHTML("beforeend", sections(c, ++drawn));
            setTimeout(() => old.forEach((x) => x.remove()), 300);
          }, redraw);
        });
        ul.append(li);
      }
      p.append(ul);
      doc.body.append(p);
    } else if (popup() && !popup()!.contains(t)) popup()!.remove();
  });
  const value = (id: string) => (doc.querySelector<HTMLInputElement>(`.drawn [name='${id}']`)?.value ?? "");
  const shown = (id: string) => (doc.querySelector<HTMLElement>(`.drawn button[name='${id}']`)?.textContent ?? "");
  return { doc, value, shown };
}

describe("Workday drawing Name, Address and Phone again when Kestrel changes the country", () => {
  it.each([["soon after", 900], ["after the rest of the step was filled", 3200]])("fills the fields drawn for the United States and reports only those, drawn %s", async (_when, redraw) => {
    const { doc, value, shown } = page(redraw);
    const r = await runAutofill({ doc, profile, answers, company: "Guidewire" });
    expect(doc.querySelectorAll(".drawn")).toHaveLength(1);
    expect(doc.querySelector(".drawn")!.getAttribute("data-country")).toBe("US");
    expect(doc.getElementById("country--country")!.textContent).toBe("United States of America");
    expect(value("legalName--firstName")).toBe("Maya");
    expect(value("legalName--lastName")).toBe("Raman");
    expect(value("addressLine1")).toBe("500 Example Street");
    expect(value("city")).toBe("San Francisco");
    expect(shown("countryRegion")).toBe("California");
    expect(value("postalCode")).toBe("94107");
    expect(shown("phoneType")).toBe("Mobile");
    expect(value("phoneNumber").replace(/\D/g, "")).toContain("4155550134");
    // Nothing reported for the fields India's layout had, nor twice for a field drawn twice.
    expect(r.items.some((i) => /^Local /.test(i.label))).toBe(false);
    const labels = r.items.map((i) => i.label);
    expect(labels.filter((l) => l === "First Name")).toHaveLength(1);
    expect(labels.filter((l) => l === "Phone Device Type")).toHaveLength(1);
    // Every item names a field that is on the page, so an answer given later (the agent's) can reach it.
    for (const i of r.items) expect(doc.querySelector(`[data-kestrel-id='${i.uid}']`)?.isConnected).toBe(true);
    expect(r.items.filter((i) => i.required && i.status !== "filled" && i.status !== "kept")).toEqual([]);
  }, 60_000);
});
