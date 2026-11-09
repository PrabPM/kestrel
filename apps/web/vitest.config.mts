import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // Each test file migrates its own in-memory PGlite on first use: seconds under four workers on a busy machine.
  test: { include: ["test/**/*.test.ts"], environment: "node", testTimeout: 30_000 },
});
