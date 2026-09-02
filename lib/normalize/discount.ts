/**
 * Discount application — deterministic.
 * Discounts are applied strictly within their stored scope.
 * A line-scoped discount can never go basket-wide.
 */

export interface DiscountScope {
  lineIds?: string[];       // canonical rfxLine IDs
  lineNos?: number[];       // vendor line numbers (mapped to IDs before use)
  lineRange?: string;       // "1-10" format
  isBasket?: boolean;       // applies to all lines
  condition?: string;       // conditional discount (not auto-applied)
}

export function parseDiscountScope(scopeJson: string): DiscountScope {
  try {
    return JSON.parse(scopeJson);
  } catch {
    return {};
  }
}

export function isDiscountApplicable(
  rfxLineId: string,
  rfxLineNo: number,
  scope: DiscountScope,
): boolean {
  // Basket: applies to all lines
  if (scope.isBasket) return true;

  // Explicit line IDs
  if (scope.lineIds && scope.lineIds.length > 0) {
    return scope.lineIds.includes(rfxLineId);
  }

  // Line number list
  if (scope.lineNos && scope.lineNos.length > 0) {
    return scope.lineNos.includes(rfxLineNo);
  }

  // Line range (e.g. "1-10")
  if (scope.lineRange) {
    const [from, to] = scope.lineRange.split("-").map(Number);
    if (!isNaN(from) && !isNaN(to)) {
      return rfxLineNo >= from && rfxLineNo <= to;
    }
  }

  return false;
}

export interface AppliedDiscount {
  discountId: string;
  type: "PERCENTAGE" | "FIXED" | "CONDITIONAL";
  value: number;
  amountDeducted: number;  // actual INR deducted from the line
  scope: DiscountScope;
}

export function applyDiscounts(
  priceInr: number,
  rfxLineId: string,
  rfxLineNo: number,
  discounts: Array<{
    id: string;
    type: string;
    value: number;
    scope: string;
  }>,
): { finalPrice: number; applied: AppliedDiscount[] } {
  let price = priceInr;
  const applied: AppliedDiscount[] = [];

  for (const d of discounts) {
    if (d.type === "CONDITIONAL") continue; // conditional discounts require explicit buyer action

    const scope = parseDiscountScope(d.scope);
    if (!isDiscountApplicable(rfxLineId, rfxLineNo, scope)) continue;

    let deducted = 0;
    if (d.type === "PERCENTAGE") {
      deducted = price * (d.value / 100);
    } else if (d.type === "FIXED") {
      deducted = d.value;
    }

    price = Math.max(0, price - deducted);
    applied.push({
      discountId: d.id,
      type: d.type as "PERCENTAGE" | "FIXED" | "CONDITIONAL",
      value: d.value,
      amountDeducted: deducted,
      scope,
    });
  }

  return { finalPrice: price, applied };
}
