import { Pressable, StyleSheet, Text, View } from "react-native";
import { COLORS } from "../data";
import { Filters, isFiltering, MIN_STALLS, MinStalls, NO_FILTERS, Plug, PLUGS } from "../filters";

type Props = {
  filters: Filters;
  onChange: (f: Filters) => void;
  savedCount: number;
};

export default function FilterPanel({ filters, onChange, savedCount }: Props) {
  const togglePlug = (id: Plug) =>
    onChange({
      ...filters,
      plugs: filters.plugs.includes(id) ? filters.plugs.filter((p) => p !== id) : [...filters.plugs, id],
    });

  return (
    <View style={styles.panel}>
      <View style={styles.row}>
        <Text style={styles.label}>Plug</Text>
        <View style={styles.chips}>
          {PLUGS.map((p) => {
            const on = filters.plugs.includes(p.id);
            return (
              <Pressable
                key={p.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${p.label} plug`}
                onPress={() => togglePlug(p.id)}
                style={[styles.chip, on && styles.chipOn]}
              >
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{p.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.row}>
        <Text style={styles.label}>Stalls</Text>
        <View style={styles.segmented}>
          {MIN_STALLS.map((n) => {
            const on = filters.minStalls === n;
            return (
              <Pressable
                key={n}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={n === 1 ? "Any number of fast stalls" : `At least ${n} fast stalls`}
                onPress={() => onChange({ ...filters, minStalls: n as MinStalls })}
                style={[styles.segment, on && styles.segmentOn]}
              >
                <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{n === 1 ? "Any" : `${n}+`}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.row}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: filters.savedOnly }}
          accessibilityLabel={`Saved sites only, ${savedCount} saved`}
          onPress={() => onChange({ ...filters, savedOnly: !filters.savedOnly })}
          style={[styles.chip, filters.savedOnly && styles.chipOn]}
        >
          <Text style={[styles.chipText, filters.savedOnly && styles.chipTextOn]}>
            Saved only ({savedCount})
          </Text>
        </Pressable>
        <View style={{ flex: 1 }} />
        {isFiltering(filters) ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Clear all filters" onPress={() => onChange(NO_FILTERS)} hitSlop={8}>
            <Text style={styles.clear}>Clear filters</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 8, marginTop: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  label: { width: 44, fontSize: 13, fontWeight: "600", color: COLORS.muted },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, flex: 1 },
  chip: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  chipOn: { backgroundColor: COLORS.text, borderColor: COLORS.text },
  chipText: { fontSize: 13, fontWeight: "600", color: COLORS.text },
  chipTextOn: { color: COLORS.onText },
  segmented: { flexDirection: "row", backgroundColor: COLORS.bg, borderRadius: 8, padding: 2 },
  segment: { paddingVertical: 5, paddingHorizontal: 12, borderRadius: 6 },
  segmentOn: { backgroundColor: COLORS.text },
  segmentText: { fontSize: 13, fontWeight: "600", color: COLORS.muted },
  segmentTextOn: { color: COLORS.onText },
  clear: { fontSize: 13, fontWeight: "700", color: COLORS.place },
});
