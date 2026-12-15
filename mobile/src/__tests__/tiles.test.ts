// Photon area splitting (search boxes, quarters, caps) and the native map's marker cap.
import { capMarkers } from "../components/mapTypes";
import { quarters, searchTiles } from "../poi";

const LA = { south: 33.8, west: -118.5, north: 34.2, east: -118.0 };

describe("search boxes", () => {
  it("splits a box into four quarters that cover it exactly", () => {
    const q = quarters(LA);
    expect(q).toHaveLength(4);
    const area = (b: typeof LA) => (b.north - b.south) * (b.east - b.west);
    expect(q.reduce((s, b) => s + area(b), 0)).toBeCloseTo(area(LA), 10);
    for (const b of q) {
      expect(b.south).toBeGreaterThanOrEqual(LA.south);
      expect(b.north).toBeLessThanOrEqual(LA.north);
      expect(b.west).toBeGreaterThanOrEqual(LA.west);
      expect(b.east).toBeLessThanOrEqual(LA.east);
    }
  });

  it("uses the map area as one box", () => {
    expect(searchTiles({ kind: "bbox", bbox: LA })).toEqual([LA]);
  });

  it("cuts a long route into boxes along its length and drops a duplicate route", () => {
    // San Diego to San Jose, a point about every 7 km (~680 km in all).
    const line = Array.from({ length: 101 }, (_, i) => ({
      lat: 32.7 + (37.3 - 32.7) * (i / 100),
      lng: -117.1 + (-121.9 + 117.1) * (i / 100),
    }));
    const tiles = searchTiles({ kind: "route", lines: [line], radiusM: 3000 });
    expect(tiles.length).toBeGreaterThanOrEqual(12);
    expect(tiles.length).toBeLessThanOrEqual(16);
    for (const p of line) {
      expect(tiles.some((t) => p.lat >= t.south && p.lat <= t.north && p.lng >= t.west && p.lng <= t.east)).toBe(true);
    }
    const twice = searchTiles({ kind: "route", lines: [line, line], radiusM: 3000 });
    expect(twice).toHaveLength(tiles.length);
  });
});

describe("Photon caps", () => {
  // Fake clock: Photon requests are paced a second apart.
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function load() {
    let mod!: typeof import("../poi");
    jest.isolateModules(() => {
      mod = require("../poi");
    });
    return mod;
  }

  const full = Array.from({ length: 50 }, (_, i) => ({
    geometry: { coordinates: [-118.25 + i * 0.002, 34.0 + i * 0.002] },
    properties: { osm_type: "N", osm_id: i, osm_key: "amenity", osm_value: "fast_food", name: "McDonald's" },
  }));

  // `answer` gets the request's box and returns Photon's features for it.
  function fakePhoton(answer: (b: { west: number; south: number; east: number; north: number }) => unknown[]) {
    const calls: string[] = [];
    (globalThis as any).fetch = jest.fn(async (url: string) => {
      calls.push(url);
      const [west, south, east, north] = new URL(url).searchParams.get("bbox")!.split(",").map(Number);
      const features = answer({ west, south, east, north });
      return { ok: true, status: 200, json: async () => ({ features }) } as Response;
    });
    return calls;
  }

  async function run<T>(p: Promise<T>): Promise<T> {
    let done = false;
    p.finally(() => (done = true)).catch(() => undefined);
    for (let i = 0; i < 120 && !done; i++) await jest.advanceTimersByTimeAsync(1000);
    return p;
  }

  it("is complete when the split boxes are not full", async () => {
    const { getPois } = load();
    const calls = fakePhoton(() => (calls.length === 1 ? full : full.slice(0, 3)));
    const res = await run(getPois({ kind: "custom", text: "McDonald's" }, { kind: "bbox", bbox: LA }));
    expect(calls).toHaveLength(5);
    expect(res).toMatchObject({ source: "Photon", partial: false });
  });

  it("is partial when the smallest box is still full", async () => {
    const { getPois } = load();
    // Only the south-west corner is dense, at every size.
    const calls = fakePhoton((b) => (Math.abs(b.west - LA.west) < 1e-4 && Math.abs(b.south - LA.south) < 1e-4 ? full : []));
    const res = await run(getPois({ kind: "custom", text: "McDonald's" }, { kind: "bbox", bbox: LA }));
    expect(calls).toHaveLength(13); // 1 + 4 + 4 + 4: three levels of quarters
    expect(res.partial).toBe(true);
  });

  it("stops at the request cap and says so", async () => {
    const { getPois } = load();
    const calls = fakePhoton(() => full);
    const res = await run(getPois({ kind: "custom", text: "McDonald's" }, { kind: "bbox", bbox: LA }));
    expect(calls).toHaveLength(20);
    expect(res).toMatchObject({ source: "Photon", partial: true });
  });
});

describe("marker cap", () => {
  const list = Array.from({ length: 1000 }, (_, i) => ({ id: `c${i}`, matched: i % 100 === 0 }));

  it("leaves a short list alone", () => {
    const short = list.slice(0, 50);
    expect(capMarkers(short, () => false, 400)).toBe(short);
  });

  it("keeps every matched charger and fills the rest with an even sample", () => {
    const out = capMarkers(list, (c) => c.matched, 400);
    expect(out).toHaveLength(400);
    expect(out.filter((c) => c.matched)).toHaveLength(10);
    expect(new Set(out.map((c) => c.id)).size).toBe(400);
    // The sample spans the whole list, not just its start.
    const idx = out.filter((c) => !c.matched).map((c) => Number(c.id.slice(1)));
    expect(Math.min(...idx)).toBeLessThan(10);
    expect(Math.max(...idx)).toBeGreaterThan(980);
  });

  it("shows only the kept ones when they alone fill the cap", () => {
    const out = capMarkers(list, (c) => Number(c.id.slice(1)) < 500, 400);
    expect(out).toHaveLength(500);
    expect(out.every((c) => Number(c.id.slice(1)) < 500)).toBe(true);
  });
});
