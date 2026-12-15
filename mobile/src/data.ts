import { Linking, Platform } from "react-native";
import raw from "../data/sites.json";

export type TargetMatch = "at" | "near" | "none";

export type TargetStore = {
  id: string;
  name: string;
  branch: string | null;
  address: string | null;
  city?: string | null;
  lat: number;
  lng: number;
  distanceM?: number;
  measuredTo?: "building" | "point";
};

export type Site = {
  id: string;
  name: string;
  fullName: string;
  address: string;
  city: string;
  zip: string;
  lat: number;
  lng: number;
  stalls: number;
  facilityType: string | null;
  status: string;
  hours: string | null;
  pricing: string | null;
  connectors: string[];
  openDate: string | null;
  lastConfirmed: string | null;
  targetMatch: TargetMatch;
  nearestTarget: TargetStore | null;
};

export type SiteData = {
  generatedAt: string;
  region: {
    name: string;
    state: string;
    iso: string;
    bbox: { south: number; west: number; north: number; east: number };
    initialView: { name: string; lat: number; lng: number; latDelta: number };
  };
  thresholds: Record<"outline" | "point", { at: number; near: number }>;
  sources: { sites: string; targets: string };
  sites: Site[];
  targets: TargetStore[];
};

export const data = raw as SiteData;

export type Filter = "all" | "target";

export function filterSites(sites: Site[], filter: Filter): Site[] {
  if (filter === "target") return sites.filter((s) => s.targetMatch !== "none");
  return sites;
}

// Case-insensitive match on name, city, address and zip; every word must match.
export function searchSites(sites: Site[], query: string): Site[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return sites;
  return sites.filter((s) => {
    const hay = `${s.name} ${s.city} ${s.address} ${s.zip} ${s.fullName}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// At-Target sites first, then near, then the rest; alphabetical within each group.
export function sortSites(sites: Site[]): Site[] {
  const rank: Record<TargetMatch, number> = { at: 0, near: 1, none: 2 };
  return [...sites].sort(
    (a, b) => rank[a.targetMatch] - rank[b.targetMatch] || a.name.localeCompare(b.name)
  );
}

export const COLORS = {
  at: "#CC0000",
  near: "#E07B00",
  none: "#3E4A59",
  target: "#CC0000",
  bg: "#F4F5F7",
  card: "#FFFFFF",
  text: "#171A1F",
  muted: "#5F6B7A",
  border: "#DDE1E6",
};

export function matchColor(m: TargetMatch): string {
  return COLORS[m];
}

export function matchLabel(m: TargetMatch): string {
  if (m === "at") return "At Target";
  if (m === "near") return "Near Target";
  return "No Target nearby";
}

// "SHOPPING_CENTER" -> "Shopping center"
export function facilityLabel(f: string | null): string {
  if (!f) return "Not listed";
  const s = f.toLowerCase().replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function statusLabel(code: string): string {
  if (code === "E") return "Open";
  if (code === "T") return "Temporarily unavailable";
  if (code === "P") return "Planned";
  return code;
}

export function formatDistance(m: number): string {
  const feet = m * 3.28084;
  if (feet < 1000) return `${Math.round(feet / 10) * 10} ft`;
  return `${(m / 1609.344).toFixed(1)} mi`;
}

export function openDirections(lat: number, lng: number, label: string) {
  const q = encodeURIComponent(label);
  const url =
    Platform.OS === "ios"
      ? `http://maps.apple.com/?daddr=${lat},${lng}&q=${q}`
      : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  Linking.openURL(url);
}
