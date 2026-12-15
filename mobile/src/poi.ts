// Places of interest from OpenStreetMap.
// - Brand presets marked "bundled" ship with the app (data/places.json): instant, offline.
// - Other presets (coffee, grocery, ...) and typed searches are looked up live from the
//   Overpass API (free, fair use, often slow): only in the map area or along a route.
import { Platform } from "react-native";
import bundledRaw from "../data/places.json";
import presetsRaw from "../data/place-presets.json";
import { Bbox, Charger, inBbox } from "./data";
import { distanceToLine, LatLng } from "./route";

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

export type SearchArea =
  | { kind: "bbox"; bbox: Bbox }
  | { kind: "route"; line: LatLng[]; radiusM: number };

// Distance thresholds. Store outlines: to the nearest wall. Points: to the point.
export const THRESHOLDS = {
  outline: { at: 200, near: 500 },
  point: { at: 250, near: 600 },
};

// Largest map area (degrees of latitude) for a live lookup, to stay within fair use.
export const MAX_LIVE_LAT_SPAN = 0.8;
const LIVE_TIMEOUT_MS = 45000;
const MAX_RESULTS = 1500;

const OVERPASS_URLS = [
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];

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

function inArea(p: LatLng, area: SearchArea): boolean {
  if (area.kind === "bbox") return inBbox(p, area.bbox);
  return distanceToLine(p, area.line).offM <= area.radiusM;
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

function areaFilter(area: SearchArea): string {
  if (area.kind === "bbox") {
    const b = area.bbox;
    return `(${b.south.toFixed(4)},${b.west.toFixed(4)},${b.north.toFixed(4)},${b.east.toFixed(4)})`;
  }
  const pts = simplify(area.line)
    .map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`)
    .join(",");
  return `(around:${Math.round(area.radiusM)},${pts})`;
}

async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function livePois(choice: PoiChoice, area: SearchArea): Promise<Poi[]> {
  const filter = areaFilter(area);
  const body = selectorsFor(choice)
    .map((s) => `nwr${s}${filter};`)
    .join("\n");
  const query = `[out:json][timeout:40];\n(\n${body}\n);\nout geom ${MAX_RESULTS};`;
  const started = Date.now();

  let lastErr: unknown;
  for (const url of OVERPASS_URLS) {
    const left = LIVE_TIMEOUT_MS - (Date.now() - started);
    if (left < 3000) break;
    try {
      const res = await fetchWithTimeout(
        url,
        {
          method: "POST",
          headers: { ...HEADERS, "Content-Type": "application/x-www-form-urlencoded" },
          body: "data=" + encodeURIComponent(query),
        },
        left
      );
      const text = await res.text();
      if (!res.ok) throw new Error(`server busy (${res.status})`);
      const json = JSON.parse(text);
      // A busy server can answer 200 with partial results and an error remark.
      if (json.remark && /error|timeout|out of memory/i.test(json.remark)) {
        throw new Error("server busy (partial result)");
      }
      return parseOverpass(json, choiceLabel(choice));
    } catch (e) {
      lastErr = e;
    }
  }
  const msg = lastErr instanceof Error && lastErr.name !== "AbortError" ? lastErr.message : "timed out";
  throw new Error(`Place lookup failed: ${msg}. The free OpenStreetMap server may be busy; try again.`);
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

// ---------- Public API ----------

export async function getPois(choice: PoiChoice, area: SearchArea): Promise<Poi[]> {
  if (choice.kind === "preset" && choice.preset.bundled) {
    return bundledPois(choice.preset).filter((p) => inArea(p, area));
  }
  return livePois(choice, area);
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
export function matchChargers(chargers: Charger[], pois: Poi[]): Map<string, ChargerMatch> {
  const result = new Map<string, ChargerMatch>();
  if (!pois.length) return result;
  for (const c of chargers) {
    let best: { poi: Poi; d: number; kind: "outline" | "point"; score: number } | null = null;
    for (const poi of pois) {
      if (Math.abs(poi.lat - c.lat) > 0.01 || Math.abs(poi.lng - c.lng) > 0.012) continue;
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
