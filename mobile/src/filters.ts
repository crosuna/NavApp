// Charger filters the user picks: plug types, a minimum number of fast stalls, and saved
// sites only. Kept on the device with the other settings.
import { Charger } from "./data";

export type Plug = "nacs" | "ccs" | "chademo";
export const PLUGS: { id: Plug; label: string; codes: string[] }[] = [
  { id: "nacs", label: "NACS (Tesla)", codes: ["TESLA"] },
  { id: "ccs", label: "CCS", codes: ["J1772COMBO"] },
  { id: "chademo", label: "CHAdeMO", codes: ["CHADEMO"] },
];

export const MIN_STALLS = [1, 2, 4, 8] as const;
export type MinStalls = (typeof MIN_STALLS)[number];

export type Filters = { plugs: Plug[]; minStalls: MinStalls; savedOnly: boolean };
export const NO_FILTERS: Filters = { plugs: [], minStalls: 1, savedOnly: false };

export function isFiltering(f: Filters): boolean {
  return f.plugs.length > 0 || f.minStalls > 1 || f.savedOnly;
}

/** A charger passes if it has any of the chosen plugs (none chosen: any plug). */
export function applyFilters(chargers: Charger[], f: Filters, saved?: Set<string>): Charger[] {
  if (!isFiltering(f)) return chargers;
  const codes = new Set(PLUGS.filter((p) => f.plugs.includes(p.id)).flatMap((p) => p.codes));
  return chargers.filter(
    (c) =>
      c.stalls >= f.minStalls &&
      (!codes.size || (c.connectors ?? []).some((k) => codes.has(k))) &&
      (!f.savedOnly || !!saved?.has(c.id))
  );
}

/** "CCS, 4+ stalls, saved", for the folded header line. Empty when not filtering. */
export function filtersSummary(f: Filters): string {
  const parts: string[] = [];
  if (f.plugs.length) parts.push(PLUGS.filter((p) => f.plugs.includes(p.id)).map((p) => p.label).join(" or "));
  if (f.minStalls > 1) parts.push(`${f.minStalls}+ stalls`);
  if (f.savedOnly) parts.push("saved");
  return parts.join(", ");
}

/** Saved settings may be from an older version or edited by hand: keep what is valid. */
export function readFilters(raw: unknown): Filters {
  const r = (raw ?? {}) as Record<string, unknown>;
  const plugs = Array.isArray(r.plugs)
    ? PLUGS.map((p) => p.id).filter((id) => (r.plugs as unknown[]).includes(id))
    : [];
  const minStalls = MIN_STALLS.includes(r.minStalls as MinStalls) ? (r.minStalls as MinStalls) : 1;
  return { plugs, minStalls, savedOnly: r.savedOnly === true };
}
