// Builds mobile/data/chargers.json: every open, public DC fast charging station in one state,
// from the NREL / NLR Alternative Fuel Stations API (free).
// Places of interest (Target, Costco, coffee, ...) are NOT built in: the app looks them up live
// from OpenStreetMap for whatever the user picks.
//
// Usage (PowerShell, from the NavApp folder):
//   node scripts/build-data.mjs
//   $env:NLR_API_KEY = "<key>"; node scripts/build-data.mjs   # optional; DEMO_KEY is rate limited
//
// Free NLR key: https://developer.nlr.gov/signup/

import { writeFile, mkdir, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_FILE = resolve(ROOT, "mobile", "data", "chargers.json");
const OLD_FILE = resolve(ROOT, "mobile", "data", "sites.json");

const REGION = {
  name: "California",
  state: "CA",
  // south, west, north, east
  bbox: { south: 32.53, west: -124.48, north: 42.01, east: -114.13 },
  initialView: { name: "San Diego", lat: 32.7157, lng: -117.1611, latDelta: 0.9 },
};

const NLR_KEY = process.env.NLR_API_KEY || process.env.NREL_API_KEY || "DEMO_KEY";
const USER_AGENT = "navapp-data-build/0.1";

// Friendly network names; anything else is title-cased.
const NETWORK_NAMES = {
  Tesla: "Tesla Supercharger",
  "ChargePoint Network": "ChargePoint",
  "eVgo Network": "EVgo",
  "Electrify America": "Electrify America",
  "Non-Networked": "Non-networked",
  "Blink Network": "Blink",
  EVCS: "EVCS",
  "EV Connect": "EV Connect",
  IONNA: "IONNA",
  EVGATEWAY: "EV Gateway",
};

function networkName(raw) {
  if (!raw) return "Unknown";
  if (NETWORK_NAMES[raw]) return NETWORK_NAMES[raw];
  return raw
    .toLowerCase()
    .split(/[_\s]+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

// "San Diego, CA - Friars Road - Tesla Supercharger" -> "Friars Road"
// "America's Best Value Inn (Dunnigan, CA)" -> "America's Best Value Inn"
// Names that are only "City, CA" fall back to the street address.
function displayName(s) {
  let name = s.station_name
    .replace(/\s*-\s*Tesla Supercharger\b.*$/i, "")
    .replace(/^[^-]+,\s*[A-Z]{2}\s*-\s*/, "")
    .replace(/\s*\([^()]*,\s*[A-Z]{2}\)\s*$/, "")
    .trim();
  if (!name || /^[^,]+,\s*[A-Z]{2}$/.test(name)) name = s.street_address || s.station_name;
  return name;
}

async function fetchChargers() {
  const params = new URLSearchParams({
    api_key: NLR_KEY,
    fuel_type: "ELEC",
    state: REGION.state,
    status: "E",
    access: "public",
    limit: "all",
  });
  const url = `https://developer.nlr.gov/api/alt-fuel-stations/v1.json?${params}`;
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`NLR request failed: ${res.status} ${await res.text()}`);
  const json = await res.json();

  return json.fuel_stations
    .filter((s) => (s.ev_dc_fast_num ?? 0) > 0)
    .map((s) => {
      const out = {
        id: `nlr-${s.id}`,
        name: displayName(s),
        network: networkName(s.ev_network),
        tesla: s.ev_network === "Tesla",
        address: s.street_address,
        city: s.city,
        zip: s.zip,
        lat: s.latitude,
        lng: s.longitude,
        stalls: s.ev_dc_fast_num,
        facilityType: s.facility_type || null,
        hours: s.access_days_time || null,
        pricing: s.ev_pricing || null,
        connectors: s.ev_connector_types || [],
      };
      // Drop empty fields to keep the bundle small.
      for (const k of Object.keys(out)) {
        if (out[k] === null || (Array.isArray(out[k]) && out[k].length === 0)) delete out[k];
      }
      return out;
    });
}

// Some networks list each charger as its own station ("STATION 1", "STATION 2", ...).
// Merge same-network stations within about 40 m into one site and add up the stalls.
function mergeSameSite(chargers) {
  const groups = new Map();
  for (const c of chargers) {
    const key = `${c.network}|${Math.round(c.lat * 2500)}|${Math.round(c.lng * 2500)}`;
    const g = groups.get(key);
    if (!g) {
      groups.set(key, { ...c, connectors: [...(c.connectors || [])] });
      continue;
    }
    g.stalls += c.stalls;
    for (const t of c.connectors || []) if (!g.connectors.includes(t)) g.connectors.push(t);
    // Keep the shortest name; drop trailing numbering.
    if (c.name.length < g.name.length) g.name = c.name;
  }
  return [...groups.values()].map((g) => {
    g.name = g.name.replace(/\s*(#|No\.?\s*)?\d{1,2}$/i, "").trim() || g.name;
    if (!g.connectors.length) delete g.connectors;
    return g;
  });
}

async function main() {
  console.log(`Region: ${REGION.name}`);
  const raw = await fetchChargers();
  const chargers = mergeSameSite(raw).sort((a, b) => a.name.localeCompare(b.name));
  console.log(`Stations: ${raw.length}, merged into sites: ${chargers.length}`);
  const tesla = chargers.filter((c) => c.tesla).length;
  console.log(`DC fast chargers: ${chargers.length} (Tesla ${tesla}, other ${chargers.length - tesla})`);

  const out = {
    generatedAt: new Date().toISOString(),
    region: REGION,
    source: "NREL/NLR Alternative Fuel Stations API",
    chargers,
  };

  await mkdir(dirname(OUT_FILE), { recursive: true });
  await writeFile(OUT_FILE, JSON.stringify(out) + "\n", "utf8");
  await rm(OLD_FILE, { force: true });
  console.log(`Wrote ${OUT_FILE}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
