// Builds mobile/data/sites.json from free sources:
//   - NREL / NLR Alternative Fuel Stations API: Tesla Supercharger sites, stall count, facility type
//   - OpenStreetMap (Overpass API): Target store locations
// Each Supercharger is flagged "at" or "near" a Target by straight-line distance.
//
// Usage (PowerShell, from the NavApp folder):
//   node scripts/build-data.mjs
//   $env:NLR_API_KEY = "<key>"; node scripts/build-data.mjs   # optional; DEMO_KEY is rate limited
//
// Free NLR key: https://developer.nlr.gov/signup/

import { writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_FILE = resolve(ROOT, "mobile", "data", "sites.json");

// San Diego region: downtown center, 40 mile radius.
const REGION = {
  name: "San Diego",
  center: { lat: 32.7157, lng: -117.1611 },
  radiusMiles: 40,
};

// Distance thresholds from charger to Target store.
// OSM maps some stores as a building outline (measure to the nearest wall) and some as a single
// point (measure to the point, which sits mid-building, so allow more distance).
const THRESHOLDS = {
  outline: { at: 200, near: 500 }, // meters from building edge (big shared lots)
  point: { at: 250, near: 600 }, // meters from store point
};

const OVERPASS_URLS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

const NLR_KEY = process.env.NLR_API_KEY || process.env.NREL_API_KEY || "DEMO_KEY";
const USER_AGENT = "navapp-data-build/0.1";

function haversineMeters(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Distance in meters from point p to a closed polygon outline; 0 if p is inside.
// Uses a local flat projection around p, accurate at store scale.
function distanceToOutlineMeters(p, outline) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const cosLat = Math.cos(toRad(p.lat));
  const pts = outline.map(([lat, lng]) => [
    toRad(lng - p.lng) * R * cosLat,
    toRad(lat - p.lat) * R,
  ]);

  let inside = false;
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > 0 !== yj > 0 && 0 < ((xj - xi) * (0 - yi)) / (yj - yi) + xi) inside = !inside;
    const dx = xj - xi;
    const dy = yj - yi;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(xi * dx + yi * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(xi + t * dx, yi + t * dy));
  }
  return inside ? 0 : best;
}

async function overpass(query) {
  let lastErr;
  for (const url of OVERPASS_URLS) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "User-Agent": USER_AGENT,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: "data=" + encodeURIComponent(query),
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 80)}`);
        return JSON.parse(text);
      } catch (err) {
        lastErr = err;
        console.warn(`Overpass ${url} attempt ${attempt} failed: ${err.message}`);
        await new Promise((r) => setTimeout(r, 3000 * attempt));
      }
    }
  }
  throw new Error(`Overpass request failed: ${lastErr?.message}`);
}

// Bounding box that contains the region circle, for the Overpass query.
function regionBbox({ center, radiusMiles }) {
  const km = radiusMiles * 1.609344;
  const dLat = km / 111.32;
  const dLng = km / (111.32 * Math.cos((center.lat * Math.PI) / 180));
  return {
    south: center.lat - dLat,
    west: center.lng - dLng,
    north: center.lat + dLat,
    east: center.lng + dLng,
  };
}

// "San Diego, CA - Friars Road - Tesla Supercharger" -> "Friars Road".
// Names that are only "City, CA" fall back to the street address.
function displayName(s) {
  let name = s.station_name
    .replace(/\s*-\s*Tesla Supercharger\b.*$/i, "")
    .replace(/^[^-]+,\s*[A-Z]{2}\s*-\s*/, "")
    .trim();
  if (!name || /^[^,]+,\s*[A-Z]{2}$/.test(name)) name = s.street_address || s.station_name;
  return name;
}

async function fetchSuperchargers() {
  const params = new URLSearchParams({
    api_key: NLR_KEY,
    latitude: String(REGION.center.lat),
    longitude: String(REGION.center.lng),
    radius: String(REGION.radiusMiles),
    fuel_type: "ELEC",
    ev_network: "Tesla",
    status: "all",
    limit: "200",
  });
  const url = `https://developer.nlr.gov/api/alt-fuel-stations/v1/nearest.json?${params}`;
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`NLR request failed: ${res.status} ${await res.text()}`);
  const json = await res.json();

  return json.fuel_stations
    .filter((s) => (s.ev_dc_fast_num ?? 0) > 0)
    .map((s) => ({
      id: `nlr-${s.id}`,
      name: displayName(s),
      fullName: s.station_name,
      address: s.street_address,
      city: s.city,
      zip: s.zip,
      lat: s.latitude,
      lng: s.longitude,
      stalls: s.ev_dc_fast_num,
      facilityType: s.facility_type || null,
      status: s.status_code, // E = open, P = planned, T = temporarily unavailable
      hours: s.access_days_time || null,
      pricing: s.ev_pricing || null,
      connectors: s.ev_connector_types || [],
      openDate: s.open_date || null,
      lastConfirmed: s.date_last_confirmed || null,
    }));
}

async function fetchTargets() {
  const b = regionBbox(REGION);
  const query = `[out:json][timeout:60];
nwr["brand"="Target"]["shop"](${b.south},${b.west},${b.north},${b.east});
out geom tags;`;
  const json = await overpass(query);

  return json.elements
    .map((e) => {
      // Ways come with their outline; use its average as the display point.
      const outline =
        e.type === "way" && Array.isArray(e.geometry) && e.geometry.length >= 3
          ? e.geometry.map((g) => [g.lat, g.lon])
          : null;
      const lat = e.lat ?? (outline ? outline.reduce((s, p) => s + p[0], 0) / outline.length : e.center?.lat);
      const lng = e.lon ?? (outline ? outline.reduce((s, p) => s + p[1], 0) / outline.length : e.center?.lon);
      if (lat == null || lng == null) return null;
      const t = e.tags || {};
      const street = [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" ");
      return {
        id: `osm-${e.type}-${e.id}`,
        name: t.name || "Target",
        branch: t.branch || null,
        address: street || null,
        city: t["addr:city"] || null,
        lat,
        lng,
        outline,
      };
    })
    .filter((t) => t && haversineMeters(REGION.center, t) <= REGION.radiusMiles * 1609.344);
}

function linkTargets(sites, targets) {
  return sites.map((site) => {
    // Pick the Target with the best match (score = distance / its "near" threshold), so
    // outline and point stores compare fairly.
    let best = null;
    for (const t of targets) {
      const kind = t.outline ? "outline" : "point";
      const d = t.outline ? distanceToOutlineMeters(site, t.outline) : haversineMeters(site, t);
      const score = d / THRESHOLDS[kind].near;
      if (!best || score < best.score) best = { t, kind, d, score };
    }
    let targetMatch = "none";
    if (best && best.d <= THRESHOLDS[best.kind].at) targetMatch = "at";
    else if (best && best.d <= THRESHOLDS[best.kind].near) targetMatch = "near";
    return {
      ...site,
      targetMatch,
      nearestTarget: best
        ? {
            id: best.t.id,
            name: best.t.name,
            branch: best.t.branch,
            address: best.t.address,
            lat: best.t.lat,
            lng: best.t.lng,
            distanceM: Math.round(best.d),
            measuredTo: best.kind === "outline" ? "building" : "point",
          }
        : null,
    };
  });
}

async function main() {
  console.log(`Region: ${REGION.name}, ${REGION.radiusMiles} mi`);
  const [sites, targets] = await Promise.all([fetchSuperchargers(), fetchTargets()]);
  console.log(`Superchargers: ${sites.length}  Targets: ${targets.length}`);

  const linked = linkTargets(sites, targets).sort((a, b) => a.name.localeCompare(b.name));
  const atCount = linked.filter((s) => s.targetMatch === "at").length;
  const nearCount = linked.filter((s) => s.targetMatch === "near").length;
  console.log(`At a Target: ${atCount}  Near a Target: ${nearCount}`);

  const out = {
    generatedAt: new Date().toISOString(),
    region: REGION,
    thresholds: THRESHOLDS,
    sources: {
      sites: "NREL/NLR Alternative Fuel Stations API",
      targets: "OpenStreetMap contributors (ODbL), via Overpass API",
    },
    sites: linked,
    // Outlines are only needed for matching; keep the app bundle small.
    targets: targets.map(({ outline, ...t }) => t),
  };

  await mkdir(dirname(OUT_FILE), { recursive: true });
  await writeFile(OUT_FILE, JSON.stringify(out, null, 2) + "\n", "utf8");
  console.log(`Wrote ${OUT_FILE}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
