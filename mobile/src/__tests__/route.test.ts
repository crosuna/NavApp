import { Charger } from "../data";
import { corridor, distanceToLine, formatDuration, formatMiles, LatLng, longestGap } from "../route";

const LAT = 34;
const M_LAT = 1 / 111320;
const M_LNG = 1 / (111320 * Math.cos((LAT * Math.PI) / 180));

// A straight 10 km route heading east.
const line: LatLng[] = Array.from({ length: 11 }, (_, i) => ({ lat: LAT, lng: -118 + i * 1000 * M_LNG }));

function charger(id: string, northM: number, eastM: number): Charger {
  return {
    id,
    name: id,
    network: "x",
    tesla: false,
    address: "",
    city: "",
    zip: "",
    stalls: 4,
    lat: LAT + northM * M_LAT,
    lng: -118 + eastM * M_LNG,
  };
}

describe("distanceToLine", () => {
  it("gives the distance off the route and how far along it is", () => {
    const { offM, alongM } = distanceToLine(charger("c", 1000, 4500), line);
    expect(offM).toBeGreaterThan(990);
    expect(offM).toBeLessThan(1010);
    expect(alongM).toBeGreaterThan(4480);
    expect(alongM).toBeLessThan(4520);
  });

  it("measures past the end to the end point", () => {
    const { offM } = distanceToLine(charger("c", 0, 13000), line);
    expect(offM).toBeGreaterThan(2980);
    expect(offM).toBeLessThan(3020);
  });
});

describe("corridor", () => {
  it("keeps chargers within the distance, in route order", () => {
    const list = [
      charger("late", 200, 9000),
      charger("far", 5000, 5000),
      charger("early", -300, 1000),
      charger("mid", 100, 5000),
    ];
    const hits = corridor(list, line, 1609);
    expect(hits.map((h) => h.charger.id)).toEqual(["early", "mid", "late"]);
  });
});

describe("formatting", () => {
  it("formats miles", () => {
    expect(formatMiles(1609.344 * 2.25)).toBe("2.3 mi");
    expect(formatMiles(1609.344 * 120.4)).toBe("120 mi");
  });
  it("formats durations", () => {
    expect(formatDuration(45 * 60)).toBe("45 min");
    expect(formatDuration(143 * 60)).toBe("2 h 23 min");
  });
});

describe("longestGap", () => {
  it("counts start, between stops and end", () => {
    expect(longestGap([30, 50, 120], 150)).toBe(70);
    expect(longestGap([90], 100)).toBe(90);
    expect(longestGap([10], 100)).toBe(90);
  });
  it("is the whole route with no stops", () => {
    expect(longestGap([], 100)).toBe(100);
  });
  it("does not care about order", () => {
    expect(longestGap([120, 30, 50], 150)).toBe(70);
  });
});
