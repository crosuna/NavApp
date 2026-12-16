// Builds mobile/data/places.json: locations for the brand presets marked "bundled" in
// mobile/data/place-presets.json, in the chosen states, from OpenStreetMap (Overpass, free).
// Bundled brands load instantly in the app; other presets and typed searches are looked up live.
//
// Usage (PowerShell, from the NavApp folder):
//   node scripts/build-places.mjs                    # California (default)
//   node scripts/build-places.mjs --states=CA,NV,AZ  # use the same states as build-data.mjs
//   node scripts/build-places.mjs --only=innout      # rebuild one brand, keep the rest
//   --out=<file> writes somewhere else (default mobile/data/places.json)
// Public Overpass servers are often busy; a full run can take several minutes. Several
// states are asked for a few at a time, so one huge query can't time out the whole run.

import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareStates, fileSize, overpassAreaRegex, parseStates } from "./states.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PRESETS_FILE = resolve(ROOT, "mobile", "data", "place-presets.json");
const OUT_ARG = process.argv.find((a) => a.startsWith("--out="));
const OUT_FILE = OUT_ARG ? resolve(OUT_ARG.slice(6)) : resolve(ROOT, "mobile", "data", "places.json");
const CHARGERS_FILE = resolve(ROOT, "mobile", "data", "chargers.json");
// States per Overpass query. Bigger batches mean fewer requests but risk a server timeout.
const STATES_PER_QUERY = 4;

const USER_AGENT = "navapp-data-build/0.1";
const OVERPASS_URLS = [
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];

const round5 = (n) => Math.round(n * 1e5) / 1e5;

async function overpass(query) {
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    for (const url of OVERPASS_URLS) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
          body: "data=" + encodeURIComponent(query),
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 60).replace(/\s+/g, " ")}`);
        const json = JSON.parse(text);
        // A busy server can answer 200 with partial results and an error remark.
        if (json.remark && /error|timeout|out of memory/i.test(json.remark)) {
          throw new Error(`partial result: ${json.remark.slice(0, 80)}`);
        }
        return json;
      } catch (err) {
        lastErr = err;
        console.warn(`  ${url.split("/")[2]} attempt ${attempt}: ${err.message}`);
      }
    }
    await new Promise((r) => setTimeout(r, 10000 * attempt));
  }
  throw new Error(`Overpass failed: ${lastErr?.message}`);
}

// Compact place record: i = id, n = name (with branch), a = lat, o = lng,
// g = outline as flat [lat, lng, lat, lng, ...] (big stores only).
function toPlace(e, preset) {
  const outline =
    preset.outlines && e.type === "way" && Array.isArray(e.geometry) && e.geometry.length >= 3
      ? e.geometry.map((g) => [g.lat, g.lon])
      : null;
  let lat = e.lat ?? e.center?.lat;
  let lng = e.lon ?? e.center?.lon;
  if (lat == null && e.geometry?.length) {
    lat = e.geometry.reduce((s, g) => s + g.lat, 0) / e.geometry.length;
    lng = e.geometry.reduce((s, g) => s + g.lon, 0) / e.geometry.length;
  }
  if (lat == null && e.bounds) {
    lat = (e.bounds.minlat + e.bounds.maxlat) / 2;
    lng = (e.bounds.minlon + e.bounds.maxlon) / 2;
  }
  if (lat == null || lng == null) return null;
  const t = e.tags || {};
  const p = { i: `${e.type}-${e.id}`, a: round5(lat), o: round5(lng) };
  if (t.branch) p.n = t.branch;
  if (outline) p.g = outline.flat().map(round5);
  return p;
}

// Name matching also catches a brand's side buildings (pharmacy, tire center) and duplicate
// map entries (a point and a building for the same store). Keep one place per 150 m,
// preferring the one with a building outline.
const DEDUPE_M = 150;

function dedupe(places) {
  const sorted = [...places].sort((a, b) => (b.g ? 1 : 0) - (a.g ? 1 : 0));
  const kept = [];
  for (const p of sorted) {
    const cosLat = Math.cos((p.a * Math.PI) / 180);
    const close = kept.some((k) => {
      const dy = (k.a - p.a) * 111320;
      const dx = (k.o - p.o) * 111320 * cosLat;
      return Math.hypot(dx, dy) < DEDUPE_M;
    });
    if (!close) kept.push(p);
  }
  return kept;
}

// node scripts/build-places.mjs --dedupe-only : clean the existing file without re-querying.
async function dedupeOnly() {
  const out = JSON.parse(await readFile(OUT_FILE, "utf8"));
  for (const [id, places] of Object.entries(out.brands)) {
    out.brands[id] = dedupe(places);
    console.log(`${id}: ${places.length} -> ${out.brands[id].length}`);
  }
  await writeFile(OUT_FILE, JSON.stringify(out) + "\n", "utf8");
  console.log(`Wrote ${OUT_FILE}`);
}

async function main() {
  if (process.argv.includes("--dedupe-only")) return dedupeOnly();
  // --only innout,chickfila : rebuild just those brands, keep the rest of the existing file.
  const onlyArg = process.argv.find((a) => a.startsWith("--only"));
  const only = onlyArg ? (onlyArg.split("=")[1] ?? process.argv[process.argv.indexOf(onlyArg) + 1]).split(",") : null;

  const states = parseStates();
  const presets = JSON.parse(await readFile(PRESETS_FILE, "utf8")).filter(
    (p) => p.bundled && (!only || only.includes(p.id))
  );
  const out = only
    ? JSON.parse(await readFile(OUT_FILE, "utf8"))
    : {
        state: states.all ? "US" : states.codes.map((c) => `US-${c}`).join(","),
        states: states.codes,
        source: "OpenStreetMap contributors (ODbL), via Overpass API",
        brands: {},
      };
  const builtFor = (out.states ?? ["CA"]).join(",");
  if (only && builtFor !== states.codes.join(",")) {
    throw new Error(
      `places.json covers ${builtFor}; --only would mix states. Pass --states=${builtFor} or rebuild all brands.`
    );
  }
  out.states = states.codes;
  out.generatedAt = new Date().toISOString();

  const batches = [];
  for (let k = 0; k < states.codes.length; k += STATES_PER_QUERY) {
    batches.push(states.codes.slice(k, k + STATES_PER_QUERY));
  }

  for (const preset of presets) {
    const body = preset.selectors.map((s) => `nwr${s}(area.region);`).join("\n");
    console.log(`${preset.label}...`);
    const seen = new Set();
    const places = [];
    for (const codes of batches) {
      const query = `[out:json][timeout:180];
area["ISO3166-2"~"${overpassAreaRegex({ codes })}"]->.region;
(
${body}
);
out ${preset.outlines ? "geom" : "center"};`;
      const json = await overpass(query);
      let added = 0;
      for (const e of json.elements) {
        const p = toPlace(e, preset);
        if (p && !seen.has(p.i)) {
          seen.add(p.i);
          places.push(p);
          added++;
        }
      }
      if (batches.length > 1) console.log(`  ${codes.join(", ")}: ${added}`);
    }
    out.brands[preset.id] = dedupe(places);
    console.log(`  ${places.length} found, ${out.brands[preset.id].length} after merging duplicates`);
  }

  await writeFile(OUT_FILE, JSON.stringify(out) + "\n", "utf8");
  console.log(`Wrote ${OUT_FILE} (${await fileSize(OUT_FILE)})`);
  if (!OUT_ARG) await compareStates(CHARGERS_FILE, "chargers.json", (j) => j.region?.states ?? ["CA"], out.states);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
