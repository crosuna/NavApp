import { Charger, stopoverUrl, tripUrl } from "../data";
import { applyFilters, filtersSummary, isFiltering, NO_FILTERS, readFilters } from "../filters";
import { parseRange, planStops, rangeCheck } from "../range";

const site = (id: string, stalls: number, connectors: string[]): Charger => ({
  id,
  name: id,
  network: "x",
  tesla: connectors.includes("TESLA"),
  address: "",
  city: "",
  zip: "",
  lat: 33,
  lng: -117,
  stalls,
  connectors,
});

const list = [
  site("tesla8", 8, ["TESLA"]),
  site("ccs2", 2, ["J1772COMBO", "CHADEMO"]),
  site("both4", 4, ["J1772COMBO", "TESLA"]),
  site("chademo1", 1, ["CHADEMO"]),
];
const ids = (l: Charger[]) => l.map((c) => c.id);

describe("charger filters", () => {
  it("passes everything with no filters", () => {
    expect(applyFilters(list, NO_FILTERS)).toBe(list);
    expect(isFiltering(NO_FILTERS)).toBe(false);
    expect(filtersSummary(NO_FILTERS)).toBe("");
  });

  it("keeps sites with any of the chosen plugs", () => {
    expect(ids(applyFilters(list, { ...NO_FILTERS, plugs: ["ccs"] }))).toEqual(["ccs2", "both4"]);
    expect(ids(applyFilters(list, { ...NO_FILTERS, plugs: ["nacs", "chademo"] }))).toEqual([
      "tesla8",
      "ccs2",
      "both4",
      "chademo1",
    ]);
  });

  it("keeps sites with at least the minimum stalls", () => {
    expect(ids(applyFilters(list, { ...NO_FILTERS, minStalls: 4 }))).toEqual(["tesla8", "both4"]);
  });

  it("combines plugs, stalls and saved sites", () => {
    const f = { plugs: ["ccs" as const], minStalls: 2 as const, savedOnly: true };
    expect(ids(applyFilters(list, f, new Set(["both4", "tesla8"])))).toEqual(["both4"]);
    expect(ids(applyFilters(list, f, new Set()))).toEqual([]);
    expect(filtersSummary(f)).toBe("CCS, 2+ stalls, saved");
  });

  it("reads saved settings safely", () => {
    expect(readFilters({ plugs: ["ccs", "bogus"], minStalls: 4, savedOnly: true })).toEqual({
      plugs: ["ccs"],
      minStalls: 4,
      savedOnly: true,
    });
    expect(readFilters({ minStalls: 3 })).toEqual(NO_FILTERS);
    expect(readFilters(null)).toEqual(NO_FILTERS);
  });
});

describe("car range", () => {
  it("reads what the user typed", () => {
    expect(parseRange("250")).toBe(250);
    expect(parseRange("250 mi")).toBe(250);
    expect(parseRange("")).toBeNull();
    expect(parseRange("5")).toBeNull();
    expect(parseRange("9000")).toBeNull();
  });

  it("flags stretches longer than, or close to, the range", () => {
    const mi = 1609.344;
    expect(rangeCheck(100 * mi, null)).toBeNull();
    expect(rangeCheck(100 * mi, 250)).toBe("ok");
    expect(rangeCheck(210 * mi, 250)).toBe("tight");
    expect(rangeCheck(260 * mi, 250)).toBe("over");
  });
});

describe("charger as a stop", () => {
  it("builds a driving link from start to destination through the charger", () => {
    const url = stopoverUrl({ lat: 33.2, lng: -117.35 }, { lat: 33.5, lng: -117.6 }, { lat: 34.05, lng: -118.25 });
    const q = new URL(url).searchParams;
    expect(q.get("api")).toBe("1");
    expect(q.get("travelmode")).toBe("driving");
    expect(q.get("origin")).toBe("33.200000,-117.350000");
    expect(q.get("waypoints")).toBe("33.500000,-117.600000");
    expect(q.get("destination")).toBe("34.050000,-118.250000");
  });
});

describe("planning charging stops", () => {
  const mi = 1609.344;
  const at = (id: string, miles: number, nextToPlace = false) => ({ id, alongM: miles * mi, nextToPlace });
  const ids = (p: { stops: { id: string }[] }) => p.stops.map((s) => s.id);

  it("needs no stop when the whole route fits in one leg", () => {
    expect(planStops([at("a", 50)], 150 * mi, 250)).toEqual({ ok: true, stops: [] });
  });

  it("goes as far as it can each leg (200 mi legs for a 250 mi range)", () => {
    const list = [at("a", 90), at("b", 190), at("c", 210), at("d", 380), at("e", 400)];
    expect(ids(planStops(list, 500 * mi, 250))).toEqual(["b", "d"]);
  });

  it("prefers a charger next to the chosen place when one is in reach", () => {
    const list = [at("a", 120, true), at("b", 190), at("c", 300, true), at("d", 390)];
    expect(ids(planStops(list, 450 * mi, 250, (c) => c.nextToPlace))).toEqual(["a", "c"]);
  });

  it("doesn't hop a few miles just to be at the place", () => {
    // 200 mi legs: after "a" at 190, "b" at 210 is at the place but only 20 mi on; the
    // farthest charger in reach, "c" at 380, is the better stop.
    const list = [at("a", 190, true), at("b", 210, true), at("c", 380)];
    expect(ids(planStops(list, 500 * mi, 250, (c) => c.nextToPlace))).toEqual(["a", "c"]);
  });

  it("says where it gets stuck when no charger is in reach", () => {
    const plan = planStops([at("a", 150), at("b", 420)], 500 * mi, 250);
    expect(plan.ok).toBe(false);
    expect(ids(plan)).toEqual(["a"]);
    if (!plan.ok) expect(plan.stuckAtM).toBeCloseTo(150 * mi);
  });
});

describe("trip link with several stops", () => {
  it("lists the stops in order, at most nine", () => {
    const stops = Array.from({ length: 11 }, (_, i) => ({ lat: 33 + i / 10, lng: -117 }));
    const q = new URL(tripUrl({ lat: 32, lng: -117 }, stops, { lat: 35, lng: -117 })).searchParams;
    const via = q.get("waypoints")!.split("|");
    expect(via).toHaveLength(9);
    expect(via[0]).toBe("33.000000,-117.000000");
    expect(new URL(tripUrl({ lat: 32, lng: -117 }, [], { lat: 35, lng: -117 })).searchParams.has("waypoints")).toBe(false);
  });
});
