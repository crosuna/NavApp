import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  AppState,
  BackHandler,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import CrashScreen from "./src/components/CrashScreen";
import FilterPanel from "./src/components/FilterPanel";
import { installErrorLogging } from "./src/errorLog";
import PlacePicker from "./src/components/PlacePicker";
import RoutePanel, { CorridorMiles } from "./src/components/RoutePanel";
import SiteDetail from "./src/components/SiteDetail";
import SiteList from "./src/components/SiteList";
import SiteMap from "./src/components/SiteMap";
import {
  Bbox,
  Charger,
  COLORS,
  DARK_MODE,
  data,
  openTrip,
  filterNetwork,
  NetworkFilter,
  searchChargers,
} from "./src/data";
import { FavoritesProvider, useFavorites } from "./src/favorites";
import { applyFilters, Filters, filtersSummary, isFiltering, NO_FILTERS } from "./src/filters";
import { NotesProvider } from "./src/notes";
import { planStops } from "./src/range";
import { isOffline, OFFLINE_RETRY_MS } from "./src/offline";
import { addRecent, loadPrefs, savePrefs } from "./src/prefs";
import { canSearchLive, LastSearch, onViewChange, showSearchHere } from "./src/searchArea";
import {
  cancelPlaceLookup,
  choiceIsLive,
  choiceLabel,
  getPois,
  matchChargers,
  Poi,
  PoiChoice,
  SearchArea,
  THRESHOLDS,
} from "./src/poi";
import {
  corridor,
  currentPlace,
  getRoutes,
  LatLng,
  longestGap,
  resolvePlace,
  RouteResult,
} from "./src/route";

type Screen = "map" | "list";

type PlaceState =
  | { status: "idle" }
  | { status: "zoom" }
  | { status: "loading" }
  | { status: "error"; error: string; offline: boolean; willRetry: boolean }
  | { status: "done"; pois: Poi[]; searched: Bbox | null; partial: boolean };

function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string; a11y?: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={styles.segmented}>
      {options.map((o) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={o.a11y}
          accessibilityState={{ selected: value === o.value }}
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

function LegendDot({ color, label, square }: { color: string; label: string; square?: boolean }) {
  return (
    <View style={styles.legendItem}>
      <View
        style={[
          styles.legendDot,
          square
            ? { backgroundColor: COLORS.card, borderColor: color, borderRadius: 3, borderWidth: 3 }
            : { backgroundColor: color },
        ]}
      />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

function distanceSq(c: { lat: number; lng: number }, b: Bbox): number {
  const lat = (b.south + b.north) / 2;
  const lng = (b.west + b.east) / 2;
  const k = Math.cos((lat * Math.PI) / 180);
  return (c.lat - lat) ** 2 + ((c.lng - lng) * k) ** 2;
}

function AppBody() {
  const [screen, setScreen] = useState<Screen>("map");
  const [network, setNetwork] = useState<NetworkFilter>("tesla");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [bounds, setBounds] = useState<Bbox | null>(null);
  const insets = useSafeAreaInsets();

  // Android back button: close the detail card instead of leaving the app.
  useEffect(() => {
    if (!selectedId) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setSelectedId(null);
      return true;
    });
    return () => sub.remove();
  }, [selectedId]);

  const [choice, setChoice] = useState<PoiChoice | null>(null);
  const [onlyMatched, setOnlyMatched] = useState(true);
  const [place, setPlace] = useState<PlaceState>({ status: "idle" });
  const lookupId = useRef(0);

  const [routeOpen, setRouteOpen] = useState(false);
  // Up to three routes from OSRM; the active one drives the list and map highlight.
  const [routes, setRoutes] = useState<RouteResult[]>([]);
  const [routeIdx, setRouteIdx] = useState(0);
  const route = routes[routeIdx] ?? null;
  const [routeBusy, setRouteBusy] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [corridorMi, setCorridorMi] = useState<CorridorMiles>(2);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [rangeMi, setRangeMi] = useState<number | null>(null);
  const { saved } = useFavorites();
  // On a phone the full header can take half the screen; collapsed, it is one summary line.
  const [collapsed, setCollapsed] = useState(false);

  // ---------- My location ----------

  const [me, setMe] = useState<LatLng | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lng: number; n: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  // After "Near me", a live place search re-runs once the map has moved there.
  const searchAfterMove = useRef(false);
  const [settleTick, setSettleTick] = useState(0);

  const locateMe = async () => {
    setLocating(true);
    setLocateError(null);
    try {
      const p = await currentPlace();
      setMe({ lat: p.lat, lng: p.lng });
      setFocus({ lat: p.lat, lng: p.lng, n: Date.now() });
      setSelectedId(null);
      searchAfterMove.current = true;
      // The map animation takes under a second; check again once it is surely over.
      setTimeout(() => setSettleTick((n) => n + 1), 1500);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not get your location";
      setLocateError(msg);
      if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(msg);
      setTimeout(() => setLocateError(null), 5000);
    } finally {
      setLocating(false);
    }
  };

  // ---------- Saved settings ----------

  const [recent, setRecent] = useState<string[]>([]);
  const [prefsLoaded, setPrefsLoaded] = useState(false);

  useEffect(() => {
    loadPrefs().then((p) => {
      if (p.network) setNetwork(p.network);
      if (p.corridorMi) setCorridorMi(p.corridorMi);
      if (p.recent) setRecent(p.recent);
      if (p.choice !== undefined) setChoice(p.choice);
      if (p.filters) setFilters(p.filters);
      if (p.rangeMi) setRangeMi(p.rangeMi);
      setPrefsLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (prefsLoaded) savePrefs({ network, choice, corridorMi, recent, filters, rangeMi });
  }, [prefsLoaded, network, choice, corridorMi, recent, filters, rangeMi]);

  const placeLabel = choice ? choiceLabel(choice) : null;

  // ---------- Place lookup ----------

  // Automatic retries so far while offline (see OFFLINE_RETRY_MS).
  const offlineTries = useRef(0);

  const runLookup = async (c: PoiChoice, area: SearchArea, searched: Bbox | null) => {
    const id = ++lookupId.current;
    setPlace({ status: "loading" });
    try {
      const { pois, partial } = await getPois(c, area);
      if (id === lookupId.current) {
        offlineTries.current = 0;
        setPlace({ status: "done", pois, searched, partial });
      }
    } catch (e) {
      if (id === lookupId.current) {
        const offline = isOffline(e);
        if (!offline) offlineTries.current = 0;
        setPlace({
          status: "error",
          error: e instanceof Error ? e.message : "Place lookup failed",
          offline,
          willRetry: offline && offlineTries.current < OFFLINE_RETRY_MS.length,
        });
      }
    }
  };

  const lookupHere = (c: PoiChoice | null = choice) => {
    if (!c) return;
    if (route) {
      // Along the route: the corridor plus the "near" distance, so edge chargers still match.
      const radiusM = corridorMi * 1609.344 + THRESHOLDS.point.near;
      runLookup(c, { kind: "route", lines: routes.map((r) => r.line), radiusM }, null);
    } else if (!choiceIsLive(c)) {
      runLookup(c, { kind: "bbox", bbox: data.region.bbox }, data.region.bbox);
    } else if (canSearchLive(bounds)) {
      runLookup(c, { kind: "bbox", bbox: bounds }, bounds);
    } else {
      lookupId.current++;
      cancelPlaceLookup();
      setPlace({ status: "zoom" });
    }
  };

  // No connection: try again on a timer that backs off, when the app comes back to the
  // front, and (web) when the browser reports it is online again.
  const lookupLatest = useRef(lookupHere);
  useEffect(() => {
    lookupLatest.current = lookupHere;
  });
  useEffect(() => {
    if (place.status !== "error" || !place.offline) return;
    const retry = () => lookupLatest.current();
    const n = offlineTries.current;
    const timer =
      n < OFFLINE_RETRY_MS.length
        ? setTimeout(() => {
            offlineTries.current = n + 1;
            retry();
          }, OFFLINE_RETRY_MS[n])
        : null;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") retry();
    });
    const web = Platform.OS === "web" && typeof window !== "undefined";
    if (web) window.addEventListener("online", retry);
    return () => {
      if (timer) clearTimeout(timer);
      sub.remove();
      if (web) window.removeEventListener("online", retry);
    };
  }, [place]);

  // New place choice or new route: look up again. (Clearing the choice is handled where
  // it happens, in pickPlace.)
  useEffect(() => {
    // Starting a network lookup (which shows "loading" at once) is what this effect is for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (choice) lookupHere(choice);
  }, [choice, routes, corridorMi]);

  const pickPlace = (c: PoiChoice | null) => {
    if (!c) {
      lookupId.current++;
      cancelPlaceLookup();
      setPlace({ status: "idle" });
    }
    setChoice(c);
  };

  // A live search that was waiting for the user to zoom in runs once they have; so does
  // one after "Near me" moved the map, if the new view is outside the last search.
  // `settleTick` covers a "Near me" that did not move the map (already there): without it
  // the request would wait and fire on some later, unrelated pan.
  const liveChoice = !!choice && choiceIsLive(choice);
  const lastSearch: LastSearch =
    place.status === "done" ? { searched: place.searched, partial: place.partial } : null;

  useEffect(() => {
    const next = onViewChange({
      bounds,
      liveChoice,
      route: !!route,
      zoomWaiting: place.status === "zoom",
      afterMove: searchAfterMove.current,
      last: lastSearch,
    });
    if (next.clearAfterMove) searchAfterMove.current = false;
    if (next.lookup) lookupHere();
  }, [bounds, settleTick]);

  const pois = place.status === "done" ? place.pois : [];
  const canSearchHere = showSearchHere({ bounds, liveChoice, route: !!route, last: lastSearch });

  // ---------- Chargers shown ----------

  const base = useMemo(
    () => searchChargers(applyFilters(filterNetwork(data.chargers, network), filters, saved), query),
    [network, query, filters, saved]
  );
  const hitsAll = useMemo(
    () => routes.map((r) => corridor(base, r.line, corridorMi * 1609.344)),
    [base, routes, corridorMi]
  );
  const hits = routes.length ? (hitsAll[routeIdx] ?? null) : null;
  const inScope = useMemo(() => (hits ? hits.map((h) => h.charger) : base), [base, hits]);
  // Matched over every route's chargers, so each route option can show its own count.
  const matchPool = useMemo(() => {
    if (!routes.length) return base;
    const byId = new Map<string, Charger>();
    for (const list of hitsAll) for (const h of list) byId.set(h.charger.id, h.charger);
    return [...byId.values()];
  }, [base, routes, hitsAll]);
  const matches = useMemo(() => matchChargers(matchPool, pois), [matchPool, pois]);
  const routeOptions = useMemo(
    () =>
      routes.map((r, i) => ({
        distanceM: r.distanceM,
        durationS: r.durationS,
        hitCount: hitsAll[i]?.length ?? 0,
        matchCount: hitsAll[i]?.filter((h) => matches.has(h.charger.id)).length ?? 0,
        // With a place picked and found, the gap counts only chargers next to it.
        maxGapM: longestGap(
          (hitsAll[i] ?? [])
            .filter((h) => !(choice && place.status === "done") || matches.has(h.charger.id))
            .map((h) => h.alongM),
          r.distanceM
        ),
      })),
    [routes, hitsAll, matches, choice, place.status]
  );
  const hitMap = useMemo(() => (hits ? new Map(hits.map((h) => [h.charger.id, h])) : null), [hits]);

  // With a range set: charging stops for the active route, preferring the chosen place.
  const tripPlan = useMemo(() => {
    if (!route || !hits || !rangeMi) return null;
    const placeFound = !!choice && place.status === "done";
    const plan = planStops(
      hits.map((h) => ({ charger: h.charger, alongM: h.alongM, nextToPlace: placeFound && matches.has(h.charger.id) })),
      route.distanceM,
      rangeMi,
      (s) => s.nextToPlace
    );
    return plan.ok ? { ok: true, stops: plan.stops } : { ok: false, stops: plan.stops, stuckAtM: plan.stuckAtM };
  }, [route, hits, rangeMi, matches, choice, place.status]);

  const filtering = !!choice && onlyMatched && place.status === "done";
  const shown = useMemo(
    () => (filtering ? inScope.filter((c) => matches.has(c.id)) : inScope),
    [inScope, matches, filtering]
  );

  // List order: route order on a route; otherwise matched first, then nearest to the map center.
  const listed = useMemo(() => {
    if (hits || screen !== "list") return shown;
    const rank = (c: Charger) => {
      const m = matches.get(c.id);
      return m?.match === "at" ? 0 : m?.match === "near" ? 1 : 2;
    };
    return [...shown].sort(
      (a, b) =>
        rank(a) - rank(b) || (bounds ? distanceSq(a, bounds) - distanceSq(b, bounds) : 0)
    );
  }, [shown, matches, hits, screen, bounds]);

  // With "only these", draw only the places that have a charger next to them; busy
  // categories like coffee would otherwise bury the chargers.
  const poisShown = useMemo(() => {
    if (!filtering) return pois;
    const used = new Set<string>();
    for (const m of matches.values()) used.add(m.poi.id);
    return pois.filter((p) => used.has(p.id));
  }, [pois, matches, filtering]);

  // A suggested stop may not be next to the place, so look past "Only these" too.
  const selected = shown.find((c) => c.id === selectedId) ?? inScope.find((c) => c.id === selectedId) ?? null;
  const select = (c: Charger) => setSelectedId(c.id);

  // ---------- Route ----------

  const planRoute = async (from: string, to: string) => {
    setRouteBusy(true);
    setRouteError(null);
    try {
      const a = await resolvePlace(from);
      const b = await resolvePlace(to);
      setRoutes(await getRoutes(a, b));
      setRouteIdx(0);
      setSelectedId(null);
      setCollapsed(true);
    } catch (e) {
      setRouteError(e instanceof Error ? e.message : "Could not plan the route");
    } finally {
      setRouteBusy(false);
    }
  };

  const closeRoute = () => {
    setRoutes([]);
    setRouteIdx(0);
    setRouteError(null);
    setRouteOpen(false);
    setSelectedId(null);
  };

  // Counts in the Tesla / All fast labels follow the filters.
  const networkCount = (n: NetworkFilter) =>
    applyFilters(filterNetwork(data.chargers, n), filters, saved).length.toLocaleString();

  const summary = [
    placeLabel ? `Next to ${placeLabel}` : "Any place",
    route
      ? `${route.from.label} to ${route.to.label}${routes.length > 1 ? ` (route ${"ABC"[routeIdx]})` : ""}, ${corridorMi} mi`
      : null,
    query ? `"${query}"` : null,
    filtersSummary(filters) || null,
  ]
    .filter(Boolean)
    .join("  |  ");

  // ---------- Status line for the place search ----------

  // What the status line says once a lookup ends, also spoken by VoiceOver (TalkBack reads
  // the status row itself, a live region).
  const doneCount = place.status === "done" ? inScope.filter((c) => matches.has(c.id)).length : 0;
  const doneText =
    place.status === "done"
      ? `${doneCount} ${doneCount === 1 ? "charger" : "chargers"} next to ${placeLabel}` +
        `${route ? " along the route" : liveChoice ? " in the searched area" : ""}.` +
        (place.partial
          ? ` The search was cut short, so some places may be missing.${route ? "" : " Zoom in and search again for more."}`
          : "")
      : "";
  const spoken =
    place.status === "done" ? doneText : place.status === "error" ? place.error : place.status === "zoom" ? `Zoom in on the map to look up ${placeLabel}.` : "";
  useEffect(() => {
    if (Platform.OS === "ios" && spoken) AccessibilityInfo.announceForAccessibility(spoken);
  }, [place]);

  const statusLine = (() => {
    if (!choice) {
      return (
        <View style={styles.statusRow}>
          <Text style={styles.statusText}>
            {data.region.name}: {networkCount(network)}{" "}
            {network === "tesla" ? "Tesla Superchargers" : "fast charging sites"}
          </Text>
        </View>
      );
    }
    if (place.status === "loading") {
      return (
        <View style={styles.statusRow}>
          <ActivityIndicator size="small" color={COLORS.place} />
          <Text style={styles.statusText}>
            Looking up {placeLabel}
            {choiceIsLive(choice) ? " (free map server, can take up to 45 s)" : ""}...
          </Text>
        </View>
      );
    }
    if (place.status === "zoom") {
      return <Text style={styles.statusText}>Zoom in on the map to look up {placeLabel}.</Text>;
    }
    if (place.status === "error") {
      return (
        <View style={styles.statusRow}>
          <Text style={[styles.statusText, { color: place.offline ? COLORS.text : COLORS.error, flex: 1 }]}>
            {place.error}
            {place.willRetry ? " Trying again shortly." : ""}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Retry looking up ${placeLabel}`}
            onPress={() => lookupHere()}
            hitSlop={8}
          >
            <Text style={styles.link}>Retry</Text>
          </Pressable>
        </View>
      );
    }
    if (place.status === "done") {
      return (
        <View style={styles.statusRow}>
          <Text style={[styles.statusText, { flex: 1 }]} numberOfLines={2}>
            {doneText}
          </Text>
          {canSearchHere ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Search this area for ${placeLabel}`}
              onPress={() => lookupHere()}
              hitSlop={8}
            >
              <Text style={styles.link}>Search this area</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              onlyMatched ? "Show all chargers" : `Show only chargers next to ${placeLabel}`
            }
            onPress={() => setOnlyMatched(!onlyMatched)}
            hitSlop={8}
          >
            <Text style={styles.link}>{onlyMatched ? "Show all" : "Only these"}</Text>
          </Pressable>
        </View>
      );
    }
    return null;
  })();

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <StatusBar style={DARK_MODE ? "light" : "dark"} />
      <View style={styles.header}>
        <View style={styles.controls}>
          <Segmented
            options={[
              {
                value: "tesla",
                label: `Tesla ${networkCount("tesla")}`,
                a11y: `Tesla Superchargers only, ${networkCount("tesla")} sites`,
              },
              {
                value: "all",
                label: `All fast ${networkCount("all")}`,
                a11y: `All fast chargers, ${networkCount("all")} sites`,
              },
            ]}
            value={network}
            onChange={(n) => {
              setNetwork(n);
              setSelectedId(null);
            }}
          />
          <View style={{ flex: 1 }} />
          <Segmented
            options={[
              { value: "map", label: "Map", a11y: "Map view" },
              { value: "list", label: "List", a11y: "List view" },
            ]}
            value={screen}
            onChange={setScreen}
          />
        </View>

        {collapsed ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Edit search: ${summary}`} onPress={() => setCollapsed(false)} style={styles.summaryRow} hitSlop={4}>
            <Text style={styles.summaryText} numberOfLines={1}>
              {summary}
            </Text>
            <Text style={styles.link}>Edit</Text>
          </Pressable>
        ) : (
          <>
            <PlacePicker
              choice={choice}
              recent={recent}
              onForgetRecent={(t) => setRecent((list) => list.filter((x) => x !== t))}
              onChange={(c) => {
                pickPlace(c);
                setOnlyMatched(true);
                setSelectedId(null);
                if (c?.kind === "custom") setRecent((list) => addRecent(list, c.text));
              }}
            />
            <View style={styles.searchRow}>
              <TextInput
                value={query}
                onChangeText={(q) => {
                  setQuery(q);
                  setSelectedId(null);
                }}
                placeholder="Filter chargers: name, network, city, zip"
                accessibilityLabel="Filter chargers by name, network, city or zip"
                placeholderTextColor={COLORS.muted}
                style={styles.search}
                autoCorrect={false}
                clearButtonMode="while-editing"
              />
              {query ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Clear filter" onPress={() => setQuery("")} hitSlop={8}>
                  <Text style={styles.clear}>Clear</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Filters${isFiltering(filters) ? `: ${filtersSummary(filters)}` : ""}`}
                accessibilityState={{ expanded: filtersOpen }}
                onPress={() => setFiltersOpen(!filtersOpen)}
                style={[styles.routeBtn, (filtersOpen || isFiltering(filters)) && styles.routeBtnActive]}
              >
                <Text style={[styles.routeBtnText, (filtersOpen || isFiltering(filters)) && styles.routeBtnTextActive]}>
                  Filters
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Route planner"
                accessibilityState={{ expanded: routeOpen }}
                onPress={() => (routeOpen ? closeRoute() : setRouteOpen(true))}
                style={[styles.routeBtn, routeOpen && styles.routeBtnActive]}
              >
                <Text style={[styles.routeBtnText, routeOpen && styles.routeBtnTextActive]}>
                  Route
                </Text>
              </Pressable>
            </View>
            {filtersOpen ? (
              <FilterPanel
                filters={filters}
                savedCount={saved.size}
                onChange={(f) => {
                  setFilters(f);
                  setSelectedId(null);
                }}
              />
            ) : null}
            {routeOpen ? (
              <RoutePanel
                route={route}
                busy={routeBusy}
                error={routeError}
                corridorMi={corridorMi}
                onCorridorChange={setCorridorMi}
                rangeMi={rangeMi}
                onRangeChange={setRangeMi}
                hitCount={hits?.length ?? 0}
                matchCount={hits ? hits.filter((h) => matches.has(h.charger.id)).length : 0}
                options={routeOptions}
                activeIndex={routeIdx}
                onSelectRoute={(i) => {
                  setRouteIdx(i);
                  setSelectedId(null);
                }}
                placeLabel={place.status === "done" ? placeLabel : null}
                onPlan={planRoute}
                tripPlan={tripPlan}
                onOpenTrip={() =>
                  route && tripPlan && openTrip(route.from, tripPlan.stops.map((s) => s.charger), route.to)
                }
                onSelectCharger={(c) => {
                  setSelectedId(c.id);
                  setScreen("map");
                }}
                onClear={() => {
                  setRoutes([]);
                  setRouteIdx(0);
                  setSelectedId(null);
                }}
              />
            ) : null}
          </>
        )}
        <View style={styles.statusWrap} accessibilityLiveRegion="polite">
          <View style={{ flex: 1 }}>{statusLine}</View>
          {!collapsed ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Hide search options" onPress={() => setCollapsed(true)} hitSlop={8}>
              <Text style={[styles.link, styles.hideLink]}>Hide</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <View style={styles.main}>
        {screen === "map" ? (
          <SiteMap
            chargers={shown}
            matches={matches}
            pois={poisShown}
            selectedId={selectedId}
            onSelect={select}
            routeLines={routes.map((r) => r.line)}
            activeRoute={routeIdx}
            onRouteSelect={(i) => {
              setRouteIdx(i);
              setSelectedId(null);
            }}
            onBoundsChange={setBounds}
            userLocation={me}
            focus={focus}
          />
        ) : (
          <SiteList
            chargers={listed}
            matches={matches}
            routeHits={hitMap}
            selectedId={selectedId}
            onSelect={(c) => {
              select(c);
              setScreen("map");
            }}
          />
        )}

        {shown.length === 0 && place.status !== "loading" ? (
          <View style={styles.emptyBox} pointerEvents="none">
            <Text style={styles.emptyText}>
              {filtering
                ? `No chargers next to ${placeLabel}${route ? " along this route" : " here"}. Tap "Show all" to see every charger.`
                : route
                  ? `No chargers within ${corridorMi} mi of this route${isFiltering(filters) ? " with these filters" : ""}.`
                  : query
                    ? `No chargers match "${query}"${isFiltering(filters) ? " with these filters" : ""}.`
                    : filters.savedOnly && saved.size === 0
                      ? "No saved sites yet. Open a charger and tap Save."
                      : "No chargers match these filters."}
            </Text>
          </View>
        ) : null}

        {screen === "map" && !selected ? (
          <View style={styles.legend} pointerEvents="none">
            <View style={styles.legendRow}>
              {choice ? (
                <>
                  <LegendDot color={COLORS.at} label="At" />
                  <LegendDot color={COLORS.near} label="Near" />
                  {!onlyMatched ? <LegendDot color={COLORS.none} label="Other" /> : null}
                  <LegendDot color={COLORS.place} label={placeLabel ?? ""} square />
                </>
              ) : (
                <LegendDot color={COLORS.none} label="Fast charger" />
              )}
            </View>
            <Text style={styles.attribution}>Chargers: NREL/NLR. Places: OSM contributors.</Text>
          </View>
        ) : null}

        {screen === "map" && !selected ? (
          <View style={[styles.locateWrap, { bottom: 28 + insets.bottom }]} pointerEvents="box-none">
            {locateError ? (
              <Text style={styles.locateError} accessibilityRole="alert" accessibilityLiveRegion="assertive">
                {locateError}
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Near me: center the map on my location"
              accessibilityState={{ busy: locating, disabled: locating }}
              onPress={locateMe}
              disabled={locating}
              style={styles.locateBtn}
              hitSlop={6}
            >
              {locating ? (
                <ActivityIndicator size="small" color={COLORS.route} />
              ) : (
                <Text style={styles.locateText}>Near me</Text>
              )}
            </Pressable>
          </View>
        ) : null}

        {screen === "map" && selected ? (
          <SiteDetail
            site={selected}
            match={matches.get(selected.id)}
            placeLabel={placeLabel}
            route={route}
            onClose={() => setSelectedId(null)}
          />
        ) : null}
      </View>
    </SafeAreaView>
  );
}

installErrorLogging();

export default function App() {
  return (
    <SafeAreaProvider>
      <CrashScreen>
        <NotesProvider>
          <FavoritesProvider>
            <AppBody />
          </FavoritesProvider>
        </NotesProvider>
      </CrashScreen>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.card },
  header: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
    gap: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  controls: { flexDirection: "row", alignItems: "center", gap: 8 },
  summaryRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 8,
    backgroundColor: COLORS.bg,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  summaryText: { flex: 1, fontSize: 14, fontWeight: "600", color: COLORS.text },
  statusWrap: { flexDirection: "row", alignItems: "center", gap: 16 },
  hideLink: { color: COLORS.muted, marginTop: 12 },
  segmented: {
    flexDirection: "row",
    backgroundColor: COLORS.bg,
    borderRadius: 8,
    padding: 2,
  },
  segment: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6 },
  segmentActive: { backgroundColor: COLORS.text },
  segmentText: { fontSize: 13, fontWeight: "600", color: COLORS.muted },
  segmentTextActive: { color: COLORS.onText },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 6 },
  statusText: { fontSize: 13, color: COLORS.muted, marginTop: 6 },
  link: { fontSize: 13, fontWeight: "700", color: COLORS.place, marginTop: 6 },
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
  routeBtnActive: { backgroundColor: COLORS.route, borderColor: COLORS.route },
  routeBtnText: { fontSize: 14, fontWeight: "600", color: COLORS.text },
  routeBtnTextActive: { color: "#FFFFFF" },
  main: { flex: 1, backgroundColor: COLORS.bg },
  emptyBox: {
    position: "absolute",
    top: 56,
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
    backgroundColor: COLORS.overlay,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    gap: 2,
    zIndex: 1000,
  },
  legendRow: { flexDirection: "row", gap: 10 },
  locateWrap: {
    position: "absolute",
    right: 12,
    bottom: 28,
    alignItems: "flex-end",
    gap: 6,
    zIndex: 1000,
  },
  locateBtn: {
    backgroundColor: COLORS.card,
    borderRadius: 20,
    paddingVertical: 9,
    paddingHorizontal: 14,
    minWidth: 88,
    alignItems: "center",
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 3,
  },
  locateText: { fontSize: 14, fontWeight: "700", color: COLORS.route },
  locateError: {
    maxWidth: 260,
    backgroundColor: COLORS.card,
    borderRadius: 8,
    padding: 8,
    fontSize: 12,
    color: COLORS.error,
  },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  legendDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: "#FFFFFF" },
  legendText: { fontSize: 12, color: COLORS.text },
  attribution: { fontSize: 9, color: COLORS.muted },
});
