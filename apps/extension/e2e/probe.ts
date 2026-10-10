// Dev tool: load a live page (GET-only), inject the engine, and print what discovery sees.
//   npx tsx e2e/probe.ts <url> [js expression evaluated in the page with `K` = engine]
import { build } from "esbuild";
import { chromium } from "playwright";

const [url, expr] = process.argv.slice(2);
const bundle = await build({ entryPoints: ["src/engine/debug.ts"], bundle: true, format: "iife", globalName: "K", write: false });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
page.on("console", (m) => { if (m.type() === "error") console.log("[console.error]", m.text().slice(0, 200)); });
if (!process.env.ALLOW_WRITES) await page.route("**/*", (r) => (r.request().method() === "GET" ? r.continue() : r.abort("blockedbyclient")));
await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.evaluate(bundle.outputFiles[0].text + "\n;window.K = K;"); // evaluate() is not subject to the page CSP
const out = await page.evaluate(expr || `K.discoverFields(document).map(f => f.kind.padEnd(14) + " " + JSON.stringify(f.label.slice(0,60)) + " name=" + f.name.slice(0,24))`);
console.log(Array.isArray(out) ? out.join("\n") : JSON.stringify(out, null, 1));
await browser.close();
