import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@kestrel/shared"],
  // PGlite ships WASM + data files that must be loaded from node_modules at runtime, not bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
};

export default config;
