import { defineConfig } from "vitest/config";
import path from "path";

/**
 * Hard gates — deterministic, no network, no API key required.
 * Everything here must pass 100%. This is the suite CI should block on.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    testTimeout: 30000,
    setupFiles: [],
    include: [
      "evals/suites/normalization.test.ts",
      "evals/suites/adversarial.test.ts",
      "evals/suites/extraction.test.ts",
      "evals/suites/realfiles.test.ts",
      "evals/suites/edge.test.ts",
      "evals/suites/storage.test.ts",
      "evals/suites/guardrails.test.ts",
      "evals/suites/llm-client.test.ts",
    ],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
});
