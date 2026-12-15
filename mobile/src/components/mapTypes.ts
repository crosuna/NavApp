import { Bbox, Charger, COLORS } from "../data";
import { ChargerMatch, Poi } from "../poi";
import { LatLng } from "../route";

export type MapProps = {
  chargers: Charger[];
  matches: Map<string, ChargerMatch>;
  pois: Poi[];
  selectedId: string | null;
  onSelect: (c: Charger) => void;
  // Every route option; the active one is drawn on top in color, the others in gray.
  routeLines?: LatLng[][];
  activeRoute?: number;
  onRouteSelect?: (index: number) => void;
  onBoundsChange?: (b: Bbox) => void;
  // Device position (drawn as a blue dot) and a one-off request to center the map; a new
  // `n` re-centers even on the same spot.
  userLocation?: LatLng | null;
  focus?: { lat: number; lng: number; n: number } | null;
};

// Native markers are expensive: a statewide view can hold ~2,500 chargers. Keep the selected
// and place-matched ones, then an even sample of the rest; zooming in shows them all.
export const MAX_CHARGER_MARKERS = 400;

export function capMarkers<T extends { id: string }>(
  list: T[],
  keep: (c: T) => boolean,
  max = MAX_CHARGER_MARKERS
): T[] {
  if (list.length <= max) return list;
  const kept = list.filter(keep);
  const rest = list.filter((c) => !keep(c));
  const room = Math.max(0, max - kept.length);
  if (!room) return kept;
  const step = rest.length / room;
  for (let i = 0; i < room; i++) kept.push(rest[Math.floor(i * step)]);
  return kept;
}

export function markerColor(m: ChargerMatch | undefined): string {
  return m?.match === "at" ? COLORS.at : m?.match === "near" ? COLORS.near : COLORS.none;
}
