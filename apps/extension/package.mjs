// The Chrome Web Store package: a production build without the development key, zipped.
//   KESTREL_APP_ORIGINS=https://app.kestrel.example KESTREL_GOOGLE_CLIENT_ID=… npm run package -w @kestrel/extension
// Writes kestrel-extension-<version>.zip next to this file. Refuses a build that would only talk to localhost.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { deflateRawSync } from "node:zlib";

const origins = (process.env.KESTREL_APP_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
if (!origins.length || origins.some((o) => !/^https:\/\//.test(o)) && !process.argv.includes("--allow-local")) {
  console.error("Set KESTREL_APP_ORIGINS to the app's https origin(s), e.g. https://app.kestrel.example (or pass --allow-local to package a local test build).");
  process.exit(1);
}
const OUT = "dist-store";
execFileSync(process.execPath, ["build.mjs"], { stdio: "inherit", env: { ...process.env, KESTREL_STORE: "1", KESTREL_DIST: OUT, KESTREL_MAIL_STUB: "" } });
const manifest = JSON.parse(readFileSync(join(OUT, "manifest.json"), "utf8"));
if (manifest.key) throw new Error("The store build still carries a key");

const table = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const files = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
walk(OUT);

// A plain zip: one deflated entry per file, then the central directory.
const parts = [], central = [];
let offset = 0;
for (const f of files.sort()) {
  const name = Buffer.from(relative(OUT, f).split("\\").join("/"));
  const data = readFileSync(f), packed = deflateRawSync(data), crc = crc32(data);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
  const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(packed.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(offset, 42);
  parts.push(local, name, packed); central.push(cd, name);
  offset += 30 + name.length + packed.length;
}
const cdBuf = Buffer.concat(central);
const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
const zip = `kestrel-extension-${manifest.version}.zip`;
writeFileSync(zip, Buffer.concat([...parts, cdBuf, end]));
console.log(`${zip}: ${files.length} files for ${origins.join(", ")}. Upload it at https://chrome.google.com/webstore/devconsole (see docs/chrome-web-store.md).`);
