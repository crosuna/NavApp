// Settings kept between launches, on this device only: charger type, place choice,
// route corridor width, recent typed place searches, charger filters and the car's range.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { NetworkFilter } from "./data";
import { Filters, NO_FILTERS, readFilters } from "./filters";
import { MAX_RANGE_MI, MIN_RANGE_MI } from "./range";
import { PoiChoice, PRESETS } from "./poi";

const STORAGE_KEY = "navapp.prefs.v1";
export const MAX_RECENT = 5;

export type Prefs = {
  network: NetworkFilter;
  choice: PoiChoice | null;
  corridorMi: 1 | 2 | 5;
  recent: string[];
  filters?: Filters;
  rangeMi?: number | null;
};

type Stored = {
  network?: string;
  choice?: { preset: string } | { custom: string } | null;
  corridorMi?: number;
  recent?: unknown;
  filters?: unknown;
  rangeMi?: unknown;
};

export async function loadPrefs(): Promise<Partial<Prefs>> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const s = JSON.parse(raw) as Stored;
    const out: Partial<Prefs> = {};
    if (s.network === "tesla" || s.network === "all") out.network = s.network;
    if (s.corridorMi === 1 || s.corridorMi === 2 || s.corridorMi === 5) out.corridorMi = s.corridorMi;
    if (s.choice === null) out.choice = null;
    else if (s.choice && "preset" in s.choice) {
      const id = s.choice.preset;
      const preset = PRESETS.find((p) => p.id === id);
      if (preset) out.choice = { kind: "preset", preset };
    } else if (s.choice && "custom" in s.choice && typeof s.choice.custom === "string") {
      out.choice = { kind: "custom", text: s.choice.custom };
    }
    if (Array.isArray(s.recent)) {
      out.recent = s.recent.filter((t): t is string => typeof t === "string").slice(0, MAX_RECENT);
    }
    if (s.filters !== undefined) out.filters = readFilters(s.filters);
    if (typeof s.rangeMi === "number" && s.rangeMi >= MIN_RANGE_MI && s.rangeMi <= MAX_RANGE_MI) {
      out.rangeMi = s.rangeMi;
    }
    return out;
  } catch {
    return {};
  }
}

export function savePrefs(p: Prefs): void {
  const stored: Stored = {
    network: p.network,
    choice: !p.choice
      ? null
      : p.choice.kind === "preset"
        ? { preset: p.choice.preset.id }
        : { custom: p.choice.text },
    corridorMi: p.corridorMi,
    recent: p.recent.slice(0, MAX_RECENT),
    filters: p.filters ?? NO_FILTERS,
    rangeMi: p.rangeMi ?? undefined,
  };
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(stored)).catch(() => {});
}

// Most recent first, no duplicates (case-insensitive).
export function addRecent(list: string[], text: string): string[] {
  const t = text.trim();
  return [t, ...list.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, MAX_RECENT);
}

// Forget saved view settings (network, place, route width, recent searches). Notes are
// stored separately and are kept.
export async function clearPrefs(): Promise<void> {
  await AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
}
