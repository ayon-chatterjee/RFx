/**
 * Confidence scoring utilities.
 * All confidence values are 0..1 floats.
 */

// Score a numeric extraction based on how clean the raw source was
export function numericConfidence(opts: {
  rawValue: string;
  parsedValue: number | null;
  hadLocaleAmbiguity: boolean;
  hadCurrencySymbol: boolean;
  hadTrailingNote: boolean;
}): number {
  if (opts.parsedValue === null) return 0;
  let score = 1.0;
  if (opts.hadLocaleAmbiguity) score -= 0.15;
  if (!opts.hadCurrencySymbol) score -= 0.10;
  if (opts.hadTrailingNote) score -= 0.05;
  // Penalise suspiciously round numbers (may be placeholders)
  if (opts.parsedValue > 0 && opts.parsedValue % 100 === 0) score -= 0.05;
  return Math.max(0, Math.min(1, score));
}

// Score a string extraction
export function stringConfidence(opts: {
  exactMatch: boolean;
  fuzzyScore?: number; // 0..1
}): number {
  if (opts.exactMatch) return 1.0;
  return Math.max(0, Math.min(1, opts.fuzzyScore ?? 0.5));
}

// Merge multiple confidence scores (conservative: min of all)
export function mergeConfidence(...scores: number[]): number {
  return scores.reduce((a, b) => Math.min(a, b), 1.0);
}

// Parse a locale-aware number string to a float.
// Returns { value, hadLocaleAmbiguity }
export function parseLocaleNumber(raw: string): { value: number | null; hadLocaleAmbiguity: boolean } {
  const s = raw.trim();

  // Strip known currency symbols and codes
  const cleaned = s
    .replace(/[₹$€£¥₩]/, "")
    .replace(/\b(INR|USD|EUR|GBP|CNY|AUD|CAD)\b/gi, "")
    .trim();

  // Indian lakh/crore shorthand
  const lakhMatch = cleaned.match(/^([\d,]+\.?\d*)\s*[Ll](?:akhs?)?$/);
  if (lakhMatch) {
    const num = parseFloat(lakhMatch[1].replace(/,/g, ""));
    return { value: num * 100000, hadLocaleAmbiguity: false };
  }
  const croreMatch = cleaned.match(/^([\d,]+\.?\d*)\s*[Cc](?:rores?)?$/);
  if (croreMatch) {
    const num = parseFloat(croreMatch[1].replace(/,/g, ""));
    return { value: num * 10000000, hadLocaleAmbiguity: false };
  }

  // Remove thousands separators — detect locale
  // If both . and , present: determine which is thousands vs decimal
  const hasComma = cleaned.includes(",");
  const hasDot = cleaned.includes(".");

  let hadLocaleAmbiguity = false;
  let normalised = cleaned;

  if (hasComma && hasDot) {
    // e.g. 1,234.56 (en) or 1.234,56 (de)
    const lastComma = cleaned.lastIndexOf(",");
    const lastDot = cleaned.lastIndexOf(".");
    if (lastDot > lastComma) {
      // en format: remove commas
      normalised = cleaned.replace(/,/g, "");
    } else {
      // de format: remove dots, replace comma with dot
      normalised = cleaned.replace(/\./g, "").replace(",", ".");
      hadLocaleAmbiguity = true;
    }
  } else if (hasComma && !hasDot) {
    // Could be thousands separator (1,000) or decimal (1,5)
    const parts = cleaned.split(",");
    if (parts.length === 2 && parts[1].length === 3) {
      // Likely thousands
      normalised = cleaned.replace(",", "");
    } else {
      // Likely decimal
      normalised = cleaned.replace(",", ".");
      hadLocaleAmbiguity = true;
    }
  }

  const value = parseFloat(normalised.replace(/[^\d.-]/g, ""));
  if (isNaN(value)) return { value: null, hadLocaleAmbiguity };
  return { value, hadLocaleAmbiguity };
}
