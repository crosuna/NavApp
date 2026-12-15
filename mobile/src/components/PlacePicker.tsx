// Pick the kind of place to find chargers next to: a preset chip or any typed brand / name.
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { COLORS } from "../data";
import { PoiChoice, PRESETS } from "../poi";

type Props = {
  choice: PoiChoice | null;
  onChange: (c: PoiChoice | null) => void;
};

export default function PlacePicker({ choice, onChange }: Props) {
  const [otherOpen, setOtherOpen] = useState(false);
  const [text, setText] = useState("");

  const activeId = choice ? (choice.kind === "preset" ? choice.preset.id : "custom") : "none";

  const submitOther = () => {
    const t = text.trim();
    if (t.length < 2) return;
    onChange({ kind: "custom", text: t });
  };

  const chip = (id: string, label: string, onPress: () => void) => (
    <Pressable
      key={id}
      onPress={onPress}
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
          {chip("custom", choice?.kind === "custom" ? choice.text : "Other...", () =>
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
            placeholderTextColor={COLORS.muted}
            style={styles.input}
            autoCorrect={false}
            autoFocus
            returnKeyType="search"
          />
          <Pressable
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
