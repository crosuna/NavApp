// Dry run of build-data.mjs and build-places.mjs on fake input: no API key, no network.
// Checks the multi-state paths (state labels, start view, batching, merging) before a real
// run with an NLR key. Writes only to a temp folder; the app's data files are not touched.
//
//   node scripts/check-builds.mjs

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { compareStates, parseStates, regionFor } from "./states.mjs";
import { displayName, mergeSameSite } from "./build-data.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const tmp = await mkdtemp(join(tmpdir(), "navapp-check-"));
let failures = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL ${name}\n     ${err.message.split("\n").join("\n     ")}`);
  }
}

function run(script, args, preload) {
  const node = [];
  if (preload) node.push("--import", pathToFileURL(preload).href);
  return execFileSync(process.execPath, [...node, join(HERE, script), ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

// ---------- Fake NLR answer ----------

let nextId = 1;
const station = (state, over = {}) => ({
  id: nextId++,
  station_name: `Station ${nextId}`,
  ev_network: "ChargePoint Network",
  street_address: `${nextId} Main St`,
  city: "Town",
  state,
  zip: "00000",
  latitude: 0,
  longitude: 0,
  ev_dc_fast_num: 2,
  ev_connector_types: ["J1772COMBO"],
  facility_type: null,
  access_days_time: "24 hours daily",
  ev_pricing: null,
  ...over,
});

const nlr = {
  fuel_stations: [
    station("CA", { station_name: "San Diego, CA - Friars Road - Tesla Supercharger", ev_network: "Tesla", latitude: 32.77, longitude: -117.15, ev_dc_fast_num: 12 }),
    station("CA", { station_name: "Fresno Mall", latitude: 36.8, longitude: -119.79 }),
    // Two listings of one site, 10 m apart: merged, stalls added up.
    station("NV", { station_name: "Henderson Plaza 1", latitude: 36.0395, longitude: -114.9817 }),
    station("NV", { station_name: "Henderson Plaza 2", latitude: 36.03955, longitude: -114.98175 }),
    station("AZ", { station_name: "America's Best Value Inn (Flagstaff, AZ)", latitude: 35.19, longitude: -111.65 }),
    station("OR", { station_name: "Portland, OR", street_address: "1 Pearl St", latitude: 45.52, longitude: -122.68 }),
    station("ID", { station_name: "Boise Depot", latitude: 43.6, longitude: -116.2 }),
    station("ID", { station_name: "Twin Falls Stop", latitude: 42.56, longitude: -114.46 }),
    station("TX", { station_name: "Dallas Center", latitude: 32.78, longitude: -96.8 }),
    // Level 2 only: left out.
    station("CA", { station_name: "Slow One", ev_dc_fast_num: 0, latitude: 34, longitude: -118 }),
  ],
};
const nlrFile = join(tmp, "nlr.json");
await writeFile(nlrFile, JSON.stringify(nlr));

async function buildData(states) {
  const out = join(tmp, `chargers-${states.replace(/,/g, "-")}.json`);
  const log = run("build-data.mjs", [`--states=${states}`, `--from-file=${nlrFile}`, `--out=${out}`]);
  return { json: JSON.parse(await readFile(out, "utf8")), log };
}

// ---------- build-data ----------

await check("several states: only those states, labelled, merged", async () => {
  const { json } = await buildData("CA,NV,AZ,OR");
  const states = [...new Set(json.chargers.map((c) => c.state))].sort();
  assert.deepEqual(states, ["AZ", "CA", "NV", "OR"]);
  assert.equal(json.region.name, "4 states");
  assert.equal(json.region.state, "CA,NV,AZ,OR");
  assert.deepEqual(json.region.states, ["CA", "NV", "AZ", "OR"]);
  assert.equal(json.region.initialView.name, "San Diego");
  const henderson = json.chargers.filter((c) => c.name.startsWith("Henderson"));
  assert.equal(henderson.length, 1, "two listings of one site should merge");
  assert.equal(henderson[0].name, "Henderson Plaza");
  assert.equal(henderson[0].stalls, 4);
  assert.ok(json.chargers.some((c) => c.name === "Friars Road" && c.tesla));
  assert.ok(json.chargers.some((c) => c.name === "America's Best Value Inn"));
  assert.ok(json.chargers.some((c) => c.name === "1 Pearl St"), "a name that is only 'City, ST' uses the street");
  assert.ok(!json.chargers.some((c) => c.name === "Slow One"));
  const b = json.region.bbox;
  for (const c of json.chargers) {
    assert.ok(c.lat >= b.south - 0.01 && c.lat <= b.north + 0.01 && c.lng >= b.west - 0.01 && c.lng <= b.east + 0.01);
  }
});

await check("names: city prefix with any dash, own numbers kept", async () => {
  const name = (station_name, street_address = "1 Main St") => displayName({ station_name, street_address });
  assert.equal(name("Bakersfield, CA \u2013 Copus Road"), "Copus Road");
  assert.equal(name("Tejon Ranch, CA \u2014 Outlets at Tejon Pkwy"), "Outlets at Tejon Pkwy");
  assert.equal(name("Barstow, CA \u2013 Lenwood Road \u2013 Tesla Supercharger"), "Lenwood Road");
  assert.equal(name("Grocery Outlet \u2013 Oxnard"), "Grocery Outlet \u2013 Oxnard");
  assert.equal(name("Firebaugh, CA \u2013 Tesla Supercharger", "12411 CA-33"), "12411 CA-33");
  const site = (n, lat, network = "Tesla Supercharger") => ({ name: n, network, lat, lng: -119, stalls: 2, connectors: ["TESLA"] });
  const merged = mergeSameSite([
    site("12411 CA-33", 36.1),
    site("1122 Highway 41", 36.2),
    site("FoodMaxx @HWY 99", 36.3),
    site("Kroger \u2013 Foods Co 3", 36.4),
    site("Henderson Plaza 1", 36.5),
    site("Henderson Plaza #2", 36.50001),
    site("7-ELEVEN TRACY DC1", 36.55),
    site("7-ELEVEN TRACY DC2", 36.55001),
    site("IQHQ STATION", 36.6),
    site("IQHQ STATION", 36.60001),
  ]);
  assert.deepEqual(merged.map((c) => c.name), [
    "12411 CA-33",
    "1122 Highway 41",
    "FoodMaxx @HWY 99",
    "Kroger \u2013 Foods Co 3",
    "Henderson Plaza",
    "7-ELEVEN TRACY DC",
    "IQHQ STATION",
  ]);
  assert.equal(merged[4].stalls, 4);
});

await check("the first state picks the start view; up to three states are named", async () => {
  const { json } = await buildData("NV,CA");
  assert.equal(json.region.initialView.name, "Las Vegas");
  assert.equal(json.region.name, "Nevada, California");
});

await check("a state with no preset start view opens on its own chargers", async () => {
  const { json } = await buildData("ID");
  const v = json.region.initialView;
  assert.equal(v.name, "Idaho");
  assert.ok(Math.abs(v.lat - 43.08) < 0.01 && Math.abs(v.lng + 115.33) < 0.01, JSON.stringify(v));
  assert.equal(json.region.name, "Idaho");
});

await check("--states=all keeps every state", async () => {
  const { json } = await buildData("all");
  assert.equal(json.region.name, "United States");
  assert.equal(json.region.state, "US");
  assert.equal(json.region.states.length, 51);
  assert.ok(json.chargers.some((c) => c.state === "TX"));
});

await check("a bad state code is refused", async () => {
  assert.throws(() => parseStates(["--states=CA,XX"]), /Unknown state code\(s\): XX/);
  assert.throws(() => run("build-data.mjs", ["--states=ZZ", `--from-file=${nlrFile}`, `--out=${join(tmp, "x.json")}`]));
});

await check("one state, as today, still works", async () => {
  const region = regionFor(parseStates(["--states=CA"]), [{ lat: 33, lng: -117, state: "CA" }]);
  assert.equal(region.name, "California");
  assert.equal(region.state, "CA");
});

// ---------- build-places (fake Overpass) ----------

// Each query answers with one store per state it asked for (a building outline for brands
// that keep outlines), and logs which states it was asked for.
const queriesLog = join(tmp, "queries.log");
const preload = join(tmp, "fake-overpass.mjs");
await writeFile(
  preload,
  `
import { appendFileSync } from "node:fs";
const CENTER = { CA: [36.7, -119.8], NV: [36.2, -115.1], AZ: [33.4, -112.1], OR: [45.5, -122.7], WA: [47.6, -122.3], ID: [43.6, -116.2] };
let id = 1000;
globalThis.fetch = async (url, init) => {
  const query = decodeURIComponent(String(init.body).slice(5));
  const codes = query.match(/\\^US-\\(([A-Z|]+)\\)\\$/)[1].split("|");
  appendFileSync(${JSON.stringify(queriesLog)}, codes.join(",") + "\\n");
  const geom = query.includes("out geom");
  const elements = codes.map((c) => {
    const [lat, lon] = CENTER[c] ?? [40, -100];
    return geom
      ? { type: "way", id: id++, tags: { branch: c }, geometry: [{ lat, lon }, { lat: lat + 0.001, lon }, { lat: lat + 0.001, lon: lon + 0.001 }, { lat, lon }] }
      : { type: "node", id: id++, lat, lon, tags: {} };
  });
  return new Response(JSON.stringify({ elements }), { status: 200 });
};
`
);

await check("several states are asked for a few at a time and merged", async () => {
  const out = join(tmp, "places.json");
  await writeFile(queriesLog, "");
  run("build-places.mjs", ["--states=CA,NV,AZ,OR,WA,ID", `--out=${out}`], preload);
  const json = JSON.parse(await readFile(out, "utf8"));
  assert.deepEqual(json.states, ["CA", "NV", "AZ", "OR", "WA", "ID"]);
  assert.equal(json.state, "US-CA,US-NV,US-AZ,US-OR,US-WA,US-ID");
  const presets = JSON.parse(await readFile(resolve(HERE, "..", "mobile", "data", "place-presets.json"), "utf8"));
  const bundled = presets.filter((p) => p.bundled);
  assert.deepEqual(Object.keys(json.brands).sort(), bundled.map((p) => p.id).sort());
  for (const p of bundled) {
    assert.equal(json.brands[p.id].length, 6, `${p.id}: one place per state`);
    assert.equal(!!json.brands[p.id][0].g, !!p.outlines, `${p.id}: outline kept only for outline brands`);
  }
  const queries = (await readFile(queriesLog, "utf8")).trim().split("\n");
  assert.equal(queries.length, bundled.length * 2, "6 states = 2 queries per brand");
  assert.deepEqual(queries.slice(0, 2), ["CA,NV,AZ,OR", "WA,ID"]);
});

await check("--only refuses to mix states with an existing file", async () => {
  const out = join(tmp, "places.json");
  assert.throws(() => run("build-places.mjs", ["--states=CA", "--only=target", `--out=${out}`], preload), /would mix states/);
  run("build-places.mjs", ["--states=CA,NV,AZ,OR,WA,ID", "--only=target", `--out=${out}`], preload);
});

await check("a warning when chargers and places cover different states", async () => {
  const f = join(tmp, "other.json");
  await writeFile(f, JSON.stringify({ states: ["CA"] }));
  const warn = console.warn;
  const said = [];
  console.warn = (m) => said.push(m);
  try {
    assert.equal(await compareStates(f, "places.json", (j) => j.states, ["CA", "NV"]), false);
    assert.equal(await compareStates(f, "places.json", (j) => j.states, ["CA"]), true);
  } finally {
    console.warn = warn;
  }
  assert.match(said[0], /places\.json covers CA, this file covers CA,NV/);
});

await rm(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
