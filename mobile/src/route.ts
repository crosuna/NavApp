// Route corridor search on free OpenStreetMap services:
//   - Nominatim for place lookup (fair-use: max 1 request/second, no bulk use)
//   - OSRM public demo server for driving routes (fair-use, demo only)
// Both are fine for development. A production app needs its own or a paid service
// (the plan names Google Routes API).
import * as Location from "expo-location";
import { Platform } from "react-native";
import { data, Site } from "./data";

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
  site: Site;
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

// Device location. Used only to start a route; never stored or sent anywhere except the
// routing request.
export async function currentPlace(): Promise<Place> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== "granted") {
    throw new Error("Location permission was not given. Type a start place instead.");
  }
  const pos =
    (await Location.getLastKnownPositionAsync({ maxAge: 5 * 60 * 1000 })) ??
    (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
  return { lat: pos.coords.latitude, lng: pos.coords.longitude, label: MY_LOCATION };
}

// Resolves "My location" to the device position, anything else through geocode().
export async function resolvePlace(text: string): Promise<Place> {
  return text.trim() === MY_LOCATION ? currentPlace() : geocode(text);
}

let lastGeocodeAt = 0;

export async function geocode(query: string): Promise<Place> {
  const q = query.trim();
  const coords = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (coords) {
    return { lat: Number(coords[1]), lng: Number(coords[2]), label: q };
  }

  // Nominatim usage policy: at most one request per second.
  const wait = lastGeocodeAt + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastGeocodeAt = Date.now();

  const params = new URLSearchParams({
    q,
    format: "jsonv2",
    limit: "1",
    countrycodes: "us",
    viewbox: regionViewbox(),
    bounded: "1",
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: HEADERS,
  });
  if (!res.ok) throw new Error(`Place lookup failed (${res.status})`);
  const json = await res.json();
  if (!json.length) throw new Error(`No place found for "${q}" in the ${data.region.name} area`);
  const hit = json[0];
  return {
    lat: Number(hit.lat),
    lng: Number(hit.lon),
    label: hit.name || String(hit.display_name).split(",")[0],
  };
}

export async function getRoute(from: Place, to: Place): Promise<RouteResult> {
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`Routing failed (${res.status})`);
  const json = await res.json();
  const r = json.routes?.[0];
  if (json.code !== "Ok" || !r) throw new Error("No driving route found");
  return {
    from,
    to,
    line: r.geometry.coordinates.map(([lng, lat]: [number, number]) => ({ lat, lng })),
    distanceM: r.distance,
    durationS: r.duration,
  };
}

// Sites within maxOffM of the route line, ordered by where they fall along the route.
export function corridor(sites: Site[], line: LatLng[], maxOffM: number): CorridorHit[] {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const hits: CorridorHit[] = [];

  for (const site of sites) {
    const cosLat = Math.cos(toRad(site.lat));
    // Flat projection around the site, in meters.
    const pts = line.map((p) => [
      toRad(p.lng - site.lng) * R * cosLat,
      toRad(p.lat - site.lat) * R,
    ]);
    let bestOff = Infinity;
    let bestAlong = 0;
    let walked = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[i + 1];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      const t = len ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / (len * len))) : 0;
      const off = Math.hypot(x1 + t * dx, y1 + t * dy);
      if (off < bestOff) {
        bestOff = off;
        bestAlong = walked + t * len;
      }
      walked += len;
    }
    if (bestOff <= maxOffM) hits.push({ site, offRouteM: bestOff, alongM: bestAlong });
  }
  return hits.sort((a, b) => a.alongM - b.alongM);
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
