import { Charger } from "../data";
import { matchChargers, Poi, THRESHOLDS } from "../poi";

const LAT = 32.7;
const LNG = -117.1;
const M_LAT = 1 / 111320; // degrees per meter, north-south
const M_LNG = 1 / (111320 * Math.cos((LAT * Math.PI) / 180)); // east-west

function charger(id: string, northM: number, eastM: number): Charger {
  return {
    id,
    name: id,
    network: "Tesla Supercharger",
    tesla: true,
    address: "",
    city: "",
    zip: "",
    stalls: 8,
    lat: LAT + northM * M_LAT,
    lng: LNG + eastM * M_LNG,
  };
}

// A 100 m x 100 m store centered on (LAT, LNG).
const store: Poi = {
  id: "way-1",
  name: "Store",
  lat: LAT,
  lng: LNG,
  outline: [
    [LAT + 50 * M_LAT, LNG - 50 * M_LNG],
    [LAT + 50 * M_LAT, LNG + 50 * M_LNG],
    [LAT - 50 * M_LAT, LNG + 50 * M_LNG],
    [LAT - 50 * M_LAT, LNG - 50 * M_LNG],
  ],
};

const point: Poi = { id: "node-1", name: "Cafe", lat: LAT, lng: LNG, outline: null };

describe("matchChargers with a building outline", () => {
  it("is 'at' with distance 0 inside the building", () => {
    const m = matchChargers([charger("in", 10, 10)], [store]).get("in");
    expect(m).toMatchObject({ match: "at", distanceM: 0, measuredTo: "building" });
  });

  it("measures to the nearest wall, not the center", () => {
    // 200 m east of center = 150 m from the east wall.
    const m = matchChargers([charger("c", 0, 200)], [store]).get("c");
    expect(m?.match).toBe("at");
    expect(m?.distanceM).toBeGreaterThanOrEqual(149);
    expect(m?.distanceM).toBeLessThanOrEqual(151);
  });

  it("is 'near' between the at and near thresholds", () => {
    const wall = (THRESHOLDS.outline.at + THRESHOLDS.outline.near) / 2;
    const m = matchChargers([charger("c", 0, 50 + wall)], [store]).get("c");
    expect(m?.match).toBe("near");
  });

  it("does not match past the near threshold", () => {
    const m = matchChargers([charger("c", 0, 50 + THRESHOLDS.outline.near + 20)], [store]);
    expect(m.size).toBe(0);
  });
});

describe("matchChargers with a point place", () => {
  it.each([
    [THRESHOLDS.point.at - 10, "at"],
    [THRESHOLDS.point.near - 10, "near"],
  ])("%d m away is %s", (dist, expected) => {
    const m = matchChargers([charger("c", dist, 0)], [point]).get("c");
    expect(m).toMatchObject({ match: expected, measuredTo: "point" });
  });

  it("does not match past the near threshold", () => {
    expect(matchChargers([charger("c", THRESHOLDS.point.near + 10, 0)], [point]).size).toBe(0);
  });

  it("picks the closer of two places", () => {
    const far: Poi = { ...point, id: "node-2", name: "Far", lat: LAT + 400 * M_LAT };
    const m = matchChargers([charger("c", 300, 0)], [point, far]).get("c");
    expect(m?.poi.id).toBe("node-2");
  });

  it("returns nothing when there are no places", () => {
    expect(matchChargers([charger("c", 0, 0)], []).size).toBe(0);
  });
});
