// Nominatim (nominatim.openstreetmap.org): the free OpenStreetMap geocoder.
// Usage policy: at most one request per second, identify the app, no bulk use. Every
// Nominatim request in the app goes through here so that limit holds across route
// geocoding and place search. A released app needs its own or a paid provider.
import { Platform } from "react-native";

const BASE = "https://nominatim.openstreetmap.org/search";
const GAP_MS = 1100;

// Browsers refuse a custom User-Agent; native apps should identify themselves.
const HEADERS: Record<string, string> =
  Platform.OS === "web" ? {} : { "User-Agent": "NavApp-dev/0.1" };

let queue: Promise<void> = Promise.resolve();
let lastAt = 0;

// Resolves when this caller may send its request: one at a time, GAP_MS apart.
function nextSlot(): Promise<void> {
  const slot = queue.then(async () => {
    const wait = lastAt + GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastAt = Date.now();
  });
  queue = slot.catch(() => undefined);
  return slot;
}

export async function nominatimSearch(
  params: Record<string, string>,
  timeoutMs = 15000
): Promise<any[]> {
  const started = Date.now();
  await nextSlot();
  const left = timeoutMs - (Date.now() - started);
  if (left < 1000) throw new Error("timed out");
  const qs = new URLSearchParams({ format: "jsonv2", ...params });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), left);
  try {
    const res = await fetch(`${BASE}?${qs}`, { headers: HEADERS, signal: ctrl.signal });
    if (!res.ok) throw new Error(`search server busy (${res.status})`);
    const json = await res.json();
    return Array.isArray(json) ? json : [];
  } finally {
    clearTimeout(timer);
  }
}
