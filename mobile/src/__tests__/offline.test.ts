import { siteSummary } from "../a11y";
import { Charger } from "../data";
import { isNetworkError, isOffline, OfflineError } from "../offline";

describe("isNetworkError", () => {
  it("knows each platform's wording for an unreachable server", () => {
    for (const m of [
      "Network request failed",
      "Failed to fetch",
      "Load failed",
      "NetworkError when attempting to fetch resource.",
    ]) {
      expect(isNetworkError(new TypeError(m))).toBe(true);
    }
  });

  it("does not count timeouts, busy servers or other errors", () => {
    const abort = new Error("timed out");
    abort.name = "AbortError";
    expect(isNetworkError(abort)).toBe(false);
    expect(isNetworkError(new Error("search server busy (503)"))).toBe(false);
    expect(isNetworkError("Failed to fetch")).toBe(false);
  });

  it("treats an OfflineError as one", () => {
    const e = new OfflineError("No internet connection.");
    expect(isNetworkError(e)).toBe(true);
    expect(isOffline(e)).toBe(true);
    expect(isOffline(new Error("x"))).toBe(false);
  });
});

describe("route planning without a connection", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function load() {
    let mod!: typeof import("../route");
    jest.isolateModules(() => {
      mod = require("../route");
    });
    return mod;
  }

  it("says there is no connection when the place or route server can't be reached", async () => {
    const { resolvePlace, getRoutes } = load();
    (globalThis as any).fetch = jest.fn(async () => {
      throw new TypeError("Network request failed");
    });
    await expect(resolvePlace("Oceanside")).rejects.toMatchObject({ name: "OfflineError" });
    const p = { lat: 33.2, lng: -117.4, label: "A" };
    await expect(getRoutes(p, p)).rejects.toThrow(/No internet connection/);
  });
});

describe("screen reader text for a charger", () => {
  const c: Charger = {
    id: "1",
    name: "Target Encinitas",
    network: "Tesla",
    tesla: true,
    address: "",
    city: "Encinitas",
    zip: "",
    lat: 33,
    lng: -117,
    stalls: 1,
    facilityType: "SHOPPING_CENTER",
  };

  it("reads as words, not dashes", () => {
    const text = siteSummary(c, undefined);
    expect(text).toContain("Target Encinitas, Tesla.");
    expect(text).toContain("1 fast stall");
    expect(text).not.toContain(" - ");
  });

  it("includes the place, the route position and a saved code", () => {
    const m = {
      poi: { id: "p", name: "Target", lat: 33, lng: -117, outline: null },
      distanceM: 40,
      measuredTo: "building" as const,
      match: "at" as const,
    };
    const text = siteSummary(c, m, { charger: c, offRouteM: 800, alongM: 16093.44 }, true);
    expect(text).toMatch(/At Target, /);
    expect(text).toContain("Mile 10.0 of the route");
    expect(text).toContain("Access code saved");
  });
});
