// Builds mobile/data/chargers.json: every open, public DC fast charging station in the chosen
// states, from the NREL / NLR Alternative Fuel Stations API (free).
// Places of interest (Target, Costco, coffee, ...) are NOT built in: the app looks them up live
// from OpenStreetMap for whatever the user picks.
//
// Usage (PowerShell, from the NavApp folder):
//   node scripts/build-data.mjs                       # California (default)
//   node scripts/build-data.mjs --states=CA,NV,AZ,OR  # several states
//   node scripts/build-data.mjs --states=all          # whole US (large bundle)
//   $env:NLR_API_KEY = "<key>"; node scripts/build-data.mjs   # DEMO_KEY allows ~10 calls/hour
// Build bundled brand places for the same states: node scripts/build-places.mjs --states=...
//
// --save-raw=<file> keeps the API answer; --from-file=<file> rebuilds from it without calling
// the API (handy while the demo key is rate limited). --out=<file> writes somewhere else.
//
// Free NLR key: https://developer.nlr.gov/signup/

import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareStates, fileSize, parseStates, regionFor } from "./states.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_ARG = process.argv.find((a) => a.startsWith("--out="));
const OUT_FILE = OUT_ARG ? resolve(OUT_ARG.slice(6)) : resolve(ROOT, "mobile", "data", "chargers.json");
const OLD_FILE = resolve(ROOT, "mobile", "data", "sites.json");
const PLACES_FILE = resolve(ROOT, "mobile", "data", "places.json");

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
// "Bakersfield, CA – Copus Road" -> "Copus Road" (en or em dash works like "-")
// "America's Best Value Inn (Dunnigan, CA)" -> "America's Best Value Inn"
// Names that are only "City, CA" fall back to the street address.
const DASH = "[-\u2013\u2014]";
const CITY_PREFIX = new RegExp(`^[^\u2013\u2014-]+,\\s*[A-Z]{2}\\s*${DASH}\\s*`);
const TESLA_SUFFIX = new RegExp(`\\s*${DASH}\\s*Tesla Supercharger\\b.*$`, "i");

export function displayName(s) {
  let name = s.station_name
    .replace(TESLA_SUFFIX, "")
    .replace(CITY_PREFIX, "")
    .replace(/\s*\([^()]*,\s*[A-Z]{2}\)\s*$/, "")
    .trim();
  if (!name || /^[^,]+,\s*[A-Z]{2}$/.test(name)) name = s.street_address || s.station_name;
  return name;
}

function argValue(name) {
  const arg = process.argv.find((a) => a.startsWith(`--${name}`));
  if (!arg) return null;
  return arg.split("=")[1] ?? process.argv[process.argv.indexOf(arg) + 1] ?? null;
}

async function fetchStations(states) {
  const fromFile = argValue("from-file");
  if (fromFile) {
    console.log(`Reading ${fromFile} (no API call)`);
    return JSON.parse(await readFile(fromFile, "utf8"));
  }
  const params = new URLSearchParams({
    api_key: NLR_KEY,
    fuel_type: "ELEC",
    ev_charging_level: "dc_fast",
    status: "E",
    access: "public",
    limit: "all",
  });
  if (!states.all) params.set("state", states.codes.join(","));
  const url = `https://developer.nlr.gov/api/alt-fuel-stations/v1.json?${params}`;
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after"));
    throw new Error(
      `NLR rate limit reached${wait ? ` (retry in about ${Math.ceil(wait / 3600)} h)` : ""}. ` +
        `Get a free key at https://developer.nlr.gov/signup/ and set $env:NLR_API_KEY.`
    );
  }
  if (!res.ok) throw new Error(`NLR request failed: ${res.status} ${await res.text()}`);
  const json = await res.json();
  const saveRaw = argValue("save-raw");
  if (saveRaw) {
    await writeFile(saveRaw, JSON.stringify(json), "utf8");
    console.log(`Saved API answer to ${saveRaw}`);
  }
  return json;
}

async function fetchChargers(states) {
  const json = await fetchStations(states);
  const wanted = new Set(states.codes);

  return json.fuel_stations
    .filter((s) => (s.ev_dc_fast_num ?? 0) > 0 && (states.all || wanted.has(s.state)))
    .map((s) => {
      const out = {
        id: `nlr-${s.id}`,
        name: displayName(s),
        network: networkName(s.ev_network),
        tesla: s.ev_network === "Tesla",
        address: s.street_address,
        city: s.city,
        state: s.state,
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
// The numbering is dropped only when the merged listings differ by it alone, so names
// that end in a number of their own ("12411 CA-33", "1122 Highway 41") stay whole.
const NUMBERING = /\s*(?:#|No\.?)?\s*\d{1,2}$/i;

export function mergeSameSite(chargers) {
  const groups = new Map();
  for (const c of chargers) {
    const key = `${c.network}|${Math.round(c.lat * 2500)}|${Math.round(c.lng * 2500)}`;
    const g = groups.get(key);
    if (!g) {
      groups.set(key, { site: { ...c, connectors: [...(c.connectors || [])] }, names: [c.name] });
      continue;
    }
    g.site.stalls += c.stalls;
    for (const t of c.connectors || []) if (!g.site.connectors.includes(t)) g.site.connectors.push(t);
    g.names.push(c.name);
    // Keep the shortest name.
    if (c.name.length < g.site.name.length) g.site.name = c.name;
  }
  return [...groups.values()].map(({ site, names }) => {
    const bases = new Set(names.map((n) => n.replace(NUMBERING, "").trim()));
    const [base] = bases;
    if (names.length > 1 && bases.size === 1 && base && names.some((n) => NUMBERING.test(n))) site.name = base;
    if (!site.connectors.length) delete site.connectors;
    return site;
  });
}

async function main() {
  const states = parseStates();
  console.log(`States: ${states.all ? "all" : states.codes.join(", ")}`);
  const raw = await fetchChargers(states);
  if (!raw.length) throw new Error("No DC fast chargers found; nothing written.");
  const chargers = mergeSameSite(raw).sort((a, b) => a.name.localeCompare(b.name));
  console.log(`Stations: ${raw.length}, merged into sites: ${chargers.length}`);
  const tesla = chargers.filter((c) => c.tesla).length;
  console.log(`DC fast chargers: ${chargers.length} (Tesla ${tesla}, other ${chargers.length - tesla})`);

  const out = {
    generatedAt: new Date().toISOString(),
    region: regionFor(states, chargers),
    source: "NREL/NLR Alternative Fuel Stations API",
    chargers,
  };

  await mkdir(dirname(OUT_FILE), { recursive: true });
  await writeFile(OUT_FILE, JSON.stringify(out) + "\n", "utf8");
  if (!OUT_ARG) await rm(OLD_FILE, { force: true });
  console.log(`Wrote ${OUT_FILE} (${await fileSize(OUT_FILE)})`);
  if (!OUT_ARG) await compareStates(PLACES_FILE, "places.json", (j) => j.states ?? ["CA"], states.codes);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
