// Web map via Leaflet + OpenStreetMap tiles (react-native-maps has no web support).
// Uses the canvas renderer so statewide data (about 1,000 markers) stays fast.
import "leaflet/dist/leaflet.css";
import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  CircleMarker,
  MapContainer,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { data, matchColor, matchLabel, Site } from "../data";
import { LatLng } from "../route";

type Props = {
  sites: Site[];
  selectedId: string | null;
  onSelect: (site: Site) => void;
  routeLine?: LatLng[] | null;
};

// Target dots show from this zoom level in.
const TARGETS_MIN_ZOOM = 9;

function FlyToSelected({ site }: { site: Site | undefined }) {
  const map = useMap();
  useEffect(() => {
    if (!site) return;
    // Shift the center down so the marker sits above the detail card.
    const zoom = 15;
    const offsetPx = map.getSize().y * 0.25;
    const point = map.project([site.lat, site.lng], zoom).add([0, offsetPx]);
    map.flyTo(map.unproject(point, zoom), zoom, { duration: 0.5 });
  }, [site?.id]);
  return null;
}

function FitRoute({ line }: { line: LatLng[] | null | undefined }) {
  const map = useMap();
  useEffect(() => {
    if (line?.length) {
      map.fitBounds(
        line.map((p) => [p.lat, p.lng] as [number, number]),
        { padding: [30, 30] }
      );
    }
  }, [line]);
  return null;
}

function ZoomWatcher({ onZoom }: { onZoom: (z: number) => void }) {
  const map = useMapEvents({ zoomend: () => onZoom(map.getZoom()) });
  return null;
}

export default function SiteMap({ sites, selectedId, onSelect, routeLine }: Props) {
  const start = data.region.initialView;
  const selected = sites.find((s) => s.id === selectedId);
  const [zoom, setZoom] = useState(10);

  return (
    <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
      <MapContainer
        center={[start.lat, start.lng]}
        zoom={10}
        preferCanvas
        style={{ height: "100%", width: "100%" }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {routeLine?.length ? (
          <Polyline
            positions={routeLine.map((p) => [p.lat, p.lng] as [number, number])}
            pathOptions={{ color: "#1A73E8", weight: 5, opacity: 0.85 }}
          />
        ) : null}
        {zoom >= TARGETS_MIN_ZOOM
          ? data.targets.map((t) => (
              <CircleMarker
                key={t.id}
                center={[t.lat, t.lng]}
                radius={5}
                pathOptions={{ color: "#CC0000", weight: 3, fillColor: "#FFFFFF", fillOpacity: 1 }}
              >
                <Tooltip>{t.branch ? `Target ${t.branch}` : "Target"}</Tooltip>
              </CircleMarker>
            ))
          : null}
        {sites.map((s) => (
          <CircleMarker
            key={s.id}
            center={[s.lat, s.lng]}
            radius={s.id === selectedId ? 11 : zoom < 8 ? 5 : 8}
            pathOptions={{
              color: "#FFFFFF",
              weight: zoom < 8 ? 1 : 2,
              fillColor: matchColor(s.targetMatch),
              fillOpacity: 1,
            }}
            eventHandlers={{ click: () => onSelect(s) }}
          >
            <Tooltip>
              {s.name}, {s.city} - {s.stalls} stalls - {matchLabel(s.targetMatch)}
            </Tooltip>
          </CircleMarker>
        ))}
        <ZoomWatcher onZoom={setZoom} />
        <FitRoute line={routeLine} />
        <FlyToSelected site={selected} />
      </MapContainer>
    </View>
  );
}
