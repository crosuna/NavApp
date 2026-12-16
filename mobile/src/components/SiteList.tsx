import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { Charger, cityLabel, COLORS, facilityLabel, formatDistance, stallsLabel } from "../data";
import { siteSummary } from "../a11y";
import { useFavorites } from "../favorites";
import { useNotes } from "../notes";
import { ChargerMatch } from "../poi";
import { CorridorHit, formatMiles } from "../route";
import { markerColor } from "./mapTypes";

type Props = {
  chargers: Charger[];
  matches: Map<string, ChargerMatch>;
  selectedId: string | null;
  onSelect: (c: Charger) => void;
  routeHits?: Map<string, CorridorHit> | null;
};

export default function SiteList({ chargers, matches, selectedId, onSelect, routeHits }: Props) {
  const { notes } = useNotes();
  const { saved } = useFavorites();
  const withCode = new Set(notes.filter((n) => n.kind === "code").map((n) => n.siteId));

  return (
    <FlatList
      data={chargers}
      keyExtractor={(c) => c.id}
      contentContainerStyle={styles.content}
      initialNumToRender={20}
      ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
      renderItem={({ item: c }) => {
        const hit = routeHits?.get(c.id);
        const m = matches.get(c.id);
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={(saved.has(c.id) ? "Saved. " : "") + siteSummary(c, m, hit, withCode.has(c.id))}
            accessibilityHint="Opens details"
            accessibilityState={{ selected: c.id === selectedId }}
            onPress={() => onSelect(c)}
            style={[styles.row, c.id === selectedId && styles.rowSelected]}
          >
            <View style={[styles.bar, { backgroundColor: markerColor(m) }]} />
            <View style={styles.body}>
              {hit ? (
                <Text style={styles.route}>
                  Mile {(hit.alongM / 1609.344).toFixed(1)} - {formatMiles(hit.offRouteM)} off route
                </Text>
              ) : null}
              <View style={styles.titleRow}>
                <Text style={styles.name} numberOfLines={1}>
                  {c.name}
                </Text>
                {saved.has(c.id) ? <Text style={styles.saved}>Saved</Text> : null}
                <Text style={styles.stalls}>{stallsLabel(c.stalls)}</Text>
              </View>
              <Text style={styles.sub} numberOfLines={1}>
                {c.network} - {cityLabel(c)}
                {c.facilityType ? ` - ${facilityLabel(c.facilityType)}` : ""}
              </Text>
              {m || withCode.has(c.id) ? (
                <Text style={[styles.match, { color: markerColor(m) }]} numberOfLines={1}>
                  {m
                    ? `${m.match === "at" ? "At" : "Near"} ${m.poi.name} (${formatDistance(m.distanceM)})`
                    : ""}
                  {withCode.has(c.id) ? (
                    <Text style={styles.code}>{m ? "  -  Code saved" : "Code saved"}</Text>
                  ) : null}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: 12, paddingBottom: 220 },
  row: {
    flexDirection: "row",
    backgroundColor: COLORS.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: "hidden",
  },
  rowSelected: { borderColor: COLORS.text, borderWidth: 2 },
  bar: { width: 5 },
  body: { flex: 1, padding: 12, gap: 2 },
  route: { fontSize: 12, fontWeight: "700", color: COLORS.route },
  titleRow: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  name: { flex: 1, fontSize: 16, fontWeight: "600", color: COLORS.text },
  stalls: { fontSize: 14, fontWeight: "600", color: COLORS.text },
  saved: { fontSize: 12, fontWeight: "700", color: COLORS.place, alignSelf: "center" },
  sub: { fontSize: 13, color: COLORS.muted },
  match: { fontSize: 13, fontWeight: "600" },
  code: { color: COLORS.text, fontWeight: "600" },
});
