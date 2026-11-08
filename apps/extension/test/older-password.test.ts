import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { EXISTED, NEITHER, accountStep, onExisted, readAccountPage, type Credentials, type StepOptions } from "../src/engine/account";

/**
 * The candidate's older password, for accounts made under it long ago: 17 Workday sites turned the job-site password
 * down and the run stopped with "the account most likely existed already" (8 Nov 2026). On Workday's own sign-in and
 * Create Account pages (test/fixtures/gates). Both passwords are made up for these tests and belong to no account.
 */
const url = "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/X/apply/applyManually";
const MAIN = "Test-only-Passw0rd!";
const OLD = "old-pass-1";
const creds: Credentials = { email: "maya.raman@example.com", username: "mayaraman", password: MAIN, fallback: OLD, firstName: "Maya", lastName: "Raman", phone: "4155550134" };

/**
 * One visit to an account page: what was typed into its password boxes and what was pressed. `refused`: the page is back
 * with the site's "wrong email or password" (or what it is given) above the form.
 */
async function visit(name: "workday-sign-in" | "workday-create-account", tried: StepOptions["tried"], over: Partial<StepOptions> & { creds?: Credentials; refused?: string } = {}) {
  const doc = new JSDOM(readFileSync(fileURLToPath(new URL(`./fixtures/gates/${name}.html`, import.meta.url)), "utf8"), { url, pretendToBeVisual: true }).window.document;
  if (over.refused) {
    const err = doc.createElement("div");
    err.setAttribute("data-automation-id", "errorMessage");
    err.textContent = over.refused;
    doc.body.prepend(err);
  }
  const pressed: string[] = [];
  doc.addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    if ((el as HTMLInputElement).type !== "checkbox") pressed.push(el.getAttribute("data-automation-id") || "");
    e.preventDefault();
  }, true);
  const page = readAccountPage(doc, "workday")!;
  const r = await accountStep(page, over.creds ?? creds, { mayAgree: true, tried, known: false, ...over });
  const typed = Array.from(doc.querySelectorAll<HTMLInputElement>("input")).map((i) => i.value).filter((v) => v === MAIN || v === OLD);
  return { r, pressed, typed, mode: page.mode };
}
const WRONG = "Wrong email address or password.";

describe("the older password, where the job-site password is turned down on an account made long ago", () => {
  it("gets one sign-in once the account is found to have existed already, and the run goes on (17 Workday sites, 8 Nov 2026)", async () => {
    const tried: StepOptions["tried"] = {};
    const olders: string[] = [];
    const go = async (...a: Parameters<typeof visit>) => { const v = await visit(...a); if (v.typed.includes(OLD)) olders.push(v.mode); return v; };
    // The job-site password, then Create Account (which the site answers by going back to its sign-in), then the job-site password again.
    expect((await go("workday-sign-in", tried)).typed).toEqual([MAIN]);
    expect((await go("workday-sign-in", tried, { refused: WRONG })).r).toEqual({ ok: true, did: "to_create" });
    expect(await go("workday-create-account", tried)).toMatchObject({ r: { ok: true, did: "created" }, typed: [MAIN, MAIN] });
    expect(await go("workday-sign-in", tried)).toMatchObject({ r: { ok: true, did: "signed_in" }, typed: [MAIN] });
    // Turned down again. Until the gate has looked for the confirmation email, the older password is not tried.
    const before = await go("workday-sign-in", tried, { refused: WRONG });
    expect(before).toMatchObject({ r: { ok: false }, pressed: [], typed: [] });
    // No email came: the account was there already. The older password gets its sign-in, on the form as it stands.
    expect(onExisted(tried, true)).toBeNull();
    const older = await go("workday-sign-in", tried, { refused: WRONG });
    expect(older).toMatchObject({ r: { ok: true, did: "signed_in_fallback" }, pressed: ["click_filter"], typed: [OLD] });
    expect(tried.fallback).toBe(true);
    expect(olders).toEqual(["sign_in"]);
  });

  it("stops with a clear sentence when the older password is turned down too, and tries nothing a third time", async () => {
    const tried: StepOptions["tried"] = { signIn: true, create: true, existed: true, fallback: true };
    const v = await visit("workday-sign-in", tried, { refused: WRONG });
    expect(v).toMatchObject({ r: { ok: false, reason: NEITHER }, pressed: [], typed: [] });
    // Had the gate looked for the email again, the answer is the same.
    expect(onExisted(tried, true)).toBe(NEITHER);
  });

  it("is not used, and the stop is as before, when none is saved", async () => {
    const tried: StepOptions["tried"] = { signIn: true, create: true };
    expect(onExisted(tried, false)).toBe(EXISTED);
    expect(tried.existed).toBeUndefined();
    const v = await visit("workday-sign-in", tried, { refused: WRONG, creds: { ...creds, fallback: undefined } });
    expect(v).toMatchObject({ r: { ok: false }, pressed: [], typed: [] });
  });

  it("gets its sign-in straight away where Create Account answered that the account already exists", async () => {
    const tried: StepOptions["tried"] = { create: true };
    expect((await visit("workday-create-account", tried, { refused: "An account with this email address already exists." })).r).toEqual({ ok: true, did: "to_sign_in" });
    expect(await visit("workday-sign-in", tried)).toMatchObject({ r: { did: "signed_in" }, typed: [MAIN] });
    expect(await visit("workday-sign-in", tried, { refused: WRONG })).toMatchObject({ r: { did: "signed_in_fallback" }, typed: [OLD] });
    expect(await visit("workday-sign-in", tried, { refused: WRONG })).toMatchObject({ r: { ok: false, reason: NEITHER }, pressed: [] });
  });

  it("is never tried before the job-site password, nor after a refusal that says nothing about an account existing", async () => {
    expect(await visit("workday-sign-in", {})).toMatchObject({ r: { did: "signed_in" }, typed: [MAIN] });
    // Turned down once, with no account known to be there: Create Account comes next, as before.
    expect(await visit("workday-sign-in", { signIn: true }, { refused: WRONG })).toMatchObject({ r: { did: "to_create" }, pressed: ["createAccountLink"], typed: [] });
  });

  it("is never typed into a form that makes an account, whatever has been tried", async () => {
    const flags = ["signIn", "create", "existed", "fallback", "createRefused"] as const;
    let made = 0;
    for (let bits = 0; bits < 1 << flags.length; bits++) {
      const tried: StepOptions["tried"] = Object.fromEntries(flags.filter((_, i) => bits & (1 << i)).map((f) => [f, true]));
      for (const fallbackFirst of [false, true]) {
        const v = await visit("workday-create-account", tried, { fallbackFirst });
        expect(v.typed).not.toContain(OLD);
        if (v.typed.length) made++;
      }
    }
    // Some of those did make the account, with the job-site password.
    expect(made).toBeGreaterThan(0);
  });

  it("is never the job-site password tried a second time, even when saved as both", async () => {
    const v = await visit("workday-sign-in", { signIn: true, create: true, existed: true }, { refused: WRONG, creds: { ...creds, fallback: MAIN } });
    expect(v).toMatchObject({ r: { ok: false }, pressed: [], typed: [] });
  });

  it("goes first where it got through before; turned down there, the job-site password takes the usual way, and neither is tried twice", async () => {
    const tried: StepOptions["tried"] = {};
    expect(await visit("workday-sign-in", tried, { fallbackFirst: true })).toMatchObject({ r: { did: "signed_in_fallback" }, typed: [OLD] });
    // Turned down (the candidate changed it on the site): on to Create Account with the job-site password.
    expect(await visit("workday-sign-in", tried, { fallbackFirst: true, refused: WRONG })).toMatchObject({ r: { did: "to_create" }, typed: [] });
    expect(await visit("workday-create-account", tried, { fallbackFirst: true })).toMatchObject({ r: { did: "created" }, typed: [MAIN, MAIN] });
    expect(await visit("workday-sign-in", tried, { fallbackFirst: true })).toMatchObject({ r: { did: "signed_in" }, typed: [MAIN] });
    expect(await visit("workday-sign-in", tried, { fallbackFirst: true, refused: WRONG })).toMatchObject({ r: { ok: false, reason: NEITHER }, pressed: [] });
    expect(onExisted(tried, true)).toBe(NEITHER);
  });

  it("does not go first on a sign-in right after Kestrel made the account there", async () => {
    expect(await visit("workday-sign-in", { create: true, signIn: false }, { fallbackFirst: true })).toMatchObject({ r: { did: "signed_in" }, typed: [MAIN] });
  });

  it("is never part of what a stop says", async () => {
    for (const s of [NEITHER, EXISTED]) expect(s).not.toMatch(new RegExp(`${OLD}|${MAIN}`));
    const v = await visit("workday-sign-in", { signIn: true, create: true, existed: true, fallback: true }, { refused: WRONG });
    expect(JSON.stringify(v.r)).not.toContain(OLD);
  });
});
