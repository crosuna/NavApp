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

export function markerColor(m: ChargerMatch | undefined): string {
  return m?.match === "at" ? COLORS.at : m?.match === "near" ? COLORS.near : COLORS.none;
}
