// Native map (iOS: Apple Maps, Android: Google Maps) via react-native-maps.
// The web build uses SiteMap.web.tsx instead.
// Only markers inside the visible area (plus a margin) are drawn, so statewide data stays fast.
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import MapView, { Marker, Polyline, Region } from "react-native-maps";
import { Bbox, COLORS, data } from "../data";
import { MapProps, markerColor } from "./mapTypes";

// Hide place dots and draw no more than this many chargers when zoomed far out.
const PLACES_MAX_LAT_DELTA = 1.2;
const MAX_CHARGER_MARKERS = 400;

// Native markers are expensive: a statewide view can hold ~2,500 chargers. Keep the selected
// and place-matched ones, then an even sample of the rest; zooming in shows them all.
function capMarkers<T extends { id: string }>(list: T[], keep: (c: T) => boolean): T[] {
  if (list.length <= MAX_CHARGER_MARKERS) return list;
  const kept = list.filter(keep);
  const rest = list.filter((c) => !keep(c));
  const room = Math.max(0, MAX_CHARGER_MARKERS - kept.length);
  if (!room) return kept;
  const step = rest.length / room;
  for (let i = 0; i < room; i++) kept.push(rest[Math.floor(i * step)]);
  return kept;
}

function inRegion(p: { lat: number; lng: number }, r: Region, margin = 0.5): boolean {
  return (
    Math.abs(p.lat - r.latitude) <= r.latitudeDelta * (0.5 + margin) &&
    Math.abs(p.lng - r.longitude) <= r.longitudeDelta * (0.5 + margin)
  );
}

function toBbox(r: Region): Bbox {
  return {
    south: r.latitude - r.latitudeDelta / 2,
    north: r.latitude + r.latitudeDelta / 2,
    west: r.longitude - r.longitudeDelta / 2,
    east: r.longitude + r.longitudeDelta / 2,
  };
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
  const mapRef = useRef<MapView>(null);
  const start = data.region.initialView;
  const initialRegion: Region = {
    latitude: start.lat,
    longitude: start.lng,
    latitudeDelta: start.latDelta,
    longitudeDelta: start.latDelta,
  };
  const [region, setRegion] = useState<Region>(initialRegion);

  useEffect(() => {
    onBoundsChange?.(toBbox(initialRegion));
  }, []);

  useEffect(() => {
    const c = chargers.find((x) => x.id === selectedId);
    if (c && mapRef.current) {
      mapRef.current.animateToRegion(
        // Center below the charger so the marker sits above the detail card.
        { latitude: c.lat - 0.03 * 0.25, longitude: c.lng, latitudeDelta: 0.03, longitudeDelta: 0.03 },
        400
      );
    }
  }, [selectedId]);

  useEffect(() => {
    if (focus && mapRef.current) {
      mapRef.current.animateToRegion(
        { latitude: focus.lat, longitude: focus.lng, latitudeDelta: 0.12, longitudeDelta: 0.12 },
        500
      );
    }
  }, [focus?.n]);

  // Fit all route options when a new set arrives (not when switching between them).
  const routesKey = routeLines.map((l) => `${l.length}:${l[0]?.lat}`).join("|");
  useEffect(() => {
    const pts = routeLines.flat();
    if (pts.length && mapRef.current) {
      mapRef.current.fitToCoordinates(
        pts.map((p) => ({ latitude: p.lat, longitude: p.lng })),
        { edgePadding: { top: 40, right: 40, bottom: 40, left: 40 }, animated: true }
      );
    }
  }, [routesKey]);

  const visibleChargers = useMemo(
    () =>
      capMarkers(
        chargers.filter((c) => c.id === selectedId || inRegion(c, region)),
        (c) => c.id === selectedId || matches.has(c.id)
      ),
    [chargers, region, selectedId, matches]
  );
  const visiblePois = useMemo(
    () => (region.latitudeDelta > PLACES_MAX_LAT_DELTA ? [] : pois.filter((p) => inRegion(p, region))),
    [pois, region]
  );
  // Custom-view markers with tracksViewChanges off can be captured before they have drawn
  // (blank on Android). Track briefly after the set changes, then stop for speed.
  const [trackPlaces, setTrackPlaces] = useState(true);
  useEffect(() => {
    setTrackPlaces(true);
    const t = setTimeout(() => setTrackPlaces(false), 800);
    return () => clearTimeout(t);
  }, [visiblePois]);

  return (
    <MapView
      ref={mapRef}
      style={StyleSheet.absoluteFill}
      initialRegion={initialRegion}
      onRegionChangeComplete={(r) => {
        setRegion(r);
        onBoundsChange?.(toBbox(r));
      }}
      showsUserLocation={!!userLocation}
    >
      {routeLines.map((line, i) =>
        i === activeRoute ? null : (
          <Polyline
            key={`alt-${i}-${line.length}`}
            coordinates={line.map((p) => ({ latitude: p.lat, longitude: p.lng }))}
            strokeColor={COLORS.routeAlt}
            strokeWidth={6}
            tappable
            onPress={() => onRouteSelect?.(i)}
          />
        )
      )}
      {routeLines[activeRoute]?.length ? (
        <Polyline
          key={`active-${activeRoute}-${routeLines[activeRoute].length}`}
          coordinates={routeLines[activeRoute].map((p) => ({ latitude: p.lat, longitude: p.lng }))}
          strokeColor={COLORS.route}
          strokeWidth={5}
          zIndex={2}
        />
      ) : null}
      {visiblePois.map((p) => (
        <Marker
          key={p.id}
          coordinate={{ latitude: p.lat, longitude: p.lng }}
          title={p.name}
          anchor={{ x: 0.5, y: 0.5 }}
          tracksViewChanges={trackPlaces}
        >
          <View style={styles.placeDot} />
        </Marker>
      ))}
      {visibleChargers.map((c) => {
        const m = matches.get(c.id);
        return (
          <Marker
            key={c.id}
            coordinate={{ latitude: c.lat, longitude: c.lng }}
            title={c.name}
            description={`${c.network} - ${c.stalls} fast stalls${m ? ` - next to ${m.poi.name}` : ""}`}
            pinColor={markerColor(m)}
            onPress={() => onSelect(c)}
          />
        );
      })}
    </MapView>
  );
}

const styles = StyleSheet.create({
  placeDot: {
    width: 12,
    height: 12,
    borderRadius: 3,
    backgroundColor: "#FFFFFF",
    borderWidth: 3,
    borderColor: COLORS.place,
  },
});
