import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { COLORS, facilityLabel, formatDistance, matchColor, matchLabel, Site } from "../data";
import { useNotes } from "../notes";
import { CorridorHit, formatMiles } from "../route";

type Props = {
  sites: Site[];
  selectedId: string | null;
  onSelect: (site: Site) => void;
  routeHits?: Map<string, CorridorHit> | null;
};

export default function SiteList({ sites, selectedId, onSelect, routeHits }: Props) {
  const { notes } = useNotes();
  const withCode = new Set(notes.filter((n) => n.kind === "code").map((n) => n.siteId));

  return (
    <FlatList
      data={sites}
      keyExtractor={(s) => s.id}
      contentContainerStyle={styles.content}
      ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
      renderItem={({ item: s }) => {
        const hit = routeHits?.get(s.id);
        return (
          <Pressable
            onPress={() => onSelect(s)}
            style={[styles.row, s.id === selectedId && styles.rowSelected]}
          >
            <View style={[styles.bar, { backgroundColor: matchColor(s.targetMatch) }]} />
            <View style={styles.body}>
              {hit ? (
                <Text style={styles.route}>
                  Mile {(hit.alongM / 1609.344).toFixed(1)} - {formatMiles(hit.offRouteM)} off route
                </Text>
              ) : null}
              <View style={styles.titleRow}>
                <Text style={styles.name} numberOfLines={1}>
                  {s.name}
                </Text>
                <Text style={styles.stalls}>{s.stalls} stalls</Text>
              </View>
              <Text style={styles.sub} numberOfLines={1}>
                {s.city} - {facilityLabel(s.facilityType)}
              </Text>
              <Text style={[styles.match, { color: matchColor(s.targetMatch) }]}>
                {matchLabel(s.targetMatch)}
                {s.targetMatch !== "none" && s.nearestTarget
                  ? ` (${formatDistance(s.nearestTarget.distanceM ?? 0)})`
                  : ""}
                {withCode.has(s.id) ? <Text style={styles.code}>{"  -  Code saved"}</Text> : null}
              </Text>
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
  route: { fontSize: 12, fontWeight: "700", color: "#1A73E8" },
  titleRow: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  name: { flex: 1, fontSize: 16, fontWeight: "600", color: COLORS.text },
  stalls: { fontSize: 14, fontWeight: "600", color: COLORS.text },
  sub: { fontSize: 13, color: COLORS.muted },
  match: { fontSize: 13, fontWeight: "600" },
  code: { color: COLORS.text, fontWeight: "600" },
});
