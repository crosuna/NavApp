// The live place lookup falls through servers in order. These tests replace fetch with a fake
// network, so they never touch the real (free, rate-limited) services.
jest.setTimeout(30000);

type Reply = { status?: number; body?: unknown; fail?: boolean };
type Route = (url: string, init?: RequestInit) => Reply;

const SD = { kind: "bbox" as const, bbox: { south: 32.6, west: -117.3, north: 33.1, east: -116.9 } };

function fakeFetch(route: Route) {
  const calls: string[] = [];
  const fn = jest.fn(async (url: string, init?: RequestInit) => {
    calls.push(url);
    const r = route(url, init);
    if (r.fail) throw new TypeError("Failed to fetch");
    const text = JSON.stringify(r.body ?? {});
    return {
      ok: (r.status ?? 200) < 400,
      status: r.status ?? 200,
      text: async () => text,
      json: async () => JSON.parse(text),
    } as Response;
  });
  (globalThis as any).fetch = fn;
  return calls;
}

// A fresh copy of the modules per test: the "server is down" memory and the Nominatim
// queue are module state. Load before faking fetch: loading Expo installs its own fetch.
function load() {
  let mod!: typeof import("../poi");
  jest.isolateModules(() => {
    mod = require("../poi");
  });
  return mod;
}

const nominatimRow = (over: Record<string, unknown>) => ({
  place_id: Math.floor(Math.random() * 1e9),
  osm_type: "way",
  osm_id: 1,
  lat: "32.75",
  lon: "-117.15",
  category: "shop",
  type: "supermarket",
  name: "Sprouts Farmers Market",
  ...over,
});

describe("typed place search", () => {
  it("falls back from Photon to Nominatim and filters the results", async () => {
    const { getPois } = load();
    const calls = fakeFetch((url) => {
      if (url.includes("photon")) return { fail: true };
      if (url.includes("nominatim")) {
        return {
          body: [
            nominatimRow({
              osm_id: 1,
              geojson: {
                type: "Polygon",
                coordinates: [[[-117.151, 32.749], [-117.149, 32.749], [-117.149, 32.751], [-117.151, 32.749]]],
              },
            }),
            nominatimRow({ osm_id: 2, category: "amenity", type: "childcare", name: "Little Sprouts" }),
            nominatimRow({ osm_id: 3, category: "highway", type: "residential", name: "Sprouts Lane" }),
            // Outside the searched area.
            nominatimRow({ osm_id: 4, lat: "34.05", lon: "-118.24" }),
          ],
        };
      }
      throw new Error(`unexpected ${url}`);
    });
    const res = await getPois({ kind: "custom", text: "Sprouts" }, SD);
    expect(res.source).toBe("Nominatim");
    expect(res.pois.map((p) => p.id)).toEqual(["way-1"]);
    expect(res.pois[0].outline).toHaveLength(4);
    expect(calls.some((u) => u.includes("photon"))).toBe(true);

    // Photon just failed, so the next search goes straight to Nominatim.
    calls.length = 0;
    await getPois({ kind: "custom", text: "Sprouts" }, SD);
    expect(calls.some((u) => u.includes("photon"))).toBe(false);
  });

  it("uses Photon when it answers", async () => {
    const { getPois } = load();
    const calls = fakeFetch((url) => {
      if (url.includes("photon")) {
        return {
          body: {
            features: [
              {
                geometry: { coordinates: [-117.15, 32.75] },
                properties: { osm_type: "N", osm_id: 9, osm_key: "shop", osm_value: "supermarket", name: "Sprouts" },
              },
            ],
          },
        };
      }
      throw new Error(`unexpected ${url}`);
    });
    const res = await getPois({ kind: "custom", text: "sprouts" }, SD);
    expect(res).toMatchObject({ source: "Photon", partial: false });
    expect(res.pois.map((p) => p.id)).toEqual(["node-9"]);
    expect(calls).toHaveLength(1);
  });

  it("splits a full answer, one request at a time, and keeps what it found if Photon turns busy", async () => {
    const { getPois } = load();
    let inFlight = 0;
    let maxInFlight = 0;
    const calls: string[] = [];
    (globalThis as any).fetch = jest.fn(async (url: string) => {
      calls.push(url);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 20));
      inFlight--;
      if (!url.includes("photon")) throw new Error(`unexpected ${url}`);
      if (calls.length > 1) return { ok: false, status: 503 } as Response;
      // A full page of 50: the area must be split into quarters.
      const features = Array.from({ length: 50 }, (_, i) => ({
        geometry: { coordinates: [-117.2 + i * 0.005, 32.7 + i * 0.005] },
        properties: { osm_type: "N", osm_id: i, osm_key: "amenity", osm_value: "fast_food", name: "McDonald's" },
      }));
      return { ok: true, status: 200, json: async () => ({ features }) } as Response;
    });
    const res = await getPois({ kind: "custom", text: "mcdonalds" }, SD);
    expect(res).toMatchObject({ source: "Photon", partial: true });
    expect(res.pois.length).toBeGreaterThan(10);
    expect(calls).toHaveLength(2);
    expect(maxInFlight).toBe(1);

    // Photon turned busy, so it rests: a new search does not ask it.
    calls.length = 0;
    await getPois({ kind: "custom", text: "Panera" }, SD).catch(() => undefined);
    expect(calls.some((u) => u.includes("photon"))).toBe(false);
  });
});

describe("category search", () => {
  it("falls back from Overpass to Nominatim with a tag search", async () => {
    const { getPois, PRESETS } = load();
    const calls = fakeFetch((url) => {
      if (url.includes("interpreter")) return { status: 504 };
      if (url.includes("nominatim")) {
        return { body: [nominatimRow({ osm_type: "node", category: "amenity", type: "cafe", name: "Bean" })] };
      }
      throw new Error(`unexpected ${url}`);
    });
    const coffee = PRESETS.find((p) => p.id === "coffee")!;
    const res = await getPois({ kind: "preset", preset: coffee }, SD);
    expect(res.source).toBe("Nominatim");
    expect(res.pois).toHaveLength(1);
    const nom = calls.find((u) => u.includes("nominatim"))!;
    expect(decodeURIComponent(nom)).toContain("q=[amenity=cafe]");
  });

  it("reports a clear error when every server fails", async () => {
    const { getPois, PRESETS } = load();
    fakeFetch(() => ({ fail: true }));
    const coffee = PRESETS.find((p) => p.id === "coffee")!;
    await expect(getPois({ kind: "preset", preset: coffee }, SD)).rejects.toThrow(
      /Place lookup failed: could not reach the server/
    );
  });
});

describe("bundled brands", () => {
  it("never touch the network", async () => {
    const { getPois, PRESETS } = load();
    const calls = fakeFetch(() => ({ fail: true }));
    const target = PRESETS.find((p) => p.id === "target")!;
    const res = await getPois({ kind: "preset", preset: target }, SD);
    expect(res.source).toBe("bundled");
    expect(res.pois.length).toBeGreaterThan(5);
    expect(calls).toHaveLength(0);
  });
});

describe("live result cache", () => {
  it("reuses a result for the same or a smaller area, not for a new choice", async () => {
    const { getPois } = load();
    const calls = fakeFetch((url) => {
      if (url.includes("photon")) {
        return {
          body: {
            features: [
              {
                geometry: { coordinates: [-117.15, 32.75] },
                properties: { osm_type: "N", osm_id: 1, osm_key: "shop", osm_value: "x", name: "Sprouts" },
              },
              {
                geometry: { coordinates: [-117.0, 33.05] },
                properties: { osm_type: "N", osm_id: 2, osm_key: "shop", osm_value: "x", name: "Sprouts" },
              },
            ],
          },
        };
      }
      throw new Error(`unexpected ${url}`);
    });
    const first = await getPois({ kind: "custom", text: "Sprouts" }, SD);
    expect(first.pois).toHaveLength(2);
    expect(calls).toHaveLength(1);

    const again = await getPois({ kind: "custom", text: "sprouts" }, SD);
    expect(again.pois).toHaveLength(2);
    const zoomed = await getPois(
      { kind: "custom", text: "Sprouts" },
      { kind: "bbox", bbox: { south: 32.7, west: -117.2, north: 32.8, east: -117.1 } }
    );
    expect(zoomed.pois.map((p) => p.id)).toEqual(["node-1"]);
    expect(calls).toHaveLength(1);

    await getPois({ kind: "custom", text: "Panera" }, SD);
    expect(calls).toHaveLength(2);
  });
});
