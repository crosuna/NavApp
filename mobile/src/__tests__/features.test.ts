import { Charger, stopoverUrl } from "../data";
import { applyFilters, filtersSummary, isFiltering, NO_FILTERS, readFilters } from "../filters";
import { parseRange, rangeCheck } from "../range";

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
