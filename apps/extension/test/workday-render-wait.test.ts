import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { discoverFields } from "../src/engine/discover";
import { prepareWorkday } from "../src/engine/workday";

const AT = "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/X/Y_R1/apply/applyManually";
const fixture = (name: string) => new JSDOM(readFileSync(fileURLToPath(new URL(`./fixtures/${name}.html`, import.meta.url)), "utf8"), { url: AT, pretendToBeVisual: true }).window.document;

/**
 * Right after Create Account the page can still hold the account form, hidden, with the header's language list and the
 * form's bot trap outside it. Five of the 11 stuck runs (8 Nov 2026) reported nothing but that form's ticked consent box.
 */
describe("waiting for a Workday step to draw", () => {
  it("does not take a hidden Create Account form, the header or the bot trap for the drawn step", async () => {
    const doc = fixture("gates/workday-create-account");
    doc.querySelector<HTMLElement>("[data-automation-id='signInContent']")!.style.display = "none";
    const info = fixture("workday-my-information").querySelector("[data-automation-id='applyFlowMyInfoPage']")!;
    const t = Date.now();
    setTimeout(() => doc.querySelector("[data-automation-id='applyFlowPage']")!.append(doc.importNode(info, true)), 2500);
    await prepareWorkday(doc, { experience: [], education: [] } as never);
    expect(Date.now() - t).toBeGreaterThanOrEqual(2500);
  });

  it("leaves the hidden account form's consent box out of the next step's fields, and keeps it while the form shows", () => {
    const doc = fixture("gates/workday-create-account");
    const consent = () => discoverFields(doc).some((f) => !!f.el.closest("[data-automation-id='createAccountCheckbox']") || /consent/i.test(f.label));
    expect(consent()).toBe(true);
    doc.querySelector<HTMLElement>("[data-automation-id='signInContent']")!.style.display = "none";
    expect(consent()).toBe(false);
  });
});
