import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { COLORS } from "../data";
import { formatDuration, formatMiles, RouteResult } from "../route";

export const CORRIDOR_OPTIONS = [1, 2, 5] as const;
export type CorridorMiles = (typeof CORRIDOR_OPTIONS)[number];

type Props = {
  route: RouteResult | null;
  busy: boolean;
  error: string | null;
  corridorMi: CorridorMiles;
  onCorridorChange: (mi: CorridorMiles) => void;
  hitCount: number;
  targetHitCount: number;
  onPlan: (from: string, to: string) => void;
  onClear: () => void;
};

export default function RoutePanel({
  route,
  busy,
  error,
  corridorMi,
  onCorridorChange,
  hitCount,
  targetHitCount,
  onPlan,
  onClear,
}: Props) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const canGo = from.trim() && to.trim() && !busy;

  return (
    <View style={styles.panel}>
      {route ? (
        <View style={styles.summary}>
          <View style={{ flex: 1 }}>
            <Text style={styles.summaryTitle} numberOfLines={1}>
              {route.from.label} to {route.to.label}
            </Text>
            <Text style={styles.summaryText}>
              {formatMiles(route.distanceM)}, {formatDuration(route.durationS)}. {hitCount}{" "}
              {hitCount === 1 ? "charger" : "chargers"} within {corridorMi} mi
              {targetHitCount ? `, ${targetHitCount} by a Target` : ""}.
            </Text>
          </View>
          <Pressable onPress={onClear} hitSlop={8}>
            <Text style={styles.link}>Clear</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <TextInput
            value={from}
            onChangeText={setFrom}
            placeholder="From (e.g. Oceanside)"
            placeholderTextColor={COLORS.muted}
            style={styles.input}
            autoCorrect={false}
          />
          <TextInput
            value={to}
            onChangeText={setTo}
            onSubmitEditing={() => canGo && onPlan(from, to)}
            placeholder="To (e.g. Chula Vista)"
            placeholderTextColor={COLORS.muted}
            style={styles.input}
            autoCorrect={false}
            returnKeyType="go"
          />
        </>
      )}

      <View style={styles.bottomRow}>
        <Text style={styles.label}>Within</Text>
        <View style={styles.segmented}>
          {CORRIDOR_OPTIONS.map((mi) => (
            <Pressable
              key={mi}
              onPress={() => onCorridorChange(mi)}
              style={[styles.segment, corridorMi === mi && styles.segmentActive]}
            >
              <Text style={[styles.segmentText, corridorMi === mi && styles.segmentTextActive]}>
                {mi} mi
              </Text>
            </Pressable>
          ))}
        </View>
        <View style={{ flex: 1 }} />
        {route ? null : (
          <Pressable
            onPress={() => onPlan(from, to)}
            disabled={!canGo}
            style={[styles.go, !canGo && { opacity: 0.4 }]}
          >
            {busy ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.goText}>Find chargers</Text>
            )}
          </Pressable>
        )}
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 8, marginTop: 10 },
  input: {
    backgroundColor: COLORS.bg,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 15,
    color: COLORS.text,
  },
  bottomRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  label: { fontSize: 13, color: COLORS.muted },
  segmented: { flexDirection: "row", backgroundColor: COLORS.bg, borderRadius: 8, padding: 2 },
  segment: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: 6 },
  segmentActive: { backgroundColor: COLORS.text },
  segmentText: { fontSize: 13, fontWeight: "600", color: COLORS.muted },
  segmentTextActive: { color: "#FFFFFF" },
  go: {
    backgroundColor: COLORS.text,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 14,
    minWidth: 120,
    alignItems: "center",
  },
  goText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  summary: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  summaryTitle: { fontSize: 15, fontWeight: "700", color: COLORS.text },
  summaryText: { fontSize: 13, color: COLORS.muted, marginTop: 2 },
  link: { fontSize: 14, fontWeight: "600", color: COLORS.muted },
  error: { fontSize: 13, color: COLORS.at },
});
