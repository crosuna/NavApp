import { keyboardOverlap } from "../keyboard";
import { Bbox } from "../data";
import { LastSearch, onViewChange, showSearchHere } from "../searchArea";

// A view about 0.4 degrees tall (small enough to search live) and pieces of it.
const LA: Bbox = { south: 33.8, west: -118.5, north: 34.2, east: -118.0 };
const LA_ZOOMED: Bbox = { south: 33.95, west: -118.3, north: 34.05, east: -118.2 };
const SD: Bbox = { south: 32.6, west: -117.3, north: 32.9, east: -117.0 };
const STATE: Bbox = { south: 32.5, west: -124.4, north: 42.0, east: -114.1 };

const base = { liveChoice: true, route: false };
const done = (searched: Bbox | null, partial = false): LastSearch => ({ searched, partial });

describe("Search this area", () => {
  it("shows after zooming in on a cut-short search", () => {
    expect(showSearchHere({ ...base, bounds: LA_ZOOMED, last: done(LA, true) })).toBe(true);
  });

  it("does not show for the very view that was cut short", () => {
    expect(showSearchHere({ ...base, bounds: { ...LA }, last: done(LA, true) })).toBe(false);
  });

  it("does not show inside a complete search", () => {
    expect(showSearchHere({ ...base, bounds: LA_ZOOMED, last: done(LA, false) })).toBe(false);
  });

  it("shows after panning outside the last search, cut short or not", () => {
    expect(showSearchHere({ ...base, bounds: SD, last: done(LA, false) })).toBe(true);
    expect(showSearchHere({ ...base, bounds: SD, last: done(LA, true) })).toBe(true);
  });

  it("stays hidden with a route, a bundled place type, or no finished search", () => {
    expect(showSearchHere({ ...base, route: true, bounds: SD, last: done(LA, true) })).toBe(false);
    expect(showSearchHere({ ...base, liveChoice: false, bounds: SD, last: done(LA) })).toBe(false);
    expect(showSearchHere({ ...base, bounds: SD, last: null })).toBe(false);
    expect(showSearchHere({ ...base, bounds: SD, last: done(null, true) })).toBe(false);
    expect(showSearchHere({ ...base, bounds: null, last: done(LA, true) })).toBe(false);
  });
});

describe("view changes", () => {
  const quiet = { ...base, zoomWaiting: false, afterMove: false, last: done(LA) };

  it("runs a search held for zooming in once the view is small enough", () => {
    expect(onViewChange({ ...quiet, zoomWaiting: true, bounds: STATE })).toEqual({
      lookup: false,
      clearAfterMove: false,
    });
    expect(onViewChange({ ...quiet, zoomWaiting: true, bounds: LA })).toEqual({
      lookup: true,
      clearAfterMove: false,
    });
  });

  it("does nothing on an ordinary pan", () => {
    expect(onViewChange({ ...quiet, bounds: SD })).toEqual({ lookup: false, clearAfterMove: false });
  });

  it("searches once after Near me lands outside the last search", () => {
    expect(onViewChange({ ...quiet, afterMove: true, bounds: SD })).toEqual({
      lookup: true,
      clearAfterMove: true,
    });
  });

  it("settles Near me without searching when the last search covers the new view", () => {
    expect(onViewChange({ ...quiet, afterMove: true, bounds: LA_ZOOMED })).toEqual({
      lookup: false,
      clearAfterMove: true,
    });
  });

  it("keeps waiting while the Near me view is still too wide", () => {
    expect(onViewChange({ ...quiet, afterMove: true, bounds: STATE })).toEqual({
      lookup: false,
      clearAfterMove: false,
    });
  });

  it("settles Near me without searching when a route or bundled type is showing", () => {
    for (const v of [{ route: true }, { liveChoice: false }]) {
      expect(onViewChange({ ...quiet, ...v, afterMove: true, bounds: SD })).toEqual({
        lookup: false,
        clearAfterMove: true,
      });
    }
  });

  it("handles Near me when the map was already there (only the settle timer fires)", () => {
    // Nothing searched yet; the view never moved, so the timer re-checks the same view.
    let afterMove = true;
    const tick = () => {
      const r = onViewChange({ ...quiet, last: null, afterMove, bounds: SD });
      if (r.clearAfterMove) afterMove = false;
      return r.lookup;
    };
    expect(tick()).toBe(true);
    // A later, unrelated pan does not search again.
    expect(tick()).toBe(false);
  });
});

describe("keyboard overlap", () => {
  it("is zero with the keyboard closed or before the card is measured", () => {
    expect(keyboardOverlap(800, null)).toBe(0);
    expect(keyboardOverlap(null, 500)).toBe(0);
  });

  it("is how far the keyboard reaches over the card", () => {
    expect(keyboardOverlap(800, 500)).toBe(300);
  });

  it("is zero when the window already shrank above the keyboard", () => {
    expect(keyboardOverlap(500, 500)).toBe(0);
    expect(keyboardOverlap(480, 500)).toBe(0);
  });
});
