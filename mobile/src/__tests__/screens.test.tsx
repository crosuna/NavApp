// Screen tests: render the real components and press things, as a user would.
import { fireEvent, render, screen } from "@testing-library/react-native";
import { ReactNode } from "react";
import { Linking, Share } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import FilterPanel from "../components/FilterPanel";
import RoutePanel from "../components/RoutePanel";
import SiteDetail from "../components/SiteDetail";
import { Charger } from "../data";
import { FavoritesProvider } from "../favorites";
import { NO_FILTERS } from "../filters";
import { NotesProvider } from "../notes";
import { RouteResult } from "../route";

jest.mock("@react-native-async-storage/async-storage", () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories cannot import
  require("@react-native-async-storage/async-storage/jest/async-storage-mock")
);

const metrics = { frame: { x: 0, y: 0, width: 375, height: 812 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
function Providers({ children }: { children: ReactNode }) {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <NotesProvider>
        <FavoritesProvider>{children}</FavoritesProvider>
      </NotesProvider>
    </SafeAreaProvider>
  );
}

const site: Charger = {
  id: "nlr-1",
  name: "Friars Road",
  network: "Tesla Supercharger",
  tesla: true,
  address: "1 Friars Rd",
  city: "San Diego",
  zip: "92108",
  lat: 32.77,
  lng: -117.15,
  stalls: 12,
  connectors: ["TESLA"],
};

const route: RouteResult = {
  from: { lat: 33.2, lng: -117.35, label: "Oceanside" },
  to: { lat: 32.64, lng: -117.08, label: "Chula Vista" },
  line: [
    { lat: 33.2, lng: -117.35 },
    { lat: 32.64, lng: -117.08 },
  ],
  distanceM: 70000,
  durationS: 3600,
};

describe("charger card", () => {
  it("saves and unsaves a site", async () => {
    await render(<SiteDetail site={site} match={undefined} placeLabel={null} onClose={() => {}} />, { wrapper: Providers });
    await fireEvent.press(screen.getByLabelText("Save this site"));
    expect(await screen.findByLabelText("Remove from saved sites")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Remove from saved sites"));
    expect(await screen.findByLabelText("Save this site")).toBeTruthy();
  });

  it("adds a note and shows it as the access code", async () => {
    await render(<SiteDetail site={site} match={undefined} placeLabel={null} onClose={() => {}} />, { wrapper: Providers });
    await fireEvent.changeText(screen.getByLabelText("New access code for this site"), "#4321");
    await fireEvent.press(screen.getByLabelText("Add code"));
    expect(await screen.findAllByText("#4321")).toHaveLength(2); // note list and "Access code" row
  });

  it("shares the site's name, address and a map link", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    await render(<SiteDetail site={site} match={undefined} placeLabel={null} onClose={() => {}} />, { wrapper: Providers });
    await fireEvent.press(screen.getByLabelText("Share Friars Road"));
    const msg = (share.mock.calls[0][0] as { message: string }).message;
    expect(msg).toContain("Friars Road (Tesla Supercharger, 12 fast stalls)");
    expect(msg).toContain("1 Friars Rd, San Diego");
    expect(msg).toContain("query=32.770000,-117.150000");
    share.mockRestore();
  });

  it("offers the charger as a stop only when a route is open", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const { rerender } = await render(
      <SiteDetail site={site} match={undefined} placeLabel={null} onClose={() => {}} />,
      { wrapper: Providers }
    );
    expect(screen.queryByText("Add as stop")).toBeNull();
    expect(screen.getByText("Directions")).toBeTruthy();

    await rerender(<SiteDetail site={site} match={undefined} placeLabel={null} route={route} onClose={() => {}} />);
    await fireEvent.press(screen.getByText("Add as stop"));
    const url = new URL(open.mock.calls[0][0]);
    expect(url.searchParams.get("waypoints")).toBe("32.770000,-117.150000");
    expect(url.searchParams.get("destination")).toBe("32.640000,-117.080000");
    expect(screen.getByText("Go here only")).toBeTruthy();
    open.mockRestore();
  });
});

describe("filters panel", () => {
  it("turns plugs and stall counts on and clears them", async () => {
    const onChange = jest.fn();
    const { rerender } = await render(<FilterPanel filters={NO_FILTERS} onChange={onChange} savedCount={3} />);
    await fireEvent.press(screen.getByLabelText("CCS plug"));
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_FILTERS, plugs: ["ccs"] });
    await fireEvent.press(screen.getByLabelText("At least 4 fast stalls"));
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_FILTERS, minStalls: 4 });
    expect(screen.getByText("Saved only (3)")).toBeTruthy();
    expect(screen.queryByText("Clear filters")).toBeNull();

    await rerender(<FilterPanel filters={{ ...NO_FILTERS, plugs: ["ccs"] }} onChange={onChange} savedCount={3} />);
    await fireEvent.press(screen.getByLabelText("CCS plug"));
    expect(onChange).toHaveBeenLastCalledWith(NO_FILTERS);
    await fireEvent.press(screen.getByText("Clear filters"));
    expect(onChange).toHaveBeenLastCalledWith(NO_FILTERS);
  });
});

describe("route panel", () => {
  const props = {
    route,
    busy: false,
    error: null,
    corridorMi: 2 as const,
    onCorridorChange: () => {},
    hitCount: 5,
    matchCount: 0,
    placeLabel: null,
    activeIndex: 0,
    onSelectRoute: () => {},
    onPlan: () => {},
    onClear: () => {},
  };
  const mi = 1609.344;
  const options = [
    { distanceM: 300 * mi, durationS: 16000, hitCount: 5, matchCount: 0, maxGapM: 180 * mi },
    { distanceM: 310 * mi, durationS: 17000, hitCount: 6, matchCount: 0, maxGapM: 90 * mi },
  ];

  it("saves the car range typed in", async () => {
    const onRangeChange = jest.fn();
    await render(<RoutePanel {...props} options={options} rangeMi={null} onRangeChange={onRangeChange} />);
    const box = screen.getByLabelText(/Car range in miles/);
    await fireEvent.changeText(box, "150");
    await fireEvent(box, "submitEditing");
    expect(onRangeChange).toHaveBeenLastCalledWith(150);
    await fireEvent.changeText(box, "5");
    await fireEvent(box, "submitEditing");
    expect(onRangeChange).toHaveBeenLastCalledWith(null);
  });

  it("flags the route whose longest stretch is longer than the range", async () => {
    await render(<RoutePanel {...props} options={options} rangeMi={150} onRangeChange={() => {}} />);
    expect(screen.getByText(/longer than your range of 150 mi/)).toBeTruthy();
    expect(screen.getByLabelText(/Route A, fastest\..*longer than your range/)).toBeTruthy();
    expect(screen.getByLabelText(/Route B, 17 minutes longer\..*within your range/)).toBeTruthy();
  });

  it("lists suggested stops and opens directions with them", async () => {
    const onOpenTrip = jest.fn();
    const onSelectCharger = jest.fn();
    const tripPlan = { ok: true, stops: [{ charger: site, alongM: 62 * mi, nextToPlace: true }] };
    await render(
      <RoutePanel
        {...props}
        placeLabel="Target"
        options={options}
        rangeMi={250}
        onRangeChange={() => {}}
        tripPlan={tripPlan}
        onOpenTrip={onOpenTrip}
        onSelectCharger={onSelectCharger}
      />
    );
    expect(screen.getByText("Suggested stops (1)")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/Stop 1: Friars Road, mile 62, next to Target/));
    expect(onSelectCharger).toHaveBeenCalledWith(site);
    await fireEvent.press(screen.getByText("Directions with these stops"));
    expect(onOpenTrip).toHaveBeenCalled();
  });

  it("says where no charger is in reach", async () => {
    await render(
      <RoutePanel {...props} options={options} rangeMi={100} onRangeChange={() => {}} tripPlan={{ ok: false, stops: [], stuckAtM: 40 * mi }} />
    );
    expect(screen.getByText(/No charger in reach after mile 40/)).toBeTruthy();
    expect(screen.queryByText("Directions with these stops")).toBeNull();
  });
});
