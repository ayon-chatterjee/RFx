/**
 * FX normalisation — deterministic, no LLM.
 * Rates are pinned per quote (stored on Quote.fxRate, Quote.fxRateDate).
 * Never fetched at render time — a stale stored rate is correct behaviour.
 * Rate must be explicit or the inference is recorded and flagged.
 */

export interface FxResult {
  inrValue: number;
  rate: number;
  rateDate: Date;
  fromCurrency: string;
  rateSource: "stored" | "fixture";
}

// Fixture rates for the demo scenario (pinned June 2025)
export const FIXTURE_FX_RATES: Record<string, { rate: number; date: string }> = {
  CNY: { rate: 11.48, date: "2025-06-01" },
  EUR: { rate: 90.35, date: "2025-06-01" },
  USD: { rate: 83.42, date: "2025-06-01" },
  GBP: { rate: 105.80, date: "2025-06-01" },
  AUD: { rate: 54.25, date: "2025-06-01" },
  CAD: { rate: 61.30, date: "2025-06-01" },
  JPY: { rate: 0.552, date: "2025-06-01" },
  SGD: { rate: 61.85, date: "2025-06-01" },
  AED: { rate: 22.70, date: "2025-06-01" },
};

export function applyFx(
  value: number,
  fromCurrency: string,
  storedRate: number | null,
  storedRateDate: Date | null,
): FxResult {
  const from = fromCurrency.toUpperCase();

  if (from === "INR") {
    return { inrValue: value, rate: 1, rateDate: new Date(), fromCurrency: "INR", rateSource: "stored" };
  }

  // Use stored rate if available (quote-pinned)
  if (storedRate !== null && storedRateDate !== null) {
    return {
      inrValue: value * storedRate,
      rate: storedRate,
      rateDate: storedRateDate,
      fromCurrency: from,
      rateSource: "stored",
    };
  }

  // Fall back to fixture rate
  const fixture = FIXTURE_FX_RATES[from];
  if (!fixture) {
    throw new Error(`No FX rate available for ${from}. Rate must be pinned on the Quote before normalisation.`);
  }

  return {
    inrValue: value * fixture.rate,
    rate: fixture.rate,
    rateDate: new Date(fixture.date),
    fromCurrency: from,
    rateSource: "fixture",
  };
}

// Validate that a currency code is known
export function isKnownCurrency(code: string): boolean {
  return code === "INR" || FIXTURE_FX_RATES[code.toUpperCase()] !== undefined;
}
