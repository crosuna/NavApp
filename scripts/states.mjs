// Shared by build-data.mjs and build-places.mjs so chargers and bundled brand places always
// cover the same states.
//
//   --states=CA            one state (default)
//   --states=CA,NV,AZ,OR   several
//   --states=all           every state + DC (large: ~4-5x the California bundle)

export const STATE_NAMES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California",
  CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia",
  FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana",
  IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri",
  MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio",
  OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island",
  SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin",
  WY: "Wyoming",
};

// Where the map opens: the first listed state's biggest metro.
const START_VIEWS = {
  CA: { name: "San Diego", lat: 32.7157, lng: -117.1611, latDelta: 0.9 },
  NV: { name: "Las Vegas", lat: 36.1699, lng: -115.1398, latDelta: 0.9 },
  AZ: { name: "Phoenix", lat: 33.4484, lng: -112.074, latDelta: 0.9 },
  OR: { name: "Portland", lat: 45.5152, lng: -122.6784, latDelta: 0.9 },
  WA: { name: "Seattle", lat: 47.6062, lng: -122.3321, latDelta: 0.9 },
  TX: { name: "Dallas", lat: 32.7767, lng: -96.797, latDelta: 0.9 },
  FL: { name: "Orlando", lat: 28.5384, lng: -81.3789, latDelta: 0.9 },
  NY: { name: "New York", lat: 40.7128, lng: -74.006, latDelta: 0.9 },
  IL: { name: "Chicago", lat: 41.8781, lng: -87.6298, latDelta: 0.9 },
  CO: { name: "Denver", lat: 39.7392, lng: -104.9903, latDelta: 0.9 },
  UT: { name: "Salt Lake City", lat: 40.7608, lng: -111.891, latDelta: 0.9 },
  GA: { name: "Atlanta", lat: 33.749, lng: -84.388, latDelta: 0.9 },
};

export function parseStates(argv = process.argv) {
  const arg = argv.find((a) => a.startsWith("--states"));
  const value = arg ? (arg.split("=")[1] ?? argv[argv.indexOf(arg) + 1] ?? "") : "CA";
  if (value.trim().toLowerCase() === "all") return { all: true, codes: Object.keys(STATE_NAMES) };
  const codes = [...new Set(value.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean))];
  const bad = codes.filter((c) => !STATE_NAMES[c]);
  if (!codes.length || bad.length) {
    throw new Error(`Unknown state code(s): ${bad.join(", ") || "(none)"}. Use two-letter codes, e.g. --states=CA,NV`);
  }
  return { all: false, codes };
}

export function regionName({ all, codes }) {
  if (all) return "United States";
  if (codes.length <= 3) return codes.map((c) => STATE_NAMES[c]).join(", ");
  return `${codes.length} states`;
}

// Region record stored in chargers.json. The bbox comes from the data itself.
export function regionFor(states, points) {
  const bbox = { south: 90, west: 180, north: -90, east: -180 };
  for (const p of points) {
    bbox.south = Math.min(bbox.south, p.lat);
    bbox.north = Math.max(bbox.north, p.lat);
    bbox.west = Math.min(bbox.west, p.lng);
    bbox.east = Math.max(bbox.east, p.lng);
  }
  const round = (n) => Math.round(n * 100) / 100;
  for (const k of Object.keys(bbox)) bbox[k] = round(bbox[k]);
  const first = states.all ? "CA" : states.codes[0];
  let initialView = START_VIEWS[first];
  if (!initialView) {
    const mine = points.filter((p) => p.state === first);
    const pts = mine.length ? mine : points;
    initialView = {
      name: STATE_NAMES[first],
      lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length,
      lng: pts.reduce((s, p) => s + p.lng, 0) / pts.length,
      latDelta: 2.5,
    };
  }
  return {
    name: regionName(states),
    state: states.all ? "US" : states.codes.join(","),
    states: states.codes,
    bbox,
    initialView,
  };
}

// "1.3 MB" for the build logs.
export async function fileSize(file) {
  const { stat } = await import("node:fs/promises");
  const bytes = (await stat(file)).size;
  return bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e3)} KB`;
}

// Chargers and bundled places should cover the same states; say so if the other file
// was built for different ones. Never fails the build.
export async function compareStates(otherFile, label, statesOf, mine) {
  const { readFile } = await import("node:fs/promises");
  let theirs;
  try {
    theirs = statesOf(JSON.parse(await readFile(otherFile, "utf8")));
  } catch {
    return;
  }
  const a = [...mine].sort().join(",");
  const b = [...theirs].sort().join(",");
  if (a !== b) {
    console.warn(
      `Note: ${label} covers ${b}, this file covers ${a}. Rebuild ${label} with --states=${mine.join(",")} ` +
        `so bundled brands match the chargers.`
    );
  }
  return a === b;
}

// Overpass area filter for build-places: one ISO 3166-2 area per state.
export function overpassAreaRegex(states) {
  return `^US-(${states.codes.join("|")})$`;
}
