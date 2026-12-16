// Pick the kind of place to find chargers next to: a preset chip, a recent typed search,
// or any typed brand / name. Long-press a recent chip to remove it.
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, Text, TextInput, View } from "react-native";
import { COLORS } from "../data";
import { PoiChoice, PRESETS } from "../poi";

type Props = {
  choice: PoiChoice | null;
  onChange: (c: PoiChoice | null) => void;
  recent?: string[];
  onForgetRecent?: (text: string) => void;
};

export default function PlacePicker({ choice, onChange, recent = [], onForgetRecent }: Props) {
  const [otherOpen, setOtherOpen] = useState(false);
  const [text, setText] = useState("");

  const customText = choice?.kind === "custom" ? choice.text : null;
  const customIsRecent = !!customText && recent.some((r) => r.toLowerCase() === customText.toLowerCase());
  const activeId = !choice
    ? "none"
    : choice.kind === "preset"
      ? choice.preset.id
      : customIsRecent
        ? `recent:${customText!.toLowerCase()}`
        : "custom";

  const submitOther = () => {
    const t = text.trim();
    if (t.length < 2) return;
    onChange({ kind: "custom", text: t });
    setOtherOpen(false);
    setText("");
  };

  // Keep the selected chip in view (e.g. a saved choice at the end of the row on launch).
  const scrollRef = useRef<ScrollViewInstance>(null);
  const chipX = useRef(new Map<string, number>());
  useEffect(() => {
    const x = chipX.current.get(activeId);
    if (x != null) scrollRef.current?.scrollTo({ x: Math.max(0, x - 40), animated: true });
  }, [activeId]);

  const chip = (id: string, label: string, onPress: () => void, onLongPress?: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        id === "none"
          ? "Anything: chargers without a place filter"
          : id === "custom" && label === "Other..."
            ? "Other: type a place name"
            : undefined
      }
      accessibilityState={{ selected: activeId === id }}
      accessibilityHint={
        id === "none" || id === "custom" && label === "Other..."
          ? undefined
          : `Shows chargers next to ${label}${onLongPress ? ". Long-press to remove from recent searches" : ""}`
      }
      key={id}
      onPress={onPress}
      onLongPress={onLongPress}
      onLayout={(e) => {
        const first = !chipX.current.has(id);
        chipX.current.set(id, e.nativeEvent.layout.x);
        if (first && id === activeId && id !== "none") {
          scrollRef.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 40), animated: false });
        }
      }}
      style={[styles.chip, activeId === id && styles.chipActive]}
    >
      <Text style={[styles.chipText, activeId === id && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={styles.wrap}>
      <View style={styles.labelRow}>
        <Text style={styles.label} numberOfLines={1}>
          Next to
        </Text>
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
          keyboardShouldPersistTaps="handled"
        >
          {chip("none", "Anything", () => {
            setOtherOpen(false);
            onChange(null);
          })}
          {PRESETS.map((p) =>
            chip(p.id, p.label, () => {
              setOtherOpen(false);
              onChange({ kind: "preset", preset: p });
            })
          )}
          {recent.map((r) =>
            chip(
              `recent:${r.toLowerCase()}`,
              r,
              () => {
                setOtherOpen(false);
                onChange({ kind: "custom", text: r });
              },
              onForgetRecent ? () => onForgetRecent(r) : undefined
            )
          )}
          {chip("custom", customText && !customIsRecent ? customText : "Other...", () =>
            setOtherOpen(true)
          )}
        </ScrollView>
      </View>
      {otherOpen ? (
        <View style={styles.otherRow}>
          <TextInput
            value={text}
            onChangeText={setText}
            onSubmitEditing={submitOther}
            placeholder="Any brand or name, e.g. Best Buy"
            accessibilityLabel="Place to look for, any brand or name"
            placeholderTextColor={COLORS.muted}
            style={styles.input}
            autoCorrect={false}
            autoFocus
            returnKeyType="search"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Find chargers next to this place"
            accessibilityState={{ disabled: text.trim().length < 2 }}
            onPress={submitOther}
            disabled={text.trim().length < 2}
            style={[styles.find, text.trim().length < 2 && { opacity: 0.4 }]}
          >
            <Text style={styles.findText}>Find</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8, marginTop: 10 },
  labelRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  label: { fontSize: 13, color: COLORS.muted, fontWeight: "600", flexShrink: 0 },
  chips: { gap: 6, paddingRight: 8 },
  chip: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 16,
    paddingVertical: 5,
    paddingHorizontal: 12,
    backgroundColor: COLORS.card,
  },
  chipActive: { backgroundColor: COLORS.place, borderColor: COLORS.place },
  chipText: { fontSize: 13, fontWeight: "600", color: COLORS.text },
  chipTextActive: { color: "#FFFFFF" },
  otherRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  input: {
    flex: 1,
    backgroundColor: COLORS.bg,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 15,
    color: COLORS.text,
  },
  find: { backgroundColor: COLORS.place, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 14 },
  findText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
});
