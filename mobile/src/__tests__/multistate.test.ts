// The app with a charger file built for several states (as build-data.mjs writes it).
// (jest.mock is hoisted above the import.)
import { cityLabel, data, filterNetwork, searchChargers } from "../data";
jest.mock("../../data/chargers.json", () => ({
  generatedAt: "2026-12-15T00:00:00.000Z",
  region: {
    name: "Nevada, California",
    state: "NV,CA",
    states: ["NV", "CA"],
    bbox: { south: 32.7, west: -119.8, north: 36.8, east: -114.9 },
    initialView: { name: "Las Vegas", lat: 36.1699, lng: -115.1398, latDelta: 0.9 },
  },
  source: "test",
  chargers: [
    { id: "a", name: "Fresno Mall", network: "ChargePoint", tesla: false, address: "1 A St", city: "Fresno", state: "CA", zip: "93701", lat: 36.8, lng: -119.79, stalls: 2 },
    { id: "b", name: "Henderson Plaza", network: "Tesla Supercharger", tesla: true, address: "2 B St", city: "Henderson", state: "NV", zip: "89002", lat: 36.04, lng: -114.98, stalls: 8 },
  ],
}));

describe("charger data for several states", () => {
  it("shows the state with the city", () => {
    expect(cityLabel(data.chargers[0])).toBe("Fresno, CA");
    expect(cityLabel(data.chargers[1])).toBe("Henderson, NV");
  });

  it("can be filtered by state code", () => {
    expect(searchChargers(data.chargers, "nv").map((c) => c.id)).toEqual(["b"]);
    expect(searchChargers(data.chargers, "fresno ca").map((c) => c.id)).toEqual(["a"]);
  });

  it("keeps the network filter and start view", () => {
    expect(filterNetwork(data.chargers, "tesla").map((c) => c.id)).toEqual(["b"]);
    expect(data.region.initialView.name).toBe("Las Vegas");
  });
});
