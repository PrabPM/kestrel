// Builds the unpacked extension into dist/. Usage: node build.mjs [--watch]
//   KESTREL_APP_ORIGINS  comma-separated web-app origins allowed to connect (default http://localhost:3000)
//   KESTREL_DIST         output folder (default dist). The e2e suites build their own copy into dist-e2e,
//                        so a test run never replaces the build loaded in someone's browser.
import { build, context } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const watch = process.argv.includes("--watch");
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const OUT = process.env.KESTREL_DIST || "dist";
const appOrigins = (process.env.KESTREL_APP_ORIGINS || "http://localhost:3000").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);

// Reading verification emails (src/gmail.ts): the Google OAuth client ID, from the environment or from the
// web app's .env.local (KESTREL_GOOGLE_CLIENT_ID). Not a secret. It can also be pasted into the toolbar popup.
const fromWebEnv = (name) => {
  try { return readFileSync("../web/.env.local", "utf8").split(/\r?\n/).map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l)).find((m) => m && m[1] === name)?.[2]?.replace(/^["']|["']$/g, "") ?? ""; } catch { return ""; }
};
const googleClientId = process.env.KESTREL_GOOGLE_CLIENT_ID ?? fromWebEnv("KESTREL_GOOGLE_CLIENT_ID");
// e2e builds (KESTREL_MAIL_STUB=1) read a stand-in mailbox from the test API instead of Gmail.
const mailStub = process.env.KESTREL_MAIL_STUB === "1";
/**
 * The extension's public key. It fixes the extension's ID (ogeldcjbmpipiofdmkphpniammndafoh) wherever
 * the unpacked folder lives, so the Google OAuth client registered for that ID keeps working. The Chrome
 * Web Store ignores it and assigns its own.
 */
const KEY = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA48ydrv4rC2XlOXNP+H872NQVaCfBnNtyJh1UMQT21OaR2u9ILvxFcF0JFQqnzXjWDzxs/fMTPCFX2mzinpKFRGl/WI8ShvPdLVSqWV0xKdhIWWdQj7O341meqUyVzRRwas1xGpMOY4yVTRmMqiBQAgLtT6pZx4Ps2Efj55Ylmn413FiFu6sYurbDRt97mQU/Na/3ZTZ5e76NEvM4uW7K/D1MOxzkrMpDNSy9NfHMgdeWBHvj+WE06SGKjliganOj9JReHa2d72J+iSbVZxAn0tb2ri+b7onyL6XYQb49rsToWfIQTO9V/cWgFQCdw1LFMCIH0faK3W+bGuMRhTYTGQIDAQAB";

// The ATS table is the single source of truth for which hosts we run on.
const atsBundle = await build({ entryPoints: ["src/engine/ats.ts"], bundle: true, format: "esm", write: false });
const { ATS } = await import(`data:text/javascript;base64,${Buffer.from(atsBundle.outputFiles[0].text).toString("base64")}`);
const atsMatches = [...new Set(ATS.flatMap((a) => a.matches))];
const appMatches = appOrigins.map((o) => `${o}/*`);
const practiceMatches = appOrigins.map((o) => `${o}/practice/*`);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(`${OUT}/icons`, { recursive: true });

// ---- icons: drawn here so the repo carries no binary assets ----------------
function png(size) {
  const px = Buffer.alloc(size * size * 4);
  const r = size * 0.22;
  const inRound = (x, y) => {
    const cx = Math.min(Math.max(x, r), size - r), cy = Math.min(Math.max(y, r), size - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    if (!inRound(x + 0.5, y + 0.5)) continue;
    // ink tile with a rust diamond: the mark used across the product
    const dx = Math.abs(x + 0.5 - size / 2), dy = Math.abs(y + 0.5 - size / 2);
    const diamond = dx + dy <= size * 0.27;
    const [R, G, B] = diamond ? [196, 80, 27] : [23, 26, 31];
    px[i] = R; px[i + 1] = G; px[i + 2] = B; px[i + 3] = 255;
  }
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
for (const s of [16, 32, 48, 128]) writeFileSync(`${OUT}/icons/${s}.png`, png(s));

// ---- manifest --------------------------------------------------------------
const manifest = {
  manifest_version: 3,
  name: "Kestrel — job application autofill",
  short_name: "Kestrel",
  version: pkg.version,
  description: "Fills job applications from your profile on Workday, Greenhouse, Lever, Ashby and more, and shows exactly what it filled. Submits only if you turn Autopilot on.",
  minimum_chrome_version: "116",
  // The Web Store assigns its own key and refuses a manifest that carries one (package.mjs builds with KESTREL_STORE=1).
  ...(process.env.KESTREL_STORE === "1" ? {} : { key: KEY }),
  icons: { 16: "icons/16.png", 32: "icons/32.png", 48: "icons/48.png", 128: "icons/128.png" },
  action: { default_popup: "popup.html", default_title: "Kestrel" },
  background: { service_worker: "background.js", type: "module" },
  // activeTab + scripting: "Fill this page" on sites outside the list below, only after a click.
  // alarms: Autopilot's watchdog (a tab that never reports back must not stall the queue).
  // identity: Google's sign-in window, when the candidate connects Gmail to read verification emails.
  // declarativeNetRequestWithHostAccess: while Autopilot runs on Kestrel's own Autopilot page, application sites (on
  // the hosts below only) may show in that page's frame, in that tab only (background.ts allowFrames). No new warning.
  permissions: ["storage", "activeTab", "scripting", "alarms", "identity", "declarativeNetRequestWithHostAccess"],
  host_permissions: [...atsMatches, ...appMatches, "https://gmail.googleapis.com/*", "https://oauth2.googleapis.com/*"],
  content_scripts: [
    { matches: [...atsMatches, ...practiceMatches], js: ["content.js"], all_frames: true, run_at: "document_idle" },
    { matches: [...atsMatches, ...practiceMatches], js: ["inpage.js"], all_frames: true, run_at: "document_idle", world: "MAIN" },
    { matches: appMatches, js: ["app-bridge.js"], run_at: "document_idle" },
  ],
};
writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2));
cpSync("src/popup/popup.html", `${OUT}/popup.html`);

// ---- bundles ---------------------------------------------------------------
const common = { bundle: true, target: "chrome116", minify: !watch, sourcemap: watch ? "inline" : false, logLevel: "info", define: { __DEFAULT_APP_ORIGIN__: JSON.stringify(appOrigins[0]), __GOOGLE_CLIENT_ID__: JSON.stringify(googleClientId), __MAIL_STUB__: JSON.stringify(mailStub) } };
const targets = [
  { ...common, entryPoints: { background: "src/background.ts" }, format: "esm", outdir: OUT },
  { ...common, entryPoints: { content: "src/content/index.ts", inpage: "src/content/inpage.ts", "app-bridge": "src/content/app-bridge.ts", popup: "src/popup/popup.ts" }, format: "iife", outdir: OUT },
];
if (watch) {
  for (const t of targets) await (await context(t)).watch();
  console.log("watching…");
} else {
  await Promise.all(targets.map((t) => build(t)));
  console.log(`built ${OUT}/ — ${atsMatches.length} ATS host patterns, app origins: ${appOrigins.join(", ")}`);
  console.log(`extension ID ogeldcjbmpipiofdmkphpniammndafoh · Gmail: ${mailStub ? "stand-in mailbox (tests)" : googleClientId ? "client ID set" : "no client ID yet (paste one in the toolbar popup)"}`);
}
