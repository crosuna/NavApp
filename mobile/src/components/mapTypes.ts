import { Bbox, Charger, COLORS } from "../data";
import { ChargerMatch, Poi } from "../poi";
import { LatLng } from "../route";

export type MapProps = {
  chargers: Charger[];
  matches: Map<string, ChargerMatch>;
  pois: Poi[];
  selectedId: string | null;
  onSelect: (c: Charger) => void;
  routeLine?: LatLng[] | null;
  onBoundsChange?: (b: Bbox) => void;
};

export function markerColor(m: ChargerMatch | undefined): string {
  return m?.match === "at" ? COLORS.at : m?.match === "near" ? COLORS.near : COLORS.none;
}
