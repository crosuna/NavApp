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

// ---------- Planning charging stops ----------

/** Share of the range used per leg when planning: the rest is a reserve, as in rangeCheck. */
export const PLAN_LEG_SHARE = 0.8;

export type PlanStop<T> = T & { alongM: number };
export type StopPlan<T> =
  | { ok: true; stops: PlanStop<T>[] }
  // No charger within reach after the last stop (or the start): stuckAtM is where that is.
  | { ok: false; stops: PlanStop<T>[]; stuckAtM: number };

/**
 * Pick charging stops along a route so no leg is longer than PLAN_LEG_SHARE of the range,
 * starting full. At each step it goes as far as it can, preferring a charger next to the
 * chosen place (`preferred`) in the far half of its reach (so it doesn't stop twice in a
 * few miles just to be at the place) and otherwise taking the farthest charger in reach.
 * `chargers` are the route's chargers with their distance along it.
 */
export function planStops<T extends { alongM: number }>(
  chargers: T[],
  totalM: number,
  rangeMi: number,
  preferred: (c: T) => boolean = () => false
): StopPlan<T> {
  const legM = rangeMi * MI * PLAN_LEG_SHARE;
  const sorted = [...chargers].sort((a, b) => a.alongM - b.alongM);
  const stops: PlanStop<T>[] = [];
  let pos = 0;
  while (totalM - pos > legM) {
    const reach = sorted.filter((c) => c.alongM > pos + 1 && c.alongM <= pos + legM);
    if (!reach.length) return { ok: false, stops, stuckAtM: pos };
    const liked = reach.filter((c) => preferred(c) && c.alongM >= pos + legM / 2);
    const next = (liked.length ? liked : reach)[(liked.length ? liked : reach).length - 1];
    stops.push(next);
    pos = next.alongM;
  }
  return { ok: true, stops };
}
