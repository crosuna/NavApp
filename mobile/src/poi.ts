// Places of interest from OpenStreetMap.
// - Brand presets marked "bundled" ship with the app (data/places.json): instant, offline.
// - Other presets (coffee, grocery, ...) are looked up live: Overpass API (complete but
//   often slow), then Nominatim if Overpass is down. Only in the map area or along a route.
// - Typed names: Photon (fast), then Nominatim, then the slow Overpass name search.
// A server that just failed is skipped for a few minutes instead of being waited on again.
import { Platform } from "react-native";
import bundledRaw from "../data/places.json";
import presetsRaw from "../data/place-presets.json";
import { Bbox, Charger, inBbox } from "./data";
import { nominatimSearch } from "./nominatim";
import { isNetworkError, OfflineError } from "./offline";
import { abortError, exclusive, pacer, throwIfAborted, timedFetch } from "./pace";
import { LatLng, LineIndex, lineIndex } from "./route";

export type Preset = {
  id: string;
  label: string;
  bundled: boolean;
  outlines: boolean;
  selectors: string[];
};

export const PRESETS = presetsRaw as Preset[];

export type PoiChoice = { kind: "preset"; preset: Preset } | { kind: "custom"; text: string };

export function choiceLabel(c: PoiChoice): string {
  return c.kind === "preset" ? c.preset.label : c.text;
}

export function choiceIsLive(c: PoiChoice): boolean {
  return c.kind === "custom" || !c.preset.bundled;
}

export type Poi = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  outline: [number, number][] | null;
};

export type Match = "at" | "near";

export type ChargerMatch = {
  poi: Poi;
  distanceM: number;
  measuredTo: "building" | "point";
  match: Match;
};

// partial: a server capped its answer, so some places may be missing.
export type PoiResult = { pois: Poi[]; partial: boolean; source: string };

export type SearchArea =
  | { kind: "bbox"; bbox: Bbox }
  | { kind: "route"; lines: LatLng[][]; radiusM: number };

// Distance thresholds. Store outlines: to the nearest wall. Points: to the point.
// "at" limits from scripts/check-matches.mjs (2026-12-15): chargers named after the store
// sit up to ~157 m from its outline and ~184 m from its point, while chargers named after a
// different store in the same shopping center start around 160 m / 170 m. The old 200 / 250 m
// called those "at" too.
export const THRESHOLDS = {
  outline: { at: 160, near: 500 },
  point: { at: 200, near: 600 },
};

// Largest map area (degrees of latitude) for a live lookup, to stay within fair use.
export const MAX_LIVE_LAT_SPAN = 0.8;
const LIVE_TIMEOUT_MS = 45000;
const MAX_RESULTS = 1500;

const OVERPASS_URLS = [
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];

// A mirror that just failed (or could not be reached: some networks block one) goes to the
// back of the line for a while, so each search doesn't first wait out its timeout.
const MIRROR_REST_MS = 10 * 60 * 1000;
const mirrorFailedAt = new Map<string, number>();

export function overpassMirrors(now = Date.now()): string[] {
  const resting = (u: string) => now - (mirrorFailedAt.get(u) ?? -Infinity) < MIRROR_REST_MS;
  return [...OVERPASS_URLS.filter((u) => !resting(u)), ...OVERPASS_URLS.filter(resting)];
}

const HEADERS: Record<string, string> =
  Platform.OS === "web" ? {} : { "User-Agent": "NavApp-dev/0.1" };

// ---------- Bundled brands ----------

type BundledPlace = { i: string; n?: string; a: number; o: number; g?: number[] };
const bundled = bundledRaw as { brands: Record<string, BundledPlace[]> };
const bundledCache = new Map<string, Poi[]>();

function bundledPois(preset: Preset): Poi[] {
  let list = bundledCache.get(preset.id);
  if (!list) {
    list = (bundled.brands[preset.id] ?? []).map((p) => {
      let outline: [number, number][] | null = null;
      if (p.g?.length) {
        outline = [];
        for (let k = 0; k + 1 < p.g.length; k += 2) outline.push([p.g[k], p.g[k + 1]]);
      }
      return {
        id: p.i,
        name: p.n ? `${preset.label} ${p.n}` : preset.label,
        lat: p.a,
        lng: p.o,
        outline,
      };
    });
    bundledCache.set(preset.id, list);
  }
  return list;
}

// Route areas are checked through a grid index per line (see lineIndex), built once per
// line and radius.
const lineIndexes = new WeakMap<LatLng[], Map<number, LineIndex>>();
function indexFor(line: LatLng[], radiusM: number): LineIndex {
  let byRadius = lineIndexes.get(line);
  if (!byRadius) lineIndexes.set(line, (byRadius = new Map()));
  let index = byRadius.get(radiusM);
  if (!index) byRadius.set(radiusM, (index = lineIndex(line, radiusM)));
  return index;
}

function inArea(p: LatLng, area: SearchArea): boolean {
  if (area.kind === "bbox") return inBbox(p, area.bbox);
  return area.lines.some((line) => line.length > 1 && indexFor(line, area.radiusM).near(p) !== null);
}

// ---------- Live lookup ----------

// Escape a user string for use inside an Overpass regex in double quotes.
function overpassRegex(text: string): string {
  return text.replace(/[\\.*+?^${}()|[\]]/g, "\\$&").replace(/"/g, '\\"');
}

function selectorsFor(choice: PoiChoice): string[] {
  if (choice.kind === "preset") return choice.preset.selectors;
  const re = overpassRegex(choice.text.trim());
  // Name searches are limited to shops and amenities: far cheaper for the server than
  // matching every named feature, and those are the places people stop at.
  return [
    `["brand"~"${re}",i]`,
    `["shop"]["name"~"${re}",i]`,
    `["amenity"]["name"~"${re}",i]`,
  ];
}

function simplify(line: LatLng[], maxPoints = 120): LatLng[] {
  if (line.length <= maxPoints) return line;
  const step = (line.length - 1) / (maxPoints - 1);
  const out: LatLng[] = [];
  for (let i = 0; i < maxPoints; i++) out.push(line[Math.round(i * step)]);
  return out;
}

// One Overpass area filter per route line (or one for the box).
function areaFilters(area: SearchArea): string[] {
  if (area.kind === "bbox") {
    const b = area.bbox;
    return [`(${b.south.toFixed(4)},${b.west.toFixed(4)},${b.north.toFixed(4)},${b.east.toFixed(4)})`];
  }
  const per = Math.max(40, Math.floor(120 / area.lines.length));
  return area.lines.map((line) => {
    const pts = simplify(line, per)
      .map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`)
      .join(",");
    return `(around:${Math.round(area.radiusM)},${pts})`;
  });
}

// ---------- Typed search: Photon ----------
// Photon (photon.komoot.io) is a free OSM text-search service that answers in about a
// second, where an Overpass regex name search often times out. It returns at most 50
// results per request ranked by relevance, so the area is split into tiles: a route into
// chunks along its length, and any tile that comes back full into four smaller ones.
// It is a shared free service that answers bursts with 503 and then refuses connections
// from that address for a long time (seen 2026-12-15 after 8 quick requests), so requests
// go one at a time, about a second apart, and are capped. If the cap or the time runs out,
// or the server turns busy part way, the places found so far come back marked partial;
// only a search that got no answer at all falls back to the other servers.

const PHOTON_URL = "https://photon.komoot.io/api/";
const PHOTON_LIMIT = 50;
const PHOTON_MAX_REQUESTS = 20;
const PHOTON_GAP_MS = 1000;
const PHOTON_REQUEST_MS = 8000;
const PHOTON_MAX_DEPTH = 3;
const ROUTE_CHUNK_M = 50000;
const photonSlot = pacer(PHOTON_GAP_MS);
// Only kinds of places people stop at; skips streets, buildings, childcare named "Sprouts" etc.
const PHOTON_TAGS = ["shop", "amenity", "leisure", "tourism"];
const SKIP_VALUES = new Set(["parking", "parking_space", "childcare", "kindergarten", "school", "vacant"]);

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function expandBbox(b: Bbox, meters: number): Bbox {
  const dLat = meters / 111320;
  const dLng = meters / (111320 * Math.max(0.2, Math.cos(toRad((b.south + b.north) / 2))));
  return { south: b.south - dLat, west: b.west - dLng, north: b.north + dLat, east: b.east + dLng };
}

function bboxOf(points: LatLng[]): Bbox {
  const b = { south: Infinity, west: Infinity, north: -Infinity, east: -Infinity };
  for (const p of points) {
    b.south = Math.min(b.south, p.lat);
    b.north = Math.max(b.north, p.lat);
    b.west = Math.min(b.west, p.lng);
    b.east = Math.max(b.east, p.lng);
  }
  return b;
}

function lineTiles(line: LatLng[], radiusM: number): Bbox[] {
  const tiles: Bbox[] = [];
  let chunk: LatLng[] = [line[0]];
  let run = 0;
  for (let i = 1; i < line.length; i++) {
    run += pointMeters(line[i - 1], line[i]);
    chunk.push(line[i]);
    if (run >= ROUTE_CHUNK_M || i === line.length - 1) {
      tiles.push(expandBbox(bboxOf(chunk), radiusM));
      chunk = [line[i]];
      run = 0;
    }
  }
  if (!tiles.length) tiles.push(expandBbox(bboxOf(line), radiusM));
  return tiles;
}

function covers(outer: Bbox, inner: Bbox): boolean {
  return (
    inner.south >= outer.south && inner.north <= outer.north &&
    inner.west >= outer.west && inner.east <= outer.east
  );
}

// Search boxes for an area. Alternative routes share most of their length, so a box that
// sits inside one already listed is dropped.
export function searchTiles(area: SearchArea): Bbox[] {
  if (area.kind === "bbox") return [area.bbox];
  const out: Bbox[] = [];
  for (const line of area.lines) {
    for (const t of lineTiles(line, area.radiusM)) {
      if (!out.some((o) => covers(o, t))) out.push(t);
    }
  }
  return out;
}

export function quarters(b: Bbox): Bbox[] {
  const midLat = (b.south + b.north) / 2;
  const midLng = (b.west + b.east) / 2;
  return [
    { south: b.south, west: b.west, north: midLat, east: midLng },
    { south: b.south, west: midLng, north: midLat, east: b.east },
    { south: midLat, west: b.west, north: b.north, east: midLng },
    { south: midLat, west: midLng, north: b.north, east: b.east },
  ];
}

async function photonTile(text: string, b: Bbox, deadline: number, signal: AbortSignal): Promise<any[]> {
  await photonSlot();
  throwIfAborted(signal);
  const left = Math.min(PHOTON_REQUEST_MS, deadline - Date.now());
  if (left < 1000) throw new Error("timed out");
  const params = [
    `q=${encodeURIComponent(text)}`,
    `bbox=${[b.west, b.south, b.east, b.north].map((v) => v.toFixed(5)).join(",")}`,
    `limit=${PHOTON_LIMIT}`,
    `lang=en`,
    ...PHOTON_TAGS.map((t) => `osm_tag=${t}`),
  ].join("&");
  const res = await timedFetch(`${PHOTON_URL}?${params}`, { headers: HEADERS }, left, signal);
  if (!res.ok) throw new Error(`search server busy (${res.status})`);
  const json = await res.json();
  return Array.isArray(json.features) ? json.features : [];
}

function parsePhoton(f: any, want: string): Poi | null {
  const p = f.properties ?? {};
  const [lng, lat] = f.geometry?.coordinates ?? [];
  if (typeof lat !== "number" || typeof lng !== "number" || !p.name) return null;
  if (SKIP_VALUES.has(p.osm_value)) return null;
  // Photon matches loosely (typos, partial words); keep only names containing the text.
  if (!` ${normalize(p.name)} `.includes(` ${want}`)) return null;
  // Photon gives a way's bounding box, not its outline. For a store-sized box (< ~1 km),
  // the box stands in for the outline; larger ones (malls, campuses) use the point.
  let outline: [number, number][] | null = null;
  const e = p.extent; // [west, north, east, south]
  if (p.osm_type !== "N" && Array.isArray(e) && e.length === 4 && e[2] - e[0] < 0.01 && e[1] - e[3] < 0.01) {
    outline = [
      [e[1], e[0]],
      [e[1], e[2]],
      [e[3], e[2]],
      [e[3], e[0]],
    ];
  }
  const type = p.osm_type === "N" ? "node" : p.osm_type === "W" ? "way" : "relation";
  return { id: `${type}-${p.osm_id}`, name: p.name, lat, lng, outline };
}

async function photonPois(
  text: string,
  area: SearchArea,
  deadline: number,
  signal: AbortSignal
): Promise<AttemptResult> {
  const want = normalize(text);
  if (!want) return { pois: [], partial: false, source: "Photon" };
  const queue = searchTiles(area).map((bbox) => ({ bbox, depth: 0 }));
  const found = new Map<string, Poi>();
  let requests = 0;
  let ok = 0;
  let partial = false;
  let failed: unknown = null;

  while (queue.length) {
    if (requests >= PHOTON_MAX_REQUESTS || deadline - Date.now() < 2000) break;
    const tile = queue.shift()!;
    requests++;
    try {
      const features = await photonTile(text, tile.bbox, deadline, signal);
      ok++;
      for (const f of features) {
        const poi = parsePhoton(f, want);
        if (poi && !found.has(poi.id)) found.set(poi.id, poi);
      }
      if (features.length >= PHOTON_LIMIT) {
        if (tile.depth < PHOTON_MAX_DEPTH) {
          for (const q of quarters(tile.bbox)) queue.push({ bbox: q, depth: tile.depth + 1 });
        } else {
          partial = true; // still full at the smallest tile size
        }
      }
    } catch (e) {
      throwIfAborted(signal); // cancelled: not the server's fault
      failed = e ?? new Error("search failed");
      break;
    }
  }
  // Nothing answered: let the next server try.
  if (!ok) throw failed instanceof Error ? failed : new Error("search failed");
  if (queue.length || failed) partial = true;
  return {
    pois: mergeNearby([...found.values()].filter((p) => inArea(p, area))),
    partial,
    source: "Photon",
    // Busy part way: rest the server before the next search.
    trouble: failed != null,
  };
}

// The same store is often mapped twice (building + a point inside it). Keep one per 150 m,
// preferring the one with an outline.
function mergeNearby(pois: Poi[]): Poi[] {
  const sorted = [...pois].sort((a, b) => (b.outline ? 1 : 0) - (a.outline ? 1 : 0));
  const kept: Poi[] = [];
  for (const p of sorted) {
    const dup = kept.some((k) => normalize(k.name) === normalize(p.name) && pointMeters(k, p) < 150);
    if (!dup) kept.push(p);
  }
  return kept;
}

// ---------- Overpass ----------
// Overpass lets one address run only a couple of queries at once and counts the time each
// takes, and a query the app gave up on keeps running on the server until its own timeout.
// So queries go one at a time, two seconds apart, the server timeout is set to the time the
// app will actually wait, and a cancelled lookup is never sent.

const OVERPASS_GAP_MS = 2000;
const overpassTurn = exclusive(OVERPASS_GAP_MS);

// Server-side timeout (s) for a query the app will wait `leftMs` for.
export function overpassTimeoutS(leftMs: number): number {
  return Math.max(5, Math.floor(leftMs / 1000) - 2);
}

async function overpassPois(
  choice: PoiChoice,
  area: SearchArea,
  deadline: number,
  signal: AbortSignal
): Promise<Poi[]> {
  const body = areaFilters(area)
    .flatMap((filter) => selectorsFor(choice).map((s) => `nwr${s}${filter};`))
    .join("\n");

  let lastErr: unknown;
  for (const url of overpassMirrors()) {
    let asked = false;
    try {
      const pois = await overpassTurn(async () => {
        throwIfAborted(signal);
        const left = deadline - Date.now();
        if (left < 5000) throw new Error("timed out");
        asked = true;
        const query = `[out:json][timeout:${overpassTimeoutS(left)}];\n(\n${body}\n);\nout geom ${MAX_RESULTS};`;
        const res = await timedFetch(
          url,
          {
            method: "POST",
            headers: { ...HEADERS, "Content-Type": "application/x-www-form-urlencoded" },
            body: "data=" + encodeURIComponent(query),
          },
          left,
          signal
        );
        const text = await res.text();
        if (!res.ok) throw new Error(`server busy (${res.status})`);
        const json = JSON.parse(text);
        // A busy server can answer 200 with partial results and an error remark.
        if (json.remark && /error|timeout|out of memory/i.test(json.remark)) {
          throw new Error("server busy (partial result)");
        }
        return parseOverpass(json, choiceLabel(choice));
      });
      mirrorFailedAt.delete(url);
      return pois;
    } catch (e) {
      throwIfAborted(signal);
      lastErr = e;
      if (asked) mirrorFailedAt.set(url, Date.now());
      if (deadline - Date.now() < 5000) break;
    }
  }
  throw lastErr instanceof Error && lastErr.name !== "AbortError" ? lastErr : new Error("timed out");
}

function parseOverpass(json: any, fallbackName: string): Poi[] {
  const seen = new Set<string>();
  const out: Poi[] = [];
  for (const e of json.elements ?? []) {
    const id = `${e.type}-${e.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const outline: [number, number][] | null =
      e.type === "way" && Array.isArray(e.geometry) && e.geometry.length >= 3
        ? e.geometry.map((g: any) => [g.lat, g.lon])
        : null;
    let lat = e.lat;
    let lng = e.lon;
    if (lat == null && outline) {
      lat = outline.reduce((s, p) => s + p[0], 0) / outline.length;
      lng = outline.reduce((s, p) => s + p[1], 0) / outline.length;
    }
    if (lat == null && e.bounds) {
      lat = (e.bounds.minlat + e.bounds.maxlat) / 2;
      lng = (e.bounds.minlon + e.bounds.maxlon) / 2;
    }
    if (lat == null || lng == null) continue;
    const t = e.tags ?? {};
    const name = [t.name || t.brand || fallbackName, t.branch].filter(Boolean).join(" ");
    out.push({ id, name, lat, lng, outline });
  }
  return out;
}

// ---------- Nominatim (fallback) ----------
// 40 results per request; more come by paging with exclude_place_ids. Requests are one
// per second (usage policy), so this is capped and used only when the others fail.

const NOMINATIM_LIMIT = 40;
const NOMINATIM_MAX_REQUESTS = 12;
const NOMINATIM_MAX_PAGES = 4;

// "[amenity=cafe]" for a preset whose selector is a single key=value tag.
function nominatimTerms(choice: PoiChoice): { q: string; key: string; value: string }[] {
  if (choice.kind === "custom") return [];
  const out: { q: string; key: string; value: string }[] = [];
  for (const sel of choice.preset.selectors) {
    const m = sel.match(/^\["([^"]+)"="([^"]+)"\]$/);
    if (m) out.push({ q: `[${m[1]}=${m[2]}]`, key: m[1], value: m[2] });
  }
  return out;
}

function outlineFromGeojson(g: any): [number, number][] | null {
  let ring: number[][] | undefined;
  if (g?.type === "Polygon") ring = g.coordinates?.[0];
  else if (g?.type === "MultiPolygon") {
    for (const poly of g.coordinates ?? []) {
      if (!ring || (poly[0]?.length ?? 0) > ring.length) ring = poly[0];
    }
  }
  if (!ring || ring.length < 4) return null;
  return ring.map(([lng, lat]) => [lat, lng] as [number, number]);
}

async function nominatimPois(
  choice: PoiChoice,
  area: SearchArea,
  deadline: number,
  signal: AbortSignal
): Promise<PoiResult> {
  const want = choice.kind === "custom" ? normalize(choice.text) : "";
  const terms =
    choice.kind === "custom" ? [{ q: choice.text.trim(), key: "", value: "" }] : nominatimTerms(choice);
  if (!terms.length || (choice.kind === "custom" && !want)) throw new Error("no fallback search");

  const found = new Map<string, Poi>();
  let requests = 0;
  let partial = false;
  for (const term of terms) {
    for (const tile of searchTiles(area)) {
      const seen: string[] = [];
      for (let page = 0; page < NOMINATIM_MAX_PAGES; page++) {
        if (requests >= NOMINATIM_MAX_REQUESTS || deadline - Date.now() < 2500) {
          partial = true;
          break;
        }
        requests++;
        const params: Record<string, string> = {
          q: term.q,
          viewbox: [tile.west, tile.north, tile.east, tile.south].map((v) => v.toFixed(5)).join(","),
          bounded: "1",
          limit: String(NOMINATIM_LIMIT),
          polygon_geojson: "1",
          polygon_threshold: "0.00005",
        };
        if (seen.length) params.exclude_place_ids = seen.join(",");
        const rows = await nominatimSearch(params, deadline - Date.now(), signal);
        for (const r of rows) {
          seen.push(String(r.place_id));
          const lat = Number(r.lat);
          const lng = Number(r.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          if (term.key) {
            if (r.category !== term.key || r.type !== term.value) continue;
          } else {
            if (!PHOTON_TAGS.includes(r.category) || SKIP_VALUES.has(r.type)) continue;
            if (!r.name || !` ${normalize(r.name)} `.includes(` ${want}`)) continue;
          }
          const id = `${r.osm_type}-${r.osm_id}`;
          if (found.has(id)) continue;
          const outline = r.osm_type === "node" ? null : outlineFromGeojson(r.geojson);
          found.set(id, { id, name: r.name || choiceLabel(choice), lat, lng, outline });
        }
        if (rows.length < NOMINATIM_LIMIT) break;
        if (page === NOMINATIM_MAX_PAGES - 1) partial = true;
      }
    }
  }
  return {
    pois: mergeNearby([...found.values()].filter((p) => inArea(p, area))),
    partial,
    source: "Nominatim",
  };
}

// ---------- Public API ----------

const DOWN_MS = 3 * 60 * 1000;
const downUntil = new Map<string, number>();

// trouble: the server answered in part, then failed; skip it for a while like a failure.
type AttemptResult = PoiResult & { trouble?: boolean };
type Attempt = {
  name: string;
  run: (deadline: number, signal: AbortSignal) => Promise<AttemptResult>;
  budgetMs?: number;
};

export const OFFLINE_PLACES =
  "No internet connection. Chargers still show, but looking up places needs a connection.";

function friendly(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === "AbortError" || /timed out/i.test(e.message)) return "timed out";
    if (/failed to fetch|network request failed/i.test(e.message)) return "could not reach the server";
    return e.message;
  }
  return "unknown error";
}

// Live results are kept for a while: picking the same place again, zooming in, or redoing
// the same route reuses them instead of asking the free servers again.
const CACHE_MS = 30 * 60 * 1000;
const CACHE_MAX = 24;
type CacheEntry = { key: string; area: SearchArea; result: PoiResult; at: number };
const cache: CacheEntry[] = [];

function choiceKey(c: PoiChoice): string {
  return c.kind === "preset" ? `p:${c.preset.id}` : `c:${normalize(c.text)}`;
}

function sameLines(a: LatLng[][], b: LatLng[][]): boolean {
  if (a.length !== b.length) return false;
  return a.every((l, i) => {
    const m = b[i];
    const end = (x: LatLng[]) => x[x.length - 1];
    return (
      l.length === m.length &&
      l[0]?.lat === m[0]?.lat && l[0]?.lng === m[0]?.lng &&
      end(l)?.lat === end(m)?.lat && end(l)?.lng === end(m)?.lng
    );
  });
}

// True if a search of `outer` found everything a search of `inner` would.
function areaCovers(outer: SearchArea, inner: SearchArea): boolean {
  if (outer.kind === "bbox" && inner.kind === "bbox") return covers(outer.bbox, inner.bbox);
  if (outer.kind === "route" && inner.kind === "route") {
    return outer.radiusM >= inner.radiusM && sameLines(outer.lines, inner.lines);
  }
  return false;
}

function fromCache(choice: PoiChoice, area: SearchArea): PoiResult | null {
  const key = choiceKey(choice);
  const now = Date.now();
  for (let i = cache.length - 1; i >= 0; i--) {
    const e = cache[i];
    if (now - e.at > CACHE_MS) {
      cache.splice(i, 1);
      continue;
    }
    // A capped (partial) answer for a bigger area may miss places in this one; only reuse
    // complete answers, or a partial one for exactly the same area.
    if (e.key === key && areaCovers(e.area, area) && (!e.result.partial || areaCovers(area, e.area))) {
      return { ...e.result, pois: e.result.pois.filter((p) => inArea(p, area)) };
    }
  }
  return null;
}

function toCache(choice: PoiChoice, area: SearchArea, result: PoiResult) {
  cache.push({ key: choiceKey(choice), area, result, at: Date.now() });
  if (cache.length > CACHE_MAX) cache.shift();
}

// The app shows only the latest lookup, so a new one cancels the one still running: its
// queued requests are never sent and its open ones are dropped.
let running: AbortController | null = null;

// For when the app stops waiting without starting a new lookup (place cleared, zoomed out).
export function cancelPlaceLookup() {
  running?.abort();
  running = null;
}

export async function getPois(choice: PoiChoice, area: SearchArea): Promise<PoiResult> {
  cancelPlaceLookup();
  if (choice.kind === "preset" && choice.preset.bundled) {
    return {
      pois: bundledPois(choice.preset).filter((p) => inArea(p, area)),
      partial: false,
      source: "bundled",
    };
  }
  const cached = fromCache(choice, area);
  if (cached) return cached;
  const ctrl = new AbortController();
  running = ctrl;
  try {
    const result = await liveLookup(choice, area, ctrl.signal);
    toCache(choice, area, result);
    return result;
  } finally {
    if (running === ctrl) running = null;
  }
}

async function liveLookup(choice: PoiChoice, area: SearchArea, signal: AbortSignal): Promise<PoiResult> {
  const overpass: Attempt = {
    name: "overpass",
    run: async (d, s) => ({ pois: await overpassPois(choice, area, d, s), partial: false, source: "Overpass" }),
  };
  const nominatim: Attempt = { name: "nominatim", run: (d, s) => nominatimPois(choice, area, d, s) };
  const attempts: Attempt[] =
    choice.kind === "custom"
      ? [
          { name: "photon", run: (d, s) => photonPois(choice.text.trim(), area, d, s) },
          nominatim,
          overpass,
        ]
      : nominatimTerms(choice).length
        ? [{ ...overpass, budgetMs: 28000 }, nominatim]
        : [overpass];

  // Skip servers that failed a moment ago, unless every one of them did.
  const now = Date.now();
  const up = attempts.filter((a) => (downUntil.get(a.name) ?? 0) <= now);
  const order = up.length ? up : attempts;

  const deadline = now + LIVE_TIMEOUT_MS;
  let lastErr: unknown;
  let tried = 0;
  let unreachable = 0; // failed without reaching the server at all
  for (const a of order) {
    if (deadline - Date.now() < 3000) break;
    const d = a.budgetMs ? Math.min(deadline, Date.now() + a.budgetMs) : deadline;
    try {
      const { trouble, ...result } = await a.run(d, signal);
      if (trouble) downUntil.set(a.name, Date.now() + DOWN_MS);
      else downUntil.delete(a.name);
      return result;
    } catch (e) {
      // Cancelled by a newer lookup: stop, and don't count it against the server.
      if (signal.aborted) throw abortError();
      lastErr = e;
      tried++;
      if (isNetworkError(e)) unreachable++;
      downUntil.set(a.name, Date.now() + DOWN_MS);
    }
  }
  if (tried > 0 && unreachable === tried) {
    // Nothing was reached: no connection. Not the servers' fault, so don't rest them.
    for (const a of order) downUntil.delete(a.name);
    throw new OfflineError(OFFLINE_PLACES);
  }
  throw new Error(
    `Place lookup failed: ${friendly(lastErr)}. The free OpenStreetMap servers may be busy; try again.`
  );
}

const R = 6371000;
const toRad = (d: number) => (d * Math.PI) / 180;

function pointMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Distance from p to a closed outline; 0 if p is inside.
function outlineMeters(p: LatLng, outline: [number, number][]): number {
  const cosLat = Math.cos(toRad(p.lat));
  const pts = outline.map(([lat, lng]) => [toRad(lng - p.lng) * R * cosLat, toRad(lat - p.lat) * R]);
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

// For each charger, the best-matching place within the "near" distance, if any.
// How far from a charger (in degrees) to look for places: about 1.1 km, well past "near".
const MATCH_LAT = 0.01;
const MATCH_LNG = 0.012;

export function matchChargers(chargers: Charger[], pois: Poi[]): Map<string, ChargerMatch> {
  const result = new Map<string, ChargerMatch>();
  if (!pois.length) return result;
  // Places go in a grid of MATCH_LAT x MATCH_LNG cells; a charger only looks at its own
  // cell and the eight around it, which hold every place inside its search window.
  const cellOf = (lat: number, lng: number) => [Math.floor(lat / MATCH_LAT), Math.floor(lng / MATCH_LNG)];
  const grid = new Map<string, number[]>();
  pois.forEach((p, idx) => {
    const [i, j] = cellOf(p.lat, p.lng);
    const k = `${i},${j}`;
    const list = grid.get(k);
    if (list) list.push(idx);
    else grid.set(k, [idx]);
  });
  const near: number[] = [];
  for (const c of chargers) {
    const [ci, cj] = cellOf(c.lat, c.lng);
    near.length = 0;
    for (let i = ci - 1; i <= ci + 1; i++) {
      for (let j = cj - 1; j <= cj + 1; j++) {
        const list = grid.get(`${i},${j}`);
        if (list) near.push(...list);
      }
    }
    // Same order as the full list, so ties go the same way.
    near.sort((a, b) => a - b);
    let best: { poi: Poi; d: number; kind: "outline" | "point"; score: number } | null = null;
    for (const idx of near) {
      const poi = pois[idx];
      if (Math.abs(poi.lat - c.lat) > MATCH_LAT || Math.abs(poi.lng - c.lng) > MATCH_LNG) continue;
      const kind = poi.outline ? "outline" : "point";
      const d = poi.outline ? outlineMeters(c, poi.outline) : pointMeters(c, poi);
      const score = d / THRESHOLDS[kind].near;
      if (!best || score < best.score) best = { poi, d, kind, score };
    }
    if (!best || best.d > THRESHOLDS[best.kind].near) continue;
    result.set(c.id, {
      poi: best.poi,
      distanceM: Math.round(best.d),
      measuredTo: best.kind === "outline" ? "building" : "point",
      match: best.d <= THRESHOLDS[best.kind].at ? "at" : "near",
    });
  }
  return result;
}
