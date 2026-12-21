import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { COLORS, Charger } from "../data";
import { parseRange, rangeCheck, RangeCheck } from "../range";
import { formatDuration, formatMiles, MY_LOCATION, RouteResult } from "../route";

const RANGE_TEXT: Record<RangeCheck, string> = {
  ok: "within your range",
  tight: "close to your range",
  over: "longer than your range",
};
const rangeColor = (c: RangeCheck | null) =>
  c === "over" ? COLORS.danger : c === "tight" ? COLORS.near : undefined;

export const CORRIDOR_OPTIONS = [1, 2, 5] as const;
export type CorridorMiles = (typeof CORRIDOR_OPTIONS)[number];

export type PlannedStop = { charger: Charger; alongM: number; nextToPlace: boolean };
export type TripPlan = { ok: boolean; stops: PlannedStop[]; stuckAtM?: number };

export type RouteOption = {
  distanceM: number;
  durationS: number;
  hitCount: number;
  matchCount: number;
  maxGapM: number;
};

type Props = {
  route: RouteResult | null;
  busy: boolean;
  error: string | null;
  corridorMi: CorridorMiles;
  onCorridorChange: (mi: CorridorMiles) => void;
  rangeMi: number | null;
  onRangeChange: (mi: number | null) => void;
  hitCount: number;
  matchCount: number;
  placeLabel: string | null;
  options: RouteOption[];
  activeIndex: number;
  onSelectRoute: (index: number) => void;
  onPlan: (from: string, to: string) => void;
  onClear: () => void;
  tripPlan?: TripPlan | null; // suggested charging stops, when a range is set
  onOpenTrip?: () => void;
  onSelectCharger?: (c: Charger) => void;
};

export default function RoutePanel({
  route,
  busy,
  error,
  corridorMi,
  onCorridorChange,
  rangeMi,
  onRangeChange,
  hitCount,
  matchCount,
  placeLabel,
  options,
  activeIndex,
  onSelectRoute,
  onPlan,
  onClear,
  tripPlan,
  onOpenTrip,
  onSelectCharger,
}: Props) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const canGo = from.trim() && to.trim() && !busy;
  // Show the saved range, and follow it when it changes from outside (settings loading).
  const [rangeText, setRangeText] = useState(rangeMi ? String(rangeMi) : "");
  const [shownRange, setShownRange] = useState(rangeMi);
  if (shownRange !== rangeMi) {
    setShownRange(rangeMi);
    setRangeText(rangeMi ? String(rangeMi) : "");
  }
  const commitRange = () => {
    const mi = parseRange(rangeText);
    onRangeChange(mi);
    setRangeText(mi ? String(mi) : "");
  };
  const activeCheck = options[activeIndex] ? rangeCheck(options[activeIndex].maxGapM, rangeMi) : null;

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
              {placeLabel ? `, ${matchCount} next to ${placeLabel}` : ""}.
            </Text>
            {options[activeIndex] ? (
              <Text style={[styles.summaryText, activeCheck && activeCheck !== "ok" ? { color: rangeColor(activeCheck), fontWeight: "700" } : null]}>
                Longest stretch without one{placeLabel ? ` next to ${placeLabel}` : ""}:{" "}
                {formatMiles(options[activeIndex].maxGapM)}
                {activeCheck ? ` (${RANGE_TEXT[activeCheck]} of ${rangeMi} mi)` : ""}
              </Text>
            ) : null}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Clear route" onPress={onClear} hitSlop={8}>
            <Text style={styles.link}>Clear</Text>
          </Pressable>
        </View>
      ) : null}
      {route && options.length > 1 ? (
        <View style={styles.options}>
          {options.map((o, i) => {
            const on = i === activeIndex;
            const fastest = Math.min(...options.map((x) => x.durationS));
            const extra = Math.round((o.durationS - fastest) / 60);
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  `Route ${"ABC"[i]}${extra > 0 ? `, ${extra} minutes longer` : ", fastest"}. ` +
                  `${placeLabel ? `${o.matchCount} chargers next to ${placeLabel}` : `${o.hitCount} chargers`}. ` +
                  `Longest gap ${formatMiles(o.maxGapM)}` +
                  (rangeCheck(o.maxGapM, rangeMi) ? `, ${RANGE_TEXT[rangeCheck(o.maxGapM, rangeMi)!]}.` : ".")
                }
                accessibilityState={{ selected: on }}
                key={i}
                onPress={() => onSelectRoute(i)}
                style={[styles.option, on && styles.optionActive]}
              >
                <Text style={[styles.optionTitle, on && styles.optionTextActive]}>
                  Route {"ABC"[i]}
                  {extra > 0 ? ` +${extra} min` : ""}
                </Text>
                <Text style={[styles.optionText, on && styles.optionTextActive]} numberOfLines={1}>
                  {placeLabel ? `${o.matchCount} next to ${placeLabel}` : `${o.hitCount} chargers`}
                </Text>
                <Text
                  style={[
                    styles.optionText,
                    on && styles.optionTextActive,
                    rangeColor(rangeCheck(o.maxGapM, rangeMi)) ? { color: rangeColor(rangeCheck(o.maxGapM, rangeMi)), fontWeight: "700" } : null,
                  ]}
                  numberOfLines={1}
                >
                  Longest gap {formatMiles(o.maxGapM)}
                  {rangeCheck(o.maxGapM, rangeMi) === "over" ? " - too far" : ""}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {route && tripPlan && rangeMi ? (
        <View style={styles.plan} accessibilityLiveRegion="polite">
          {tripPlan.ok && tripPlan.stops.length === 0 ? (
            <Text style={styles.summaryText}>No charging stop needed with a {rangeMi} mi range.</Text>
          ) : (
            <>
              <Text style={[styles.planTitle, !tripPlan.ok && { color: COLORS.danger }]}>
                {tripPlan.ok
                  ? `Suggested stops (${tripPlan.stops.length})`
                  : `No charger in reach after mile ${Math.round((tripPlan.stuckAtM ?? 0) / 1609.344)}. Try a wider "Within" or another route.`}
              </Text>
              {tripPlan.stops.map((s, i) => (
                <Pressable
                  key={s.charger.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Stop ${i + 1}: ${s.charger.name}, mile ${Math.round(s.alongM / 1609.344)}${s.nextToPlace && placeLabel ? `, next to ${placeLabel}` : ""}. Opens details.`}
                  onPress={() => onSelectCharger?.(s.charger)}
                  hitSlop={4}
                >
                  <Text style={styles.planStop} numberOfLines={1}>
                    {i + 1}. Mile {Math.round(s.alongM / 1609.344)}: {s.charger.name}
                    {s.nextToPlace && placeLabel ? ` (next to ${placeLabel})` : ""}
                  </Text>
                </Pressable>
              ))}
              {tripPlan.ok ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Directions to ${route.to.label} with these ${tripPlan.stops.length} stops`}
                  accessibilityHint="Opens Google Maps"
                  onPress={onOpenTrip}
                  style={styles.planBtn}
                >
                  <Text style={styles.planBtnText}>Directions with these stops</Text>
                </Pressable>
              ) : null}
            </>
          )}
        </View>
      ) : null}
      {route ? null : (
        <>
          <View style={styles.fromRow}>
            <TextInput
              value={from}
              onChangeText={setFrom}
              placeholder="From (e.g. Oceanside)"
              accessibilityLabel="Route start"
              placeholderTextColor={COLORS.muted}
              style={[styles.input, { flex: 1 }, from === MY_LOCATION && styles.inputMine]}
              autoCorrect={false}
            />
            <Pressable accessibilityRole="button" accessibilityLabel="Start from my location" onPress={() => setFrom(MY_LOCATION)} hitSlop={6} style={styles.mine}>
              <Text style={styles.mineText}>My location</Text>
            </Pressable>
          </View>
          <TextInput
            value={to}
            onChangeText={setTo}
            onSubmitEditing={() => canGo && onPlan(from, to)}
            placeholder="To (e.g. Chula Vista)"
            accessibilityLabel="Route destination"
            placeholderTextColor={COLORS.muted}
            style={styles.input}
            autoCorrect={false}
            returnKeyType="go"
          />
        </>
      )}

      <View style={styles.bottomRow}>
        <Text style={styles.label}>Car range</Text>
        <TextInput
          value={rangeText}
          onChangeText={setRangeText}
          onEndEditing={commitRange}
          onSubmitEditing={commitRange}
          onBlur={commitRange}
          placeholder="miles"
          placeholderTextColor={COLORS.muted}
          keyboardType="number-pad"
          returnKeyType="done"
          maxLength={3}
          accessibilityLabel="Car range in miles, to flag long stretches without a charger"
          style={[styles.input, styles.rangeInput]}
        />
        <Text style={styles.label}>mi</Text>
      </View>

      <View style={styles.bottomRow}>
        <Text style={styles.label}>Within</Text>
        <View style={styles.segmented}>
          {CORRIDOR_OPTIONS.map((mi) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Chargers within ${mi} ${mi === 1 ? "mile" : "miles"} of the route`}
              accessibilityState={{ selected: corridorMi === mi }}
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
            accessibilityRole="button"
            accessibilityState={{ disabled: !canGo, busy }}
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

      {error ? (
        <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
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
  fromRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  inputMine: { color: COLORS.route, fontWeight: "600" },
  mine: {
    borderWidth: 1,
    borderColor: COLORS.route,
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 10,
  },
  mineText: { color: COLORS.route, fontSize: 13, fontWeight: "600" },
  bottomRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  label: { fontSize: 13, color: COLORS.muted },
  rangeInput: { width: 72, paddingVertical: 5, textAlign: "center" },
  segmented: { flexDirection: "row", backgroundColor: COLORS.bg, borderRadius: 8, padding: 2 },
  segment: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: 6 },
  segmentActive: { backgroundColor: COLORS.text },
  segmentText: { fontSize: 13, fontWeight: "600", color: COLORS.muted },
  segmentTextActive: { color: COLORS.onText },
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
  options: { flexDirection: "row", gap: 8 },
  plan: { gap: 4, backgroundColor: COLORS.bg, borderRadius: 8, padding: 10 },
  planTitle: { fontSize: 13, fontWeight: "700", color: COLORS.text },
  planStop: { fontSize: 13, color: COLORS.place, fontWeight: "600" },
  planBtn: { alignSelf: "flex-start", marginTop: 4, backgroundColor: COLORS.text, borderRadius: 8, paddingVertical: 7, paddingHorizontal: 12 },
  planBtnText: { color: COLORS.onText, fontSize: 13, fontWeight: "700" },
  option: {
    flex: 1,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  optionActive: { borderColor: COLORS.route, backgroundColor: COLORS.routeTint },
  optionTitle: { fontSize: 13, fontWeight: "700", color: COLORS.text },
  optionText: { fontSize: 12, color: COLORS.muted, marginTop: 1 },
  optionTextActive: { color: COLORS.route },
  link: { fontSize: 14, fontWeight: "600", color: COLORS.muted },
  error: { fontSize: 13, color: COLORS.at },
});
