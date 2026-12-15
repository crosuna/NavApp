// Native map (iOS: Apple Maps, Android: Google Maps) via react-native-maps.
// The web build uses SiteMap.web.tsx instead.
import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import MapView, { Marker, Polyline } from "react-native-maps";
import { data, matchColor, matchLabel, Site } from "../data";
import { LatLng } from "../route";

type Props = {
  sites: Site[];
  selectedId: string | null;
  onSelect: (site: Site) => void;
  routeLine?: LatLng[] | null;
};

export default function SiteMap({ sites, selectedId, onSelect, routeLine }: Props) {
  const mapRef = useRef<MapView>(null);
  const { center } = data.region;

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

  return (
    <MapView
      ref={mapRef}
      style={StyleSheet.absoluteFill}
      initialRegion={{
        latitude: center.lat,
        longitude: center.lng,
        latitudeDelta: 0.9,
        longitudeDelta: 0.9,
      }}
      showsUserLocation={false}
    >
      {routeLine?.length ? (
        <Polyline
          coordinates={routeLine.map((p) => ({ latitude: p.lat, longitude: p.lng }))}
          strokeColor="#1A73E8"
          strokeWidth={5}
        />
      ) : null}
      {data.targets.map((t) => (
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
      {sites.map((s) => (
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
