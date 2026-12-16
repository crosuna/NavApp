// The live place lookup falls through servers in order. These tests replace fetch with a fake
// network, so they never touch the real (free, rate-limited) services.
jest.setTimeout(30000);

import { fakeFetch, loadPoi as load } from "./fakeNet";

const SD = { kind: "bbox" as const, bbox: { south: 32.6, west: -117.3, north: 33.1, east: -116.9 } };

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
    const calls = fakeFetch(async (url) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 20));
      inFlight--;
      if (!url.includes("photon")) throw new Error(`unexpected ${url}`);
      if (calls.length > 1) return { status: 503 };
      // A full page of 50: the area must be split into quarters.
      const features = Array.from({ length: 50 }, (_, i) => ({
        geometry: { coordinates: [-117.2 + i * 0.005, 32.7 + i * 0.005] },
        properties: { osm_type: "N", osm_id: i, osm_key: "amenity", osm_value: "fast_food", name: "McDonald's" },
      }));
      return { body: { features } };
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
    // Overpass refuses the connection (as from a blocked network), Nominatim is busy.
    fakeFetch((url) => (url.includes("interpreter") ? { fail: true } : { status: 503 }));
    const coffee = PRESETS.find((p) => p.id === "coffee")!;
    const err = await getPois({ kind: "preset", preset: coffee }, SD).catch((e) => e);
    expect(err.name).not.toBe("OfflineError");
    expect(err.message).toMatch(/Place lookup failed: search server busy \(503\)/);
  });
});

describe("no connection", () => {
  it("says so when no server can be reached, and does not hold it against them", async () => {
    const { getPois, PRESETS } = load();
    fakeFetch(() => ({ fail: true }));
    const coffee = PRESETS.find((p) => p.id === "coffee")!;
    const err = await getPois({ kind: "preset", preset: coffee }, SD).catch((e) => e);
    expect(err.name).toBe("OfflineError");
    expect(err.message).toMatch(/No internet connection/);

    // Back online: the first server is asked again, not skipped as "down".
    const calls = fakeFetch((url) => {
      if (url.includes("interpreter")) return { body: { elements: [] } };
      throw new Error(`unexpected ${url}`);
    });
    const res = await getPois({ kind: "preset", preset: coffee }, SD);
    expect(res.source).toBe("Overpass");
    expect(calls[0]).toContain("interpreter");
  });

  it("is the same for a typed name, and not when one server answers", async () => {
    const { getPois } = load();
    fakeFetch(() => ({ fail: true }));
    const err = await getPois({ kind: "custom", text: "Sprouts" }, SD).catch((e) => e);
    expect(err.name).toBe("OfflineError");

    // Photon unreachable but Nominatim answers: a normal (empty) result.
    fakeFetch((url) => (url.includes("photon") ? { fail: true } : { body: [] }));
    const res = await getPois({ kind: "custom", text: "Panera" }, SD);
    expect(res.source).toBe("Nominatim");
  });
});

describe("Overpass manners", () => {
  // Overpass answers after `ms`, or fails at once if the request is cancelled.
  function slowOverpass(ms: number) {
    const calls: { url: string; body: string; start: number; end?: number }[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    (globalThis as any).fetch = jest.fn((url: string, init?: RequestInit) => {
      if (!url.includes("interpreter")) return Promise.reject(new Error(`unexpected ${url}`));
      const call = { url, body: decodeURIComponent(String(init?.body ?? "")), start: Date.now() } as (typeof calls)[0];
      calls.push(call);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise((resolve, reject) => {
        const done = () => {
          inFlight--;
          call.end = Date.now();
        };
        const t = setTimeout(() => {
          done();
          const text = JSON.stringify({ elements: [{ type: "node", id: 1, lat: 32.75, lon: -117.15, tags: { name: "X" } }] });
          resolve({ ok: true, status: 200, text: async () => text } as Response);
        }, ms);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(t);
          done();
          const e = new Error("aborted");
          e.name = "AbortError";
          reject(e);
        });
      });
    });
    return { calls, maxInFlight: () => maxInFlight };
  }

  it("cancels a superseded lookup, runs one query at a time and keeps the server in use", async () => {
    const { getPois, PRESETS } = load();
    const net = slowOverpass(300);
    const preset = (id: string) => ({ kind: "preset" as const, preset: PRESETS.find((p) => p.id === id)! });

    const first = getPois(preset("coffee"), SD);
    await new Promise((r) => setTimeout(r, 50)); // first query is on its way
    const second = getPois(preset("restaurant"), SD);
    const third = getPois(preset("gym"), SD); // replaces the second before it is sent

    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    const res = await third;
    expect(res.source).toBe("Overpass");

    // The cancelled second lookup never reached the server; queries never overlapped and
    // were spaced out.
    expect(net.calls.map((c) => /fitness_centre/.test(c.body) ? "gym" : /cafe/.test(c.body) ? "coffee" : "other")).toEqual([
      "coffee",
      "gym",
    ]);
    expect(net.maxInFlight()).toBe(1);
    expect(net.calls[1].start - net.calls[0].end!).toBeGreaterThanOrEqual(1900);

    // A cancelled query is not a server failure: the next lookup still asks Overpass first.
    net.calls.length = 0;
    await getPois(preset("mall"), SD);
    expect(net.calls).toHaveLength(1);
  });

  it("asks the server to stop when the app stops waiting", async () => {
    const { getPois, PRESETS, overpassTimeoutS } = load();
    const net = slowOverpass(10);
    const coffee = PRESETS.find((p) => p.id === "coffee")!;
    await getPois({ kind: "preset", preset: coffee }, SD);
    const t = Number(net.calls[0].body.match(/\[timeout:(\d+)\]/)![1]);
    // Category searches give Overpass 28 s before trying Nominatim.
    expect(t).toBeLessThanOrEqual(26);
    expect(t).toBeGreaterThanOrEqual(20);
    expect(overpassTimeoutS(3000)).toBe(5);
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

describe("Overpass mirrors", () => {
  it("asks the other mirror first after one could not be reached", async () => {
    const { getPois, PRESETS, overpassMirrors } = load();
    const coffee = PRESETS.find((p) => p.id === "coffee")!;
    const restaurant = PRESETS.find((p) => p.id === "restaurant")!;
    const [main, mirror] = overpassMirrors();
    const answer = { body: { elements: [{ type: "node", id: 1, lat: 32.75, lon: -117.15, tags: { name: "Bean" } }] } };
    const calls = fakeFetch((url) => (url === main ? { fail: true } : answer));

    const first = await getPois({ kind: "preset", preset: coffee }, SD);
    expect(first.source).toBe("Overpass");
    expect(calls).toEqual([main, mirror]);

    // The unreachable one goes to the back of the line for a while.
    expect(overpassMirrors()).toEqual([mirror, main]);
    calls.length = 0;
    await getPois({ kind: "preset", preset: restaurant }, SD);
    expect(calls).toEqual([mirror]);

    // After ten minutes it is tried first again.
    expect(overpassMirrors(Date.now() + 11 * 60 * 1000)).toEqual([main, mirror]);
  });
});
