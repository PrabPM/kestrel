import { build } from "esbuild";
// One file, runnable with plain `node`: the CLI and the MCP server (`kestrel mcp`).
await build({ entryPoints: ["src/kestrel.ts"], outfile: "dist/kestrel.js", bundle: true, platform: "node", format: "esm", target: "node22", banner: { js: "#!/usr/bin/env node\nimport { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" } });
console.log("built dist/kestrel.js");
