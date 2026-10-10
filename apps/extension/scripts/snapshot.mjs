// Dev tool: save the rendered DOM of a (JS-driven) application page for fixture work.
//   node scripts/snapshot.mjs <outfile> <url> [css selector to click first]
// Read-only: it navigates and optionally clicks one link; it never types or submits.
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";

const [out, url, clickSel] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
try {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  if (clickSel) {
    await page.locator(clickSel).first().click({ timeout: 8000 }).catch((e) => console.log("click failed:", e.message.split("\n")[0]));
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  }
  await page.waitForTimeout(2500);
  // Serialize open shadow roots too, as <template shadowrootmode> so jsdom/Chromium can re-attach them.
  const html = await page.evaluate(() => {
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
  });
  writeFileSync(out, html);
  const frames = page.frames().map((f) => f.url()).filter((u) => u && u !== "about:blank");
  console.log(`${out.split("/").pop()}: ${html.length} bytes, url=${page.url().slice(0, 110)}, frames=${frames.length}`);
} finally {
  await browser.close();
}
