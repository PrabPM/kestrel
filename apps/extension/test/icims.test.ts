import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill, type FillReport, type ReportItem } from "../src/engine";
import { NOT_HERE, accountStep, isCandidatePage, readAccountPage, type Credentials, type StepOptions } from "../src/engine/account";
import { findAdvanceButton } from "../src/engine/advance";
import { discoverFields } from "../src/engine/discover";
import { UI_ATTR } from "../src/engine/dom";
import { readValue } from "../src/engine/drivers";
import { detectGate } from "../src/engine/gate";
import { framesAtWork, icimsShell } from "../src/engine/sites";
import { answers, profile } from "./profile";

/**
 * iCIMS, end to end (8 Nov 2026: none of ten iCIMS runs was submitted). The made-up details below belong to no one.
 */
const gate = (name: string, url: string) =>
  new JSDOM(readFileSync(fileURLToPath(new URL(`./fixtures/gates/${name}.html`, import.meta.url)), "utf8"), { url, pretendToBeVisual: true }).window.document;
const creds: Credentials = { email: "maya.raman@example.com", username: "mayaraman", password: "", firstName: "Maya", lastName: "Raman", phone: "+1 415-555-0134", country: "United States" };
const fresh = (over: Partial<StepOptions> = {}): StepOptions => ({ mayAgree: true, tried: {}, known: false, ...over });
function presses(doc: Document): string[] {
  const out: string[] = [];
  doc.addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    if (el.tagName !== "INPUT" && el.tagName !== "BUTTON") return;
    out.push(el.id || (el.textContent || "").trim());
    e.preventDefault();
  }, true);
  return out;
}

describe("iCIMS's email step with a phone and its country code (Navitus)", () => {
  const url = "https://careers-navitus.icims.com/jobs/6962/platform-product-manager/login?in_iframe=1";
  /** What the page's own script (portal/login.js) does when a row is clicked: keep its code in the hidden box, show its name. */
  const script = (doc: Document) => doc.querySelectorAll<HTMLElement>(".dropdown-result").forEach((row) => row.addEventListener("click", () => {
    (doc.getElementById("selectedCountryCode") as HTMLInputElement).value = row.getAttribute("value") ?? "";
    doc.querySelector(".dropdown-text")!.textContent = row.textContent;
  }));

  it("chooses the candidate's country code before the number, and gives the number without it", async () => {
    const doc = gate("icims-email-phone", url);
    script(doc);
    const pressed = presses(doc);
    expect(detectGate(doc, "icims")?.kind).toBe("email");
    const page = readAccountPage(doc, "icims")!;
    expect(page.mode).toBe("email");
    // The number box, not the list's search box (labelled "Phone Country Code").
    expect(page.phone?.id).toBe("phoneNumber");
    expect(page.phoneCode?.id).toBe("selectedCountryCode");
    expect(await accountStep(page, creds, fresh())).toEqual({ ok: true, did: "gave_email" });
    expect((doc.getElementById("selectedCountryCode") as HTMLInputElement).value).toBe("US"); // not the Minor Outlying Islands, also +1
    expect(doc.querySelector(".dropdown-text")!.textContent!.trim()).toBe("(+1) United States");
    expect((doc.getElementById("phoneNumber") as HTMLInputElement).value).toBe("415-555-0134");
    expect((doc.getElementById("email") as HTMLInputElement).value).toBe(creds.email);
    expect(pressed).toEqual(["enterEmailSubmitButton"]);
  });

  it("keeps the code even where the page's script did not take the click", async () => {
    const doc = gate("icims-email-phone", url);
    presses(doc);
    const page = readAccountPage(doc, "icims")!;
    expect(await accountStep(page, { ...creds, phone: "4155550134" }, fresh())).toEqual({ ok: true, did: "gave_email" });
    expect((doc.getElementById("selectedCountryCode") as HTMLInputElement).value).toBe("US");
    expect((doc.getElementById("phoneNumber") as HTMLInputElement).value).toBe("4155550134");
  });

  it("leaves the number out rather than send it without a code it could not set", async () => {
    const doc = gate("icims-email-phone", url);
    presses(doc);
    const page = readAccountPage(doc, "icims")!;
    expect(await accountStep(page, { ...creds, country: "" }, fresh())).toEqual({ ok: true, did: "gave_email" });
    expect((doc.getElementById("selectedCountryCode") as HTMLInputElement).value).toBe("");
    expect((doc.getElementById("phoneNumber") as HTMLInputElement).value).toBe("");
  });

  it("reads the page's refusal of the number as the email step's error", () => {
    const doc = gate("icims-email-phone", url);
    const box = doc.getElementById("iCIMS_ErrorMessage_login")!;
    box.classList.remove("NoDisplay");
    box.textContent = "Invalid phone number. Verify the phone country code and number.";
    expect(readAccountPage(doc, "icims")!.error).toMatch(/Invalid phone number/);
  });
});

/**
 * iCIMS's dropdown, as its script (script/common/icimsDropdown.js) behaves: a mousedown on the link opens it and loads the
 * first page of rows (from the server, a moment later), with the list's own "— Make a Selection —" row first; typing in its
 * search box asks again half a second after the last key; a click on a row writes the hidden <select> and the shown text,
 * then shuts the list; a mousedown anywhere else shuts it.
 */
function icimsDropdown(doc: Document, id: string, rowsFor: (typed: string, parent: string) => string[], ajax = true): void {
  const select = doc.getElementById(id) as HTMLSelectElement;
  const fake = doc.getElementById(`${id}_icimsDropdown`)!;
  const ctnr = doc.getElementById(`${fake.id}_ctnr`)!;
  const search = ctnr.querySelector<HTMLInputElement>("input.dropdown-search")!;
  const ul = doc.getElementById(`${id}_dropdown-results`)!;
  const parentOf = () => { const p = select.getAttribute("data-ddd-parent-link"); return p ? (doc.getElementById(p) as HTMLSelectElement).value : ""; };
  let open = false;
  let typed = "";
  const load = (q: string) => setTimeout(() => {
    const rows = rowsFor(q, parentOf()).slice(0, 25);
    ul.innerHTML = `<li class="dropdown-result result-selectable" role="option" dropdown-index="-1">— Make a Selection —</li>`
      + rows.map((t, i) => `<li class="dropdown-result result-selectable" role="option" dropdown-index="${i}" id="result-selectable_${id}_${i}" title="${t}">${t}</li>`).join("");
  }, 200);
  const shut = () => { open = false; ctnr.classList.add("dropdown-invisible"); fake.setAttribute("aria-expanded", "false"); };
  doc.addEventListener("mousedown", (e) => {
    const t = e.target as Node;
    if (fake.contains(t)) {
      if (open) return shut();
      open = true;
      ctnr.classList.remove("dropdown-invisible");
      fake.setAttribute("aria-expanded", "true");
      load(search.value);
    } else if (open && !ctnr.contains(t)) shut();
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  search.addEventListener("keyup", () => {
    if (search.value === typed) return;
    typed = search.value;
    clearTimeout(timer);
    timer = setTimeout(() => load(typed), 500);
  });
  ul.addEventListener("click", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("li.result-selectable");
    if (!row) return;
    const label = row.textContent!.trim();
    if (ajax) { select.innerHTML = ""; select.add(new (doc.defaultView as unknown as typeof globalThis).Option(label, label, true, true)); }
    else select.selectedIndex = Array.from(select.options).findIndex((o) => o.text === label);
    fake.querySelector(".dropdown-text")!.textContent = label;
    shut();
    select.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).Event("change", { bubbles: true }));
  });
}

const COUNTRIES = ["Afghanistan", "Åland Islands", "Albania", "Algeria", "American Samoa", "Andorra", "Angola", "Anguilla", "Antarctica", "Antigua And Barbuda", "Argentina", "Armenia", "Aruba", "Australia", "Austria", "Azerbaijan", "Bahamas", "Bahrain", "Bangladesh", "Barbados", "Belarus", "Belgium", "Belize", "Benin", "Bermuda", "Bhutan", "Canada", "India", "United Kingdom", "United States", "United States Minor Outlying Islands"];
const STATES: Record<string, string[]> = { "United States": ["Alabama", "Alaska", "Arizona", "California", "Georgia", "New York"] };

function profilePage(): Document {
  const doc = new JSDOM(readFileSync(fileURLToPath(new URL("./fixtures/icims-profile.html", import.meta.url)), "utf8"), { url: "https://uscareers-idemia.icims.com/jobs/8722/product-manager-iii/candidate?in_iframe=1", pretendToBeVisual: true }).window.document;
  const contains = (all: string[]) => (q: string) => all.filter((c) => c.toLowerCase().includes(q.trim().toLowerCase()));
  icimsDropdown(doc, "-1_PersonProfileFields.AddressCountry", (q) => contains(COUNTRIES)(q));
  icimsDropdown(doc, "-1_PersonProfileFields.AddressState", (q, country) => contains(STATES[country] ?? [])(q));
  const levels = Array.from((doc.getElementById("PersonProfileFields.EducationLevel") as HTMLSelectElement).options).slice(1).map((o) => o.text);
  icimsDropdown(doc, "PersonProfileFields.EducationLevel", (q) => contains(levels)(q), false);
  return doc;
}
const item = (r: FillReport, label: RegExp): ReportItem => {
  const it = r.items.find((i) => label.test(i.label));
  if (!it) throw new Error(`no field matching ${label}; have: ${r.items.map((i) => i.label).join(" | ")}`);
  return it;
};

describe("iCIMS's candidate profile (IDEMIA, Intercontinental Exchange)", () => {
  it("does not take an empty list's “— Make a Selection —” for an answer", () => {
    const doc = profilePage();
    const fields = discoverFields(doc);
    const level = fields.find((f) => /Highest Level/.test(f.label))!;
    expect(level.kind).toBe("listbox_button");
    expect(readValue(level)).toBe("");
    // The rows of a list kept whole in its <select> are known before it opens.
    expect(level.options).toContain("Master's Degree");
    // The lists' search boxes are part of them, not questions of their own.
    expect(fields.some((f) => /Type to Search/.test(f.label))).toBe(false);
  });

  it("opens iCIMS's own lists, searches the long ones, and chooses the candidate's rows", async () => {
    const doc = profilePage();
    const r = await runAutofill({ doc, profile, answers, company: "IDEMIA" });
    expect(item(r, /^Country$/)).toMatchObject({ key: "country", status: "filled", value: "United States" });
    expect((doc.getElementById("-1_PersonProfileFields.AddressCountry") as HTMLSelectElement).value).toBe("United States");
    expect(item(r, /^State\/Province$/)).toMatchObject({ key: "state", status: "filled", value: "California" });
    expect(item(r, /^Highest Level of Education$/).status).toBe("filled");
    expect((doc.getElementById("PersonProfileFields.EducationLevel") as HTMLSelectElement).value).toBe("3");
    // No list is left open over the form.
    expect(doc.querySelectorAll(".dropdown-container:not(.dropdown-invisible)").length).toBe(0);
  });

  it("gives the email for the profile's Login, the name the email step took", async () => {
    const doc = profilePage();
    const r = await runAutofill({ doc, profile, answers, company: "IDEMIA" });
    expect(item(r, /^Login$/)).toMatchObject({ key: "email", status: "filled", value: profile.basics.email });
  });

  it("moves on with Submit Profile: a step, not the application's submit", () => {
    const doc = profilePage();
    const btn = findAdvanceButton(doc);
    expect(btn).toMatchObject({ kind: "next" });
    expect((btn!.el as HTMLInputElement).value).toBe("Submit Profile");
  });
});

describe("the employer's page around iCIMS's frame (CAPTRUST, FUJIFILM, URBN, H&R Block)", () => {
  const shell = () => new JSDOM(readFileSync(fileURLToPath(new URL("./fixtures/icims-shell.html", import.meta.url)), "utf8"), { url: "https://careers-captrust.icims.com/jobs/2450/senior-d365-finance-%26-operations-product-manager%c2%a0/job", pretendToBeVisual: true }).window.document;

  it("is known as the frame's shell, so its own hidden contact form is never taken for the application", () => {
    const doc = shell();
    expect(icimsShell(doc)).toBe(true);
    // What Autopilot met there: a name-and-email form with no button it knows, so "Filled. Review it and submit" with nothing in it.
    expect(doc.querySelectorAll("form#gform_3 input:not([type='hidden']), form#gform_3 textarea").length).toBeGreaterThanOrEqual(3);
    expect(findAdvanceButton(doc)).toBeNull();
    // The page inside the frame is not a shell.
    expect(icimsShell(profilePage())).toBe(false);
  });

  it("waits while Kestrel is at work in the frame, instead of reporting no form", () => {
    const doc = shell();
    expect(framesAtWork(doc)).toBe(false);
    const inner = (doc.getElementById("icims_content_iframe") as HTMLIFrameElement).contentDocument!;
    const ui = inner.createElement("style");
    ui.setAttribute(UI_ATTR, "");
    inner.documentElement.append(ui);
    expect(framesAtWork(doc)).toBe(true);
  });
});

describe("iCIMS's central sign-in (Mercury Insurance)", () => {
  it("is not a page Kestrel types the job-site password into, and the candidate is told so plainly", () => {
    const at = (u: string) => { const x = new URL(u); return { hostname: x.hostname, pathname: x.pathname, search: x.search }; };
    expect(isCandidatePage("icims", at("https://login.icims.com/u/login/password?state=abc"), "https://careers-mercuryinsurance.icims.com/")).toBe(false);
    expect(isCandidatePage("icims", at("https://careers-mercuryinsurance.icims.com/jobs/6761/product-manager-tech-products/login"))).toBe(true);
    expect(NOT_HERE("login.icims.com")).toMatch(/sign in yourself, then press Try again/);
    expect(NOT_HERE("login.icims.com")).not.toMatch(/Profile/);
  });
});
