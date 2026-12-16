// When the map view changes, decide whether a live place search should run or be offered.
// Kept apart from App.tsx so it can be tested without a map or GPS.

import { Bbox } from "./data";
import { MAX_LIVE_LAT_SPAN } from "./poi";

export function contains(outer: Bbox, inner: Bbox): boolean {
  return (
    inner.south >= outer.south &&
    inner.north <= outer.north &&
    inner.west >= outer.west &&
    inner.east <= outer.east
  );
}

export function sameBbox(a: Bbox, b: Bbox): boolean {
  const eq = (x: number, y: number) => Math.abs(x - y) < 1e-6;
  return eq(a.south, b.south) && eq(a.north, b.north) && eq(a.west, b.west) && eq(a.east, b.east);
}

/** Small enough to search live. */
export function canSearchLive(bounds: Bbox | null): bounds is Bbox {
  return !!bounds && bounds.north - bounds.south <= MAX_LIVE_LAT_SPAN;
}

/** The last finished search, as far as these decisions need it. */
export type LastSearch = { searched: Bbox | null; partial: boolean } | null;

type View = {
  bounds: Bbox | null;
  liveChoice: boolean; // a place type is picked and it is looked up live
  route: boolean; // a route is showing (its search covers the route, not the view)
};

/** Show "Search this area": the view is outside the last search, or inside a cut-short one. */
export function showSearchHere(v: View & { last: LastSearch }): boolean {
  const { bounds, last } = v;
  if (!v.liveChoice || v.route || !last || !last.searched || !bounds) return false;
  if (!contains(last.searched, bounds)) return true;
  // A smaller area inside a cut-short search can come back complete.
  return last.partial && !sameBbox(last.searched, bounds);
}

/**
 * What to do when the view changes (or the "Near me" settle timer fires).
 * - `zoomWaiting`: a search was held until the user zoomed in; run it once they have.
 * - `afterMove`: "Near me" moved the map; search there once, unless the last search covers it.
 * `clearAfterMove` says the "Near me" request has been dealt with.
 */
export function onViewChange(
  v: View & { zoomWaiting: boolean; afterMove: boolean; last: LastSearch }
): { lookup: boolean; clearAfterMove: boolean } {
  if (!canSearchLive(v.bounds)) return { lookup: false, clearAfterMove: false };
  if (v.zoomWaiting) return { lookup: true, clearAfterMove: false };
  if (!v.afterMove) return { lookup: false, clearAfterMove: false };
  const searched = v.last?.searched ?? null;
  const lookup = v.liveChoice && !v.route && (!searched || !contains(searched, v.bounds));
  return { lookup, clearAfterMove: true };
}
