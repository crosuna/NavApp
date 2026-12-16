// Route corridor search on free OpenStreetMap services:
//   - Nominatim for place lookup (fair-use: max 1 request/second, no bulk use)
//   - OSRM public demo server for driving routes (fair-use, demo only)
// Both are fine for development. A production app needs its own or a paid service
// (the plan names Google Routes API).
import * as Location from "expo-location";
import { Platform } from "react-native";
import { Charger, data } from "./data";
import { nominatimSearch } from "./nominatim";
import { isNetworkError, OfflineError } from "./offline";

export const OFFLINE_ROUTE = "No internet connection. Planning a route needs a connection.";

export type LatLng = { lat: number; lng: number };
export type Place = LatLng & { label: string };

export type RouteResult = {
  from: Place;
  to: Place;
  line: LatLng[];
  distanceM: number;
  durationS: number;
};

export type CorridorHit = {
  charger: Charger;
  offRouteM: number; // straight-line distance from the route
  alongM: number; // distance from the start, measured along the route
};

// Browsers refuse a custom User-Agent; native apps should identify themselves.
const HEADERS: Record<string, string> =
  Platform.OS === "web" ? {} : { "User-Agent": "NavApp-dev/0.1" };

function regionViewbox(): string {
  const { south, west, north, east } = data.region.bbox;
  const pad = 0.3; // degrees, a little past the state line
  // left,top,right,bottom
  return [west - pad, north + pad, east + pad, south - pad].join(",");
}

export const MY_LOCATION = "My location";

const LOCATE_TIMEOUT_MS = 15000;

// Device location, for "Near me" and a route that starts at "My location". Never stored;
// sent only in the routing request.
export async function currentPlace(): Promise<Place> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== "granted") {
    throw new Error(
      perm.canAskAgain
        ? "Location permission was not given."
        : "Location is turned off for NavApp. Allow it in the phone's Settings."
    );
  }
  if (Platform.OS !== "web" && !(await Location.hasServicesEnabledAsync())) {
    throw new Error("Location services are off. Turn them on in the phone's Settings.");
  }
  const last = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60 * 1000 }).catch(() => null);
  // A fresh fix can take a long time indoors (or never come); don't wait forever.
  const pos =
    last ??
    (await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Could not find your location in time. Try again.")), LOCATE_TIMEOUT_MS)
      ),
    ]));
  return { lat: pos.coords.latitude, lng: pos.coords.longitude, label: MY_LOCATION };
}

// Resolves "My location" to the device position, anything else through geocode().
export async function resolvePlace(text: string): Promise<Place> {
  return text.trim() === MY_LOCATION ? currentPlace() : geocode(text);
}

export async function geocode(query: string): Promise<Place> {
  const q = query.trim();
  const coords = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (coords) {
    return { lat: Number(coords[1]), lng: Number(coords[2]), label: q };
  }

  let json: any[];
  try {
    json = await nominatimSearch({
      q,
      limit: "1",
      countrycodes: "us",
      viewbox: regionViewbox(),
      bounded: "1",
    });
  } catch (e) {
    if (isNetworkError(e)) throw new OfflineError(OFFLINE_ROUTE);
    throw new Error(`Place lookup failed: ${e instanceof Error ? e.message : "network error"}`);
  }
  if (!json.length) throw new Error(`No place found for "${q}" in the ${data.region.name} area`);
  const hit = json[0];
  return {
    lat: Number(hit.lat),
    lng: Number(hit.lon),
    label: hit.name || String(hit.display_name).split(",")[0],
  };
}

// Up to three driving routes, fastest first. OSRM returns alternatives only when there
// are real ones, so often there is just one.
export async function getRoutes(from: Place, to: Place): Promise<RouteResult[]> {
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&alternatives=3`;
  let res: Response;
  try {
    res = await fetch(url, { headers: HEADERS });
  } catch (e) {
    if (isNetworkError(e)) throw new OfflineError(OFFLINE_ROUTE);
    throw e;
  }
  if (!res.ok) throw new Error(`Routing failed (${res.status})`);
  const json = await res.json();
  const routes: any[] = json.routes ?? [];
  if (json.code !== "Ok" || !routes.length) throw new Error("No driving route found");
  return routes.slice(0, 3).map((r) => ({
    from,
    to,
    line: r.geometry.coordinates.map(([lng, lat]: [number, number]) => ({ lat, lng })),
    distanceM: r.distance,
    durationS: r.duration,
  }));
}

const R = 6371000;
const toRad = (d: number) => (d * Math.PI) / 180;

// Straight-line distance from p to the route line, and how far along the route that point is.
export function distanceToLine(p: LatLng, line: LatLng[]): { offM: number; alongM: number } {
  const cosLat = Math.cos(toRad(p.lat));
  let bestOff = Infinity;
  let bestAlong = 0;
  let walked = 0;
  let prev: [number, number] | null = null;
  for (const q of line) {
    // Flat projection around p, in meters.
    const cur: [number, number] = [toRad(q.lng - p.lng) * R * cosLat, toRad(q.lat - p.lat) * R];
    if (prev) {
      const [x1, y1] = prev;
      const dx = cur[0] - x1;
      const dy = cur[1] - y1;
      const len = Math.hypot(dx, dy);
      const t = len ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / (len * len))) : 0;
      const off = Math.hypot(x1 + t * dx, y1 + t * dy);
      if (off < bestOff) {
        bestOff = off;
        bestAlong = walked + t * len;
      }
      walked += len;
    }
    prev = cur;
  }
  return { offM: bestOff, alongM: bestAlong };
}

// Which parts of a route line pass within maxOffM of a point, found through a grid so a
// long route (thousands of points) is not walked once per charger. Each segment goes in
// every grid cell its box, padded by maxOffM, touches; any point within maxOffM of the
// segment lies in that padded box, so checking only its own cell's segments is exact.
export type LineIndex = { near: (p: LatLng) => { offM: number; alongM: number } | null };

export function lineIndex(line: LatLng[], maxOffM: number): LineIndex {
  let s = Infinity, n = -Infinity;
  for (const p of line) {
    s = Math.min(s, p.lat);
    n = Math.max(n, p.lat);
  }
  const maxAbsLat = Math.max(Math.abs(s), Math.abs(n));
  const padLat = maxOffM / 111000 + 0.001;
  const padLng = padLat / Math.cos(toRad(Math.min(maxAbsLat + padLat, 89)));
  const cell = Math.max(0.02, padLat * 2);
  const key = (i: number, j: number) => i * 100003 + j;

  // Distance from the start to each point, measured along the line.
  const start: number[] = [0];
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1];
    const b = line[k];
    const cosLat = Math.cos(toRad((a.lat + b.lat) / 2));
    start.push(start[k - 1] + Math.hypot(toRad(b.lng - a.lng) * R * cosLat, toRad(b.lat - a.lat) * R));
  }

  const grid = new Map<number, number[]>();
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1];
    const b = line[k];
    const i0 = Math.floor((Math.min(a.lat, b.lat) - padLat) / cell);
    const i1 = Math.floor((Math.max(a.lat, b.lat) + padLat) / cell);
    const j0 = Math.floor((Math.min(a.lng, b.lng) - padLng) / cell);
    const j1 = Math.floor((Math.max(a.lng, b.lng) + padLng) / cell);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const list = grid.get(key(i, j));
        if (list) list.push(k);
        else grid.set(key(i, j), [k]);
      }
    }
  }

  return {
    near(p) {
      const segs = grid.get(key(Math.floor(p.lat / cell), Math.floor(p.lng / cell)));
      if (!segs) return null;
      const cosLat = Math.cos(toRad(p.lat));
      let bestOff = Infinity;
      let bestAlong = 0;
      for (const k of segs) {
        // Flat projection around p, in meters.
        const a = line[k - 1];
        const b = line[k];
        const x1 = toRad(a.lng - p.lng) * R * cosLat;
        const y1 = toRad(a.lat - p.lat) * R;
        const dx = toRad(b.lng - p.lng) * R * cosLat - x1;
        const dy = toRad(b.lat - p.lat) * R - y1;
        const len2 = dx * dx + dy * dy;
        const t = len2 ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / len2)) : 0;
        const off = Math.hypot(x1 + t * dx, y1 + t * dy);
        if (off < bestOff) {
          bestOff = off;
          bestAlong = start[k - 1] + t * (start[k] - start[k - 1]);
        }
      }
      return bestOff <= maxOffM ? { offM: bestOff, alongM: bestAlong } : null;
    },
  };
}

// Chargers within maxOffM of the route line, ordered by where they fall along the route.
export function corridor(chargers: Charger[], line: LatLng[], maxOffM: number): CorridorHit[] {
  if (line.length < 2) return [];
  const index = lineIndex(line, maxOffM);
  const hits: CorridorHit[] = [];
  for (const charger of chargers) {
    const near = index.near(charger);
    if (near) hits.push({ charger, offRouteM: near.offM, alongM: near.alongM });
  }
  return hits.sort((a, b) => a.alongM - b.alongM);
}

// Longest stretch of the route with no stop: start to the first stop, between stops, and
// the last stop to the destination. `alongM` are the stops' positions along the route.
export function longestGap(alongM: number[], totalM: number): number {
  const stops = [...alongM].sort((a, b) => a - b);
  let prev = 0;
  let best = 0;
  for (const a of stops) {
    best = Math.max(best, a - prev);
    prev = a;
  }
  return Math.max(best, totalM - prev);
}

export function formatMiles(m: number): string {
  const mi = m / 1609.344;
  return mi < 10 ? `${mi.toFixed(1)} mi` : `${Math.round(mi)} mi`;
}

export function formatDuration(s: number): string {
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}
