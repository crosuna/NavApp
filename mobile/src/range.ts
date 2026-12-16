// The car's range against a route's longest stretch without a charger.
const MI = 1609.344;
export const MIN_RANGE_MI = 30;
export const MAX_RANGE_MI = 600;

/** Parse what the user typed ("250", "250 mi"); null when empty or out of bounds. */
export function parseRange(text: string): number | null {
  const n = Number(text.replace(/[^\d.]/g, ""));
  if (!text.trim() || !Number.isFinite(n) || n < MIN_RANGE_MI || n > MAX_RANGE_MI) return null;
  return Math.round(n);
}

export type RangeCheck = "ok" | "tight" | "over";

/**
 * "over": a stretch is longer than the range. "tight": it uses more than 80% of it, which
 * leaves little for cold weather, speed or a charger that is down. Starting full is assumed.
 */
export function rangeCheck(maxGapM: number, rangeMi: number | null): RangeCheck | null {
  if (!rangeMi) return null;
  const gapMi = maxGapM / MI;
  if (gapMi > rangeMi) return "over";
  if (gapMi > rangeMi * 0.8) return "tight";
  return "ok";
}
