// Dev tool: walk towards an application form and record what is reachable without signing in.
//   node scripts/recon.mjs <outdir> <name> <url> [--click <selector>]... [--headed] [--wait <ms>] [--full]
// Read-only by construction: it navigates and clicks the given selectors; it never types, uploads or submits.
// Writes <name>.html (plus <name>.frameN.html per child frame) and <name>.png, and prints a JSON summary.
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
const [outdir, name, url] = argv;
const clicks = argv.flatMap((a, i) => (a === "--click" ? [argv[i + 1]] : []));
const headed = argv.includes("--headed");
const wait = Number(argv[argv.indexOf("--wait") + 1]) || 2500;
if (!outdir || !name || !url) { console.error("usage: node scripts/recon.mjs <outdir> <name> <url> [--click <selector>]... [--headed] [--wait <ms>] [--full]"); process.exit(2); }
mkdirSync(outdir, { recursive: true });

// Serialize the rendered DOM, including open shadow roots, so jsdom / Chromium can re-attach them.
const serialize = () => {
  const ser = (node) => {
    if (node.nodeType === 3) return node.textContent.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
    if (node.nodeType !== 1) return "";
    const tag = node.tagName.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "noscript" || tag === "svg" || tag === "link") return "";
    const attrs = Array.from(node.attributes).map((a) => ` ${a.name}="${a.value.replace(/"/g, "&quot;")}"`).join("");
    let inner = node.shadowRoot ? `<template shadowrootmode="open">${Array.from(node.shadowRoot.childNodes).map(ser).join("")}</template>` : "";
    inner += Array.from(node.childNodes).map(ser).join("");
    if (tag === "input" && node.type !== "file" && node.value) return `<${tag}${attrs} data-live-value="${String(node.value).replace(/"/g, "&quot;")}">`;
    return /^(input|br|img|hr|meta)$/.test(tag) ? `<${tag}${attrs}>` : `<${tag}${attrs}>${inner}</${tag}>`;
  };
  return "<!doctype html>" + ser(document.documentElement);
};

// What a person would see in this frame: controls, buttons, and anything that looks like a gate.
const describe = () => {
  const deep = (root, sel, out = []) => {
    root.querySelectorAll(sel).forEach((e) => out.push(e));
    root.querySelectorAll("*").forEach((e) => { if (e.shadowRoot) deep(e.shadowRoot, sel, out); });
    return out;
  };
  const vis = (e) => e.getClientRects().length > 0;
  const controls = deep(document, "input:not([type=hidden]), select, textarea").filter(vis);
  const txt = (document.body?.innerText || "").replace(/\s+/g, " ");
  return {
    title: document.title,
    controls: controls.length,
    password: controls.filter((c) => c.type === "password").length,
    fileInputs: deep(document, "input[type=file]").length,
    shadowHosts: deep(document, "*").filter((e) => e.shadowRoot).length,
    sample: controls.slice(0, 40).map((c) => `${c.tagName.toLowerCase()}${c.type ? `:${c.type}` : ""} name=${c.name || ""} id=${(c.id || "").slice(0, 40)} aria=${(c.getAttribute("aria-label") || "").slice(0, 40)}`),
    buttons: deep(document, "button, a[role=button], input[type=submit], [role=button]").filter(vis).map((b) => (b.innerText || b.value || b.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 40),
    gates: {
      signIn: /\b(sign in|log in|login)\b/i.test(txt),
      createAccount: /create (an |your )?account|register|new user/i.test(txt),
      verifyEmail: /verification code|verify your email|one-time (pass)?code/i.test(txt),
      captcha: !!document.querySelector("iframe[src*='recaptcha'], iframe[src*='hcaptcha'], iframe[src*='challenges.cloudflare'], iframe[src*='captcha-delivery'], #px-captcha"),
      blocked: /access denied|verify you are (a )?human|unusual traffic|are you a robot|request blocked/i.test(txt),
      consent: /i (agree|accept|consent)|terms (and|&) conditions|privacy (policy|notice|statement)/i.test(txt),
    },
    text: txt.slice(0, 600),
  };
};

const browser = await chromium.launch({ channel: "chromium", headless: !headed });
// en-US on purpose: several ATSs localise labels ("CV" for "Resume") and defaults (phone country) from the browser.
const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, locale: "en-US", timezoneId: "America/Los_Angeles" });
const summary = { name, start: url, steps: [] };
try {
  const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
  summary.status = res?.status();
  await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  for (const sel of clicks) {
    const before = page.url();
    const popup = page.context().waitForEvent("page", { timeout: 6000 }).catch(() => null);
    const err = await page.locator(sel).first().click({ timeout: 8000 }).then(() => null, (e) => e.message.split("\n")[0]);
    const opened = err ? null : await popup;
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
    summary.steps.push({ click: sel, error: err, from: before, to: page.url(), newTab: opened ? opened.url() : undefined });
    if (err) break;
  }
  await page.waitForTimeout(wait);
  summary.url = page.url();
  summary.frames = [];
  let n = 0;
  for (const f of page.frames()) {
    if (!f.url() || f.url() === "about:blank") continue;
    const info = await f.evaluate(describe).catch((e) => ({ error: e.message.split("\n")[0] }));
    const html = await f.evaluate(serialize).catch(() => "");
    const file = f === page.mainFrame() ? `${name}.html` : `${name}.frame${++n}.html`;
    if (html) writeFileSync(join(outdir, file), html);
    summary.frames.push({ file, url: f.url().slice(0, 160), bytes: html.length, ...info });
  }
  await page.screenshot({ path: join(outdir, `${name}.png`), fullPage: argv.includes("--full") });
} catch (e) {
  summary.error = e.message.split("\n")[0];
} finally {
  await browser.close();
}
writeFileSync(join(outdir, `${name}.json`), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
