// Native map (iOS: Apple Maps, Android: Google Maps) via react-native-maps.
// The web build uses SiteMap.web.tsx instead.
// Only markers inside the visible area (plus a margin) are drawn, so statewide data stays fast.
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import MapView, { Marker, Polyline, Region } from "react-native-maps";
import { data, matchColor, matchLabel, Site } from "../data";
import { LatLng } from "../route";

type Props = {
  sites: Site[];
  selectedId: string | null;
  onSelect: (site: Site) => void;
  routeLine?: LatLng[] | null;
};

// Hide Target dots when zoomed out past this many degrees of latitude.
const TARGETS_MAX_LAT_DELTA = 1.2;

function inRegion(p: { lat: number; lng: number }, r: Region, margin = 0.5): boolean {
  const latPad = r.latitudeDelta * (0.5 + margin);
  const lngPad = r.longitudeDelta * (0.5 + margin);
  return (
    Math.abs(p.lat - r.latitude) <= latPad && Math.abs(p.lng - r.longitude) <= lngPad
  );
}

export default function SiteMap({ sites, selectedId, onSelect, routeLine }: Props) {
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
    const s = sites.find((x) => x.id === selectedId);
    if (s && mapRef.current) {
      mapRef.current.animateToRegion(
        // Center below the site so the marker sits above the detail card.
        { latitude: s.lat - 0.03 * 0.25, longitude: s.lng, latitudeDelta: 0.03, longitudeDelta: 0.03 },
        400
      );
    }
  }, [selectedId]);

  useEffect(() => {
    if (routeLine?.length && mapRef.current) {
      mapRef.current.fitToCoordinates(
        routeLine.map((p) => ({ latitude: p.lat, longitude: p.lng })),
        { edgePadding: { top: 40, right: 40, bottom: 40, left: 40 }, animated: true }
      );
    }
  }, [routeLine]);

  const visibleSites = useMemo(
    () => sites.filter((s) => s.id === selectedId || inRegion(s, region)),
    [sites, region, selectedId]
  );
  const visibleTargets = useMemo(
    () =>
      region.latitudeDelta > TARGETS_MAX_LAT_DELTA
        ? []
        : data.targets.filter((t) => inRegion(t, region)),
    [region]
  );

  return (
    <MapView
      ref={mapRef}
      style={StyleSheet.absoluteFill}
      initialRegion={initialRegion}
      onRegionChangeComplete={setRegion}
      showsUserLocation={false}
    >
      {routeLine?.length ? (
        <Polyline
          coordinates={routeLine.map((p) => ({ latitude: p.lat, longitude: p.lng }))}
          strokeColor="#1A73E8"
          strokeWidth={5}
        />
      ) : null}
      {visibleTargets.map((t) => (
        <Marker
          key={t.id}
          coordinate={{ latitude: t.lat, longitude: t.lng }}
          title={t.branch ? `Target ${t.branch}` : "Target"}
          description={t.address ?? undefined}
          anchor={{ x: 0.5, y: 0.5 }}
          tracksViewChanges={false}
        >
          <View style={styles.targetDot} />
        </Marker>
      ))}
      {visibleSites.map((s) => (
        <Marker
          key={s.id}
          coordinate={{ latitude: s.lat, longitude: s.lng }}
          title={s.name}
          description={`${s.stalls} stalls - ${matchLabel(s.targetMatch)}`}
          pinColor={matchColor(s.targetMatch)}
          onPress={() => onSelect(s)}
        />
      ))}
    </MapView>
  );
}

const styles = StyleSheet.create({
  targetDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "#FFFFFF",
    borderWidth: 3,
    borderColor: "#CC0000",
  },
});
