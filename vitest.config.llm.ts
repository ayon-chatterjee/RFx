import { defineConfig } from "vitest/config";
import path from "path";

/**
 * Soft scorecard — LLM-dependent, requires at least one provider key set in
 * .env (see lib/llm/client.ts for the full list). Aggregate accuracy
 * thresholds gate the suite; a single mis-extracted line never fails it.
 * The abstention behaviours (never fabricate a value under uncertainty) are
 * still hard-asserted even within this file — see scorecard/extraction.real.test.ts.
 *
 * Unlike Next.js, vitest does NOT auto-load .env — setupFiles below does it
 * explicitly, otherwise every provider key silently reads as undefined here.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    testTimeout: 120000,
    setupFiles: ["dotenv/config"],
    include: [
      "evals/scorecard/extraction.real.test.ts",
      "evals/scorecard/analyst.test.ts",
    ],
    reporters: ["default"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
});
