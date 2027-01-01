/**
 * Accumulates LLM-dependent accuracy results across the Tier-2 suite and
 * asserts aggregate thresholds — a single mis-extracted line never fails the
 * suite, but falling below a parser's accuracy floor does. Also writes a
 * human-readable JSON report for review.
 */
import fs from "fs";
import path from "path";

export interface ParserResult {
  parser: string;
  totalChecks: number;
  correctChecks: number;
  threshold: number; // 0..1 — minimum acceptable accuracy
  notes?: string[];
}

const results: ParserResult[] = [];

export function recordResult(r: ParserResult): void {
  results.push(r);
}

export function printReport(): void {
  const outDir = path.join(process.cwd(), "evals", "scorecard");
  fs.mkdirSync(outDir, { recursive: true });
  const report = results.map(r => ({
    ...r,
    accuracy: r.totalChecks > 0 ? r.correctChecks / r.totalChecks : null,
    passed: r.totalChecks > 0 ? r.correctChecks / r.totalChecks >= r.threshold : null,
  }));
  fs.writeFileSync(path.join(outDir, "latest.json"), JSON.stringify(report, null, 2));

  console.log("\n=== LLM Extraction Scorecard ===");
  for (const r of report) {
    const pct = r.accuracy !== null ? `${(r.accuracy * 100).toFixed(1)}%` : "n/a";
    const status = r.passed === null ? "—" : r.passed ? "PASS" : "FAIL";
    console.log(`  [${status}] ${r.parser}: ${pct} (threshold ${(r.threshold * 100).toFixed(0)}%, ${r.correctChecks}/${r.totalChecks})`);
  }
  console.log(`Report written to evals/scorecard/latest.json\n`);
}

/** Call from an afterAll — fails the suite only on accumulated accuracy, not individual lines. */
export function assertThresholds(): void {
  printReport();
  const failed = results.filter(r => r.totalChecks > 0 && r.correctChecks / r.totalChecks < r.threshold);
  if (failed.length > 0) {
    throw new Error(
      `Parser(s) below accuracy threshold: ${failed.map(f => `${f.parser} (${((f.correctChecks / f.totalChecks) * 100).toFixed(1)}% < ${(f.threshold * 100).toFixed(0)}%)`).join(", ")}`
    );
  }
}

export function resetResults(): void {
  results.length = 0;
}
