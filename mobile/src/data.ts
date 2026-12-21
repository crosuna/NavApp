import { Appearance, Linking, Platform } from "react-native";
import raw from "../data/chargers.json";

export type Charger = {
  id: string;
  name: string;
  network: string;
  tesla: boolean;
  address: string;
  city: string;
  state?: string; // two-letter code; present in data built since multi-state support
  zip: string;
  lat: number;
  lng: number;
  stalls: number;
  facilityType?: string;
  hours?: string;
  pricing?: string;
  connectors?: string[];
};

export type Bbox = { south: number; west: number; north: number; east: number };

export type ChargerData = {
  generatedAt: string;
  region: {
    name: string;
    state: string; // "CA", "CA,NV" or "US"
    states?: string[];
    bbox: Bbox;
    initialView: { name: string; lat: number; lng: number; latDelta: number };
  };
  source: string;
  chargers: Charger[];
};

export const data = raw as ChargerData;

const multiState = (data.region.states?.length ?? 1) > 1;

// "Fresno", or "Fresno, CA" when the data covers more than one state.
export function cityLabel(c: Charger): string {
  return multiState && c.state ? `${c.city}, ${c.state}` : c.city;
}

export type NetworkFilter = "tesla" | "all";

export function filterNetwork(chargers: Charger[], f: NetworkFilter): Charger[] {
  return f === "tesla" ? chargers.filter((c) => c.tesla) : chargers;
}

// Case-insensitive match on name, network, city, address and zip; every word must match.
export function searchChargers(chargers: Charger[], query: string): Charger[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return chargers;
  return chargers.filter((c) => {
    const hay = `${c.name} ${c.network} ${c.city} ${c.state ?? ""} ${c.address} ${c.zip}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function inBbox(p: { lat: number; lng: number }, b: Bbox): boolean {
  return p.lat >= b.south && p.lat <= b.north && p.lng >= b.west && p.lng <= b.east;
}

// Light or dark, following the phone's setting when the app starts.
const LIGHT = {
  at: "#0A8F5A",
  near: "#E07B00",
  none: "#3E4A59",
  place: "#7B3FE4",
  route: "#1A73E8",
  routeAlt: "#8A96A3",
  routeTint: "#E8F0FE", // selected route option
  bg: "#F4F5F7",
  card: "#FFFFFF",
  text: "#171A1F",
  muted: "#5F6B7A",
  border: "#DDE1E6",
  error: "#C62828",
  danger: "#C62828",
  onText: "#FFFFFF", // text on a COLORS.text background (dark buttons)
  overlay: "rgba(255,255,255,0.95)", // map legend
};

const DARK: typeof LIGHT = {
  at: "#2DB67C",
  near: "#F29A2E",
  none: "#8A97A8",
  place: "#A77BFF",
  route: "#5B9BFF",
  routeAlt: "#6B7682",
  routeTint: "#1B2B45",
  bg: "#0F1115",
  card: "#1A1D23",
  text: "#E8EAED",
  muted: "#9AA4B1",
  border: "#2E333B",
  error: "#FF6B6B",
  danger: "#FF6B6B",
  onText: "#111317",
  overlay: "rgba(26,29,35,0.95)",
};

export const DARK_MODE = Appearance.getColorScheme() === "dark";
export const COLORS = DARK_MODE ? DARK : LIGHT;

// "SHOPPING_CENTER" -> "Shopping center"
export function facilityLabel(f?: string | null): string {
  if (!f) return "Not listed";
  const s = f.toLowerCase().replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const CONNECTOR_NAMES: Record<string, string> = {
  TESLA: "NACS (Tesla)",
  J1772COMBO: "CCS",
  CHADEMO: "CHAdeMO",
  J1772: "J1772",
};

export function connectorLabel(list?: string[]): string {
  if (!list?.length) return "Not listed";
  return list.map((c) => CONNECTOR_NAMES[c] ?? c).join(", ");
}

// "1 stall", "4 stalls"; `kind` goes in between: "1 fast stall".
export function stallsLabel(n: number, kind = ""): string {
  return `${n} ${kind ? `${kind} ` : ""}${n === 1 ? "stall" : "stalls"}`;
}

export function formatDistance(m: number): string {
  const feet = m * 3.28084;
  if (feet < 1000) return `${Math.round(feet / 10) * 10} ft`;
  return `${(m / 1609.344).toFixed(1)} mi`;
}

type Point = { lat: number; lng: number };
const pt = (p: Point) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

// Google Maps directions links take stops ("waypoints") on every platform: the app if
// installed, else the browser. Apple Maps links can't add stops, so iPhone uses this too.
// Google Maps reads at most 9 stops from a link.
export const MAX_LINK_STOPS = 9;

export function tripUrl(from: Point, stops: Point[], to: Point): string {
  const via = stops.slice(0, MAX_LINK_STOPS).map(pt).join("|");
  return (
    "https://www.google.com/maps/dir/?api=1&travelmode=driving" +
    `&origin=${pt(from)}&destination=${pt(to)}` +
    (via ? `&waypoints=${encodeURIComponent(via)}` : "")
  );
}

export function openTrip(from: Point, stops: Point[], to: Point) {
  Linking.openURL(tripUrl(from, stops, to));
}

/** Directions for a route with one charger as a stop on the way. */
export function stopoverUrl(from: Point, stop: Point, to: Point): string {
  return tripUrl(from, [stop], to);
}

export function openStopover(from: Point, stop: Point, to: Point) {
  openTrip(from, [stop], to);
}

/** Text for sharing a site: name, address and a map link anyone can open. */
export function shareText(c: Charger): string {
  const where = c.name === c.address ? cityLabel(c) : `${c.address}, ${cityLabel(c)}`;
  return (
    `${c.name} (${c.network}, ${stallsLabel(c.stalls, "fast")})\n${where}\n` +
    `https://www.google.com/maps/search/?api=1&query=${pt(c)}`
  );
}

export function openDirections(lat: number, lng: number, label: string) {
  const q = encodeURIComponent(label);
  const url =
    Platform.OS === "ios"
      ? `http://maps.apple.com/?daddr=${lat},${lng}&q=${q}`
      : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  Linking.openURL(url);
}
