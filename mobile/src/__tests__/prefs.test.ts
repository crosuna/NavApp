import AsyncStorage from "@react-native-async-storage/async-storage";
import { PRESETS } from "../poi";
import { addRecent, loadPrefs, MAX_RECENT, savePrefs } from "../prefs";

jest.mock("@react-native-async-storage/async-storage", () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories cannot import
  require("@react-native-async-storage/async-storage/jest/async-storage-mock")
);

beforeEach(() => AsyncStorage.clear());

describe("addRecent", () => {
  it("puts the newest first and drops case-insensitive duplicates", () => {
    expect(addRecent(["Sprouts", "Panera"], "panera")).toEqual(["panera", "Sprouts"]);
  });
  it("keeps at most MAX_RECENT", () => {
    let list: string[] = [];
    for (let i = 0; i < MAX_RECENT + 3; i++) list = addRecent(list, `p${i}`);
    expect(list).toHaveLength(MAX_RECENT);
    expect(list[0]).toBe(`p${MAX_RECENT + 2}`);
  });
});

describe("savePrefs / loadPrefs", () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("round-trips a preset choice", async () => {
    const preset = PRESETS.find((p) => p.id === "coffee")!;
    savePrefs({ network: "all", choice: { kind: "preset", preset }, corridorMi: 5, recent: ["Sprouts"] });
    await flush();
    const p = await loadPrefs();
    expect(p.network).toBe("all");
    expect(p.corridorMi).toBe(5);
    expect(p.recent).toEqual(["Sprouts"]);
    expect(p.choice).toEqual({ kind: "preset", preset });
  });

  it("round-trips a typed choice and no choice", async () => {
    savePrefs({ network: "tesla", choice: { kind: "custom", text: "Panera" }, corridorMi: 2, recent: [] });
    await flush();
    expect((await loadPrefs()).choice).toEqual({ kind: "custom", text: "Panera" });
    savePrefs({ network: "tesla", choice: null, corridorMi: 2, recent: [] });
    await flush();
    expect((await loadPrefs()).choice).toBeNull();
  });

  it("ignores unknown presets and bad values", async () => {
    await AsyncStorage.setItem(
      "navapp.prefs.v1",
      JSON.stringify({ network: "gas", choice: { preset: "gone" }, corridorMi: 3, recent: [1, "ok"] })
    );
    const p = await loadPrefs();
    expect(p.network).toBeUndefined();
    expect(p.choice).toBeUndefined();
    expect(p.corridorMi).toBeUndefined();
    expect(p.recent).toEqual(["ok"]);
  });

  it("survives corrupt storage", async () => {
    await AsyncStorage.setItem("navapp.prefs.v1", "{not json");
    expect(await loadPrefs()).toEqual({});
  });
});

describe("filters and range in saved settings", () => {
  beforeEach(() => AsyncStorage.clear());

  it("keeps filters and the car range between launches", async () => {
    savePrefs({
      network: "all",
      choice: null,
      corridorMi: 2,
      recent: [],
      filters: { plugs: ["ccs"], minStalls: 4, savedOnly: false },
      rangeMi: 240,
    });
    await new Promise((r) => setTimeout(r, 0));
    const p = await loadPrefs();
    expect(p.filters).toEqual({ plugs: ["ccs"], minStalls: 4, savedOnly: false });
    expect(p.rangeMi).toBe(240);
  });
});
