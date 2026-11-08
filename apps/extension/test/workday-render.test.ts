import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * Workday draws a step's fields seconds after its progress bar (GE HealthCare, 8 Nov 2026: none after 5 s, all after
 * 9 s). Filled too early the step was empty, Save and Continue was refused, and the run stopped.
 */
describe("a Workday step that draws its fields late", () => {
  it("waits for the fields, then fills them", async () => {
    const doc = new JSDOM(`<!doctype html><title>Acme</title><body>
      <div data-automation-id="progressBarActiveStep"><label>current step 1 of 5</label><label>My Information</label></div>
      <main id="m"></main></body>`, { url: "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/1/apply/applyManually", pretendToBeVisual: true }).window.document;
    setTimeout(() => {
      doc.getElementById("m")!.innerHTML = `<label for="fn">First Name*</label><input id="fn" type="text" aria-required="true">
        <label for="ln">Last Name*</label><input id="ln" type="text" aria-required="true">`;
    }, 2500);
    const r = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect((doc.getElementById("fn") as HTMLInputElement | null)?.value).toBe("Maya");
    expect(r.items.some((i) => i.key === "last_name" && i.status === "filled")).toBe(true);
  }, 30_000);
});

describe("a field the site refused", () => {
  it("is entered afresh on the retry, though it shows a value (Repligen's phone, 8 Nov 2026)", async () => {
    const doc = new JSDOM(`<!doctype html><title>Acme</title><body><form>
      <label for="ph">Phone Number*</label><input id="ph" type="text" value="4155550134">
    </form></body>`, { url: "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/1/apply/applyManually", pretendToBeVisual: true }).window.document;
    const box = doc.getElementById("ph") as HTMLInputElement;
    let typed = 0;
    box.addEventListener("input", () => { typed++; });
    const kept = await runAutofill({ doc, profile, answers, company: "Acme" });
    expect(kept.items.find((i) => i.key === "phone")?.status).toBe("kept");
    const r = await runAutofill({ doc, profile, answers, company: "Acme", redo: ["Phone Number"] });
    expect(r.items.find((i) => i.key === "phone")?.status).toBe("filled");
    expect(typed).toBeGreaterThan(0);
    expect(box.value.replace(/\D/g, "")).toContain("4155550134");
  });
});
