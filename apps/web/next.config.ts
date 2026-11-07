import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@kestrel/shared"],
  // PGlite ships WASM + data files that must be loaded from node_modules at runtime, not bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
  // KESTREL_STANDALONE=1 (the Docker image) builds a self-contained server: node apps/web/server.js.
  ...(process.env.KESTREL_STANDALONE === "1" ? { output: "standalone" as const, outputFileTracingRoot: path.join(__dirname, "..", "..") } : {}),
  // Never into a server bundle: anyone's personal seed data, the local database, tests and run captures.
  outputFileTracingExcludes: { "*": ["**/seed/**", "**/.data/**", "**/test/**", "**/e2e/**", "**/*.local.json", "**/.env*", "**/docs/**"] },
};

export default config;
