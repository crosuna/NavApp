// Sentences for screen readers (TalkBack, VoiceOver). The screen packs these facts into
// short rows with dashes and colors; read aloud, they need words.

import { Charger, cityLabel, facilityLabel, formatDistance, stallsLabel } from "./data";
import type { ChargerMatch } from "./poi";
import type { CorridorHit } from "./route";
import { formatMiles } from "./route";

export function siteSummary(
  c: Charger,
  m: ChargerMatch | undefined,
  hit?: CorridorHit,
  codeSaved = false
): string {
  const parts = [`${c.name}, ${c.network}`, cityLabel(c), stallsLabel(c.stalls, "fast")];
  if (c.facilityType) parts.push(facilityLabel(c.facilityType));
  if (m) parts.push(`${m.match === "at" ? "At" : "Near"} ${m.poi.name}, ${formatDistance(m.distanceM)}`);
  if (hit) {
    parts.push(`Mile ${(hit.alongM / 1609.344).toFixed(1)} of the route, ${formatMiles(hit.offRouteM)} off route`);
  }
  if (codeSaved) parts.push("Access code saved");
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(". ") + ".";
}
