// Web map via Leaflet + OpenStreetMap tiles (react-native-maps has no web support).
// Uses the canvas renderer so statewide data (thousands of markers) stays fast.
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
import { Bbox, Charger, COLORS, DARK_MODE, data, stallsLabel } from "../data";

import { LatLng } from "../route";
import { MapProps, markerColor } from "./mapTypes";

// Dark mode on web: the OpenStreetMap tiles are light only, so invert them.
if (DARK_MODE && typeof document !== "undefined" && !document.getElementById("navapp-dark-tiles")) {
  const style = document.createElement("style");
  style.id = "navapp-dark-tiles";
  style.textContent = ".navapp-dark-tiles { filter: invert(1) hue-rotate(180deg) brightness(0.85) contrast(0.9); }";
  document.head.appendChild(style);
}

// Place dots show from this zoom level in.
const PLACES_MIN_ZOOM = 9;

function FocusOn({ focus }: { focus: MapProps["focus"] }) {
  const map = useMap();
  useEffect(() => {
    if (focus) map.flyTo([focus.lat, focus.lng], Math.max(map.getZoom(), 12), { duration: 0.6 });
  }, [focus?.n]);
  return null;
}

function FlyToSelected({ charger }: { charger: Charger | undefined }) {
  const map = useMap();
  useEffect(() => {
    if (!charger) return;
    // Shift the center down so the marker sits above the detail card.
    const zoom = 15;
    const offsetPx = map.getSize().y * 0.25;
    const point = map.project([charger.lat, charger.lng], zoom).add([0, offsetPx]);
    map.flyTo(map.unproject(point, zoom), zoom, { duration: 0.5 });
  }, [charger?.id]);
  return null;
}

// Fits all route options when a new set of routes arrives (not when switching between them).
function FitRoutes({ lines }: { lines: LatLng[][] }) {
  const map = useMap();
  const key = lines.map((l) => `${l.length}:${l[0]?.lat}`).join("|");
  useEffect(() => {
    const pts = lines.flat();
    if (pts.length) {
      map.fitBounds(
        pts.map((p) => [p.lat, p.lng] as [number, number]),
        { padding: [30, 30] }
      );
    }
  }, [key]);
  return null;
}

function ViewWatcher({
  onZoom,
  onBounds,
}: {
  onZoom: (z: number) => void;
  onBounds?: (b: Bbox) => void;
}) {
  const report = () => {
    const b = map.getBounds();
    onZoom(map.getZoom());
    onBounds?.({ south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() });
  };
  const map = useMapEvents({ moveend: report, zoomend: report });
  useEffect(() => {
    // Leaflet needs a tick to size itself inside the flex layout.
    const t = setTimeout(() => {
      map.invalidateSize();
      report();
    }, 50);
    return () => clearTimeout(t);
  }, []);
  return null;
}

export default function SiteMap({
  chargers,
  matches,
  pois,
  selectedId,
  onSelect,
  routeLines = [],
  activeRoute = 0,
  onRouteSelect,
  onBoundsChange,
  userLocation,
  focus,
}: MapProps) {
  const start = data.region.initialView;
  const selected = chargers.find((c) => c.id === selectedId);
  const [zoom, setZoom] = useState(10);
  const small = zoom < 9;

  return (
    <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
      <MapContainer
        center={[start.lat, start.lng]}
        zoom={10}
        preferCanvas
        style={{ height: "100%", width: "100%" }}
      >
        <TileLayer
          className={DARK_MODE ? "navapp-dark-tiles" : undefined}
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {routeLines.map((line, i) =>
          i === activeRoute ? null : (
            <Polyline
              key={`alt-${i}-${line.length}`}
              positions={line.map((p) => [p.lat, p.lng] as [number, number])}
              pathOptions={{ color: COLORS.routeAlt, weight: 6, opacity: 0.7 }}
              eventHandlers={{ click: () => onRouteSelect?.(i) }}
            >
              <Tooltip sticky>Route {"ABC"[i]} - tap to use</Tooltip>
            </Polyline>
          )
        )}
        {routeLines[activeRoute]?.length ? (
          <Polyline
            key={`active-${activeRoute}-${routeLines[activeRoute].length}`}
            positions={routeLines[activeRoute].map((p) => [p.lat, p.lng] as [number, number])}
            pathOptions={{ color: COLORS.route, weight: 5, opacity: 0.9 }}
          />
        ) : null}
        {zoom >= PLACES_MIN_ZOOM
          ? pois.map((p) => (
              <CircleMarker
                key={p.id}
                center={[p.lat, p.lng]}
                radius={5}
                pathOptions={{ color: COLORS.place, weight: 3, fillColor: "#FFFFFF", fillOpacity: 1 }}
              >
                <Tooltip>{p.name}</Tooltip>
              </CircleMarker>
            ))
          : null}
        {chargers.map((c) => {
          const m = matches.get(c.id);
          return (
            <CircleMarker
              key={c.id}
              center={[c.lat, c.lng]}
              radius={c.id === selectedId ? 11 : small ? (m ? 5 : 3) : m ? 8 : 6}
              pathOptions={{
                color: "#FFFFFF",
                weight: small ? 1 : 2,
                fillColor: markerColor(m),
                fillOpacity: 1,
              }}
              eventHandlers={{ click: () => onSelect(c) }}
            >
              <Tooltip>
                {c.name} - {c.network} - {stallsLabel(c.stalls, "fast")}
                {m ? ` - next to ${m.poi.name}` : ""}
              </Tooltip>
            </CircleMarker>
          );
        })}
        {userLocation ? (
          <CircleMarker
            center={[userLocation.lat, userLocation.lng]}
            radius={8}
            pathOptions={{ color: "#FFFFFF", weight: 3, fillColor: "#1A73E8", fillOpacity: 1 }}
          >
            <Tooltip>You are here</Tooltip>
          </CircleMarker>
        ) : null}
        <ViewWatcher onZoom={setZoom} onBounds={onBoundsChange} />
        <FocusOn focus={focus} />
        <FitRoutes lines={routeLines} />
        <FlyToSelected charger={selected} />
      </MapContainer>
    </View>
  );
}
