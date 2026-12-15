import { StatusBar } from "expo-status-bar";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import SiteDetail from "./src/components/SiteDetail";
import SiteList from "./src/components/SiteList";
import SiteMap from "./src/components/SiteMap";
import { COLORS, data, Filter, filterSites, searchSites, Site, sortSites } from "./src/data";
import { NotesProvider } from "./src/notes";
import RoutePanel, { CorridorMiles } from "./src/components/RoutePanel";
import { corridor, getRoute, resolvePlace, RouteResult } from "./src/route";

type Screen = "map" | "list";

function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={styles.segmented}>
      {options.map((o) => (
        <Pressable
          key={o.value}
          onPress={() => onChange(o.value)}
          style={[styles.segment, value === o.value && styles.segmentActive]}
        >
          <Text style={[styles.segmentText, value === o.value && styles.segmentTextActive]}>
            {o.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

function AppBody() {
  const [screen, setScreen] = useState<Screen>("map");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [routeOpen, setRouteOpen] = useState(false);
  const [route, setRoute] = useState<RouteResult | null>(null);
  const [routeBusy, setRouteBusy] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [corridorMi, setCorridorMi] = useState<CorridorMiles>(2);

  const base = useMemo(() => searchSites(filterSites(data.sites, filter), query), [filter, query]);
  const hits = useMemo(
    () => (route ? corridor(base, route.line, corridorMi * 1609.344) : null),
    [base, route, corridorMi]
  );
  const sites = useMemo(() => (hits ? hits.map((h) => h.site) : sortSites(base)), [base, hits]);
  const hitMap = useMemo(() => (hits ? new Map(hits.map((h) => [h.site.id, h])) : null), [hits]);

  const selected = sites.find((s) => s.id === selectedId) ?? null;
  const targetCount = data.sites.filter((s) => s.targetMatch !== "none").length;

  const select = (s: Site) => setSelectedId(s.id);

  const planRoute = async (from: string, to: string) => {
    setRouteBusy(true);
    setRouteError(null);
    try {
      const a = await resolvePlace(from);
      const b = await resolvePlace(to);
      setRoute(await getRoute(a, b));
      setSelectedId(null);
    } catch (e) {
      setRouteError(e instanceof Error ? e.message : "Could not plan the route");
    } finally {
      setRouteBusy(false);
    }
  };

  const closeRoute = () => {
    setRoute(null);
    setRouteError(null);
    setRouteOpen(false);
    setSelectedId(null);
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Text style={styles.title}>Superchargers - {data.region.name}</Text>
        <Text style={styles.subtitle}>
          {data.sites.length} sites, {targetCount} at or near a Target
        </Text>
        <View style={styles.controls}>
          <Segmented
            options={[
              { value: "all", label: "All" },
              { value: "target", label: "Target" },
            ]}
            value={filter}
            onChange={(f) => {
              setFilter(f);
              setSelectedId(null);
            }}
          />
          <Segmented
            options={[
              { value: "map", label: "Map" },
              { value: "list", label: "List" },
            ]}
            value={screen}
            onChange={setScreen}
          />
        </View>
        <View style={styles.searchRow}>
          <TextInput
            value={query}
            onChangeText={(q) => {
              setQuery(q);
              setSelectedId(null);
            }}
            placeholder="Search name, city, street or zip"
            placeholderTextColor={COLORS.muted}
            style={styles.search}
            autoCorrect={false}
            clearButtonMode="while-editing"
          />
          {query ? (
            <Pressable onPress={() => setQuery("")} hitSlop={8}>
              <Text style={styles.clear}>Clear</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => (routeOpen ? closeRoute() : setRouteOpen(true))}
            style={[styles.routeBtn, routeOpen && styles.routeBtnActive]}
          >
            <Text style={[styles.routeBtnText, routeOpen && styles.routeBtnTextActive]}>
              Route
            </Text>
          </Pressable>
        </View>
        {routeOpen ? (
          <RoutePanel
            route={route}
            busy={routeBusy}
            error={routeError}
            corridorMi={corridorMi}
            onCorridorChange={setCorridorMi}
            hitCount={hits?.length ?? 0}
            targetHitCount={hits?.filter((h) => h.site.targetMatch !== "none").length ?? 0}
            onPlan={planRoute}
            onClear={() => {
              setRoute(null);
              setSelectedId(null);
            }}
          />
        ) : null}
      </View>

      <View style={styles.main}>
        {screen === "map" ? (
          <SiteMap
            sites={sites}
            selectedId={selectedId}
            onSelect={select}
            routeLine={route?.line ?? null}
          />
        ) : (
          <SiteList
            sites={sites}
            routeHits={hitMap}
            selectedId={selectedId}
            onSelect={(s) => {
              select(s);
              setScreen("map");
            }}
          />
        )}

        {sites.length === 0 ? (
          <View style={styles.emptyBox} pointerEvents="none">
            <Text style={styles.emptyText}>
              {route
                ? `No chargers within ${corridorMi} mi of this route${query ? ` matching "${query}"` : ""}.`
                : `No sites match "${query}".`}
            </Text>
          </View>
        ) : null}

        {screen === "map" && !selected ? (
          <View style={styles.legend} pointerEvents="none">
            <View style={styles.legendRow}>
              <LegendDot color={COLORS.at} label="At Target" />
              <LegendDot color={COLORS.near} label="Near" />
              <LegendDot color={COLORS.none} label="Other" />
            </View>
            <Text style={styles.attribution}>Sites: NREL/NLR. Targets: OSM contributors.</Text>
          </View>
        ) : null}

        {screen === "map" && selected ? (
          <SiteDetail site={selected} onClose={() => setSelectedId(null)} />
        ) : null}
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <NotesProvider>
        <AppBody />
      </NotesProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.card },
  header: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
    gap: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  title: { fontSize: 20, fontWeight: "700", color: COLORS.text },
  subtitle: { fontSize: 13, color: COLORS.muted },
  controls: { flexDirection: "row", justifyContent: "space-between", marginTop: 10, gap: 12 },
  segmented: {
    flexDirection: "row",
    backgroundColor: COLORS.bg,
    borderRadius: 8,
    padding: 2,
  },
  segment: { paddingVertical: 6, paddingHorizontal: 14, borderRadius: 6 },
  segmentActive: { backgroundColor: COLORS.text },
  segmentText: { fontSize: 14, fontWeight: "600", color: COLORS.muted },
  segmentTextActive: { color: "#FFFFFF" },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 10 },
  search: {
    flex: 1,
    backgroundColor: COLORS.bg,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 15,
    color: COLORS.text,
  },
  clear: { fontSize: 14, fontWeight: "600", color: COLORS.muted },
  routeBtn: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  routeBtnActive: { backgroundColor: "#1A73E8", borderColor: "#1A73E8" },
  routeBtnText: { fontSize: 14, fontWeight: "600", color: COLORS.text },
  routeBtnTextActive: { color: "#FFFFFF" },
  main: { flex: 1, backgroundColor: COLORS.bg },
  emptyBox: {
    position: "absolute",
    top: 16,
    left: 16,
    right: 16,
    backgroundColor: COLORS.card,
    borderRadius: 10,
    padding: 12,
    zIndex: 1000,
  },
  emptyText: { fontSize: 14, color: COLORS.muted, textAlign: "center" },
  legend: {
    position: "absolute",
    top: 10,
    right: 10,
    backgroundColor: "rgba(255,255,255,0.95)",
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    gap: 2,
    zIndex: 1000,
  },
  legendRow: { flexDirection: "row", gap: 10 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  legendDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: "#FFFFFF" },
  legendText: { fontSize: 12, color: COLORS.text },
  attribution: { fontSize: 9, color: COLORS.muted },
});
