import { ComponentRef, useEffect, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  cityLabel,
  Charger,
  COLORS,
  connectorLabel,
  facilityLabel,
  formatDistance,
  openDirections,
  openStopover,
  shareText,
} from "../data";
import { useFavorites } from "../favorites";
import { RouteResult } from "../route";
import { useKeyboardOverlap } from "../keyboard";
import { NoteKind, useSiteNotes } from "../notes";
import { ChargerMatch } from "../poi";
import { markerColor } from "./mapTypes";

type Props = {
  site: Charger;
  match: ChargerMatch | undefined;
  placeLabel: string | null; // the kind of place being searched for, if any
  route?: RouteResult | null; // when set, offer directions with this charger as a stop
  onClose: () => void;
};

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

function placeText(m: ChargerMatch): string {
  if (m.distanceM === 0) return `${m.poi.name}, same building`;
  const where = m.measuredTo === "building" ? "from the building" : "away";
  return `${m.poi.name}, ${formatDistance(m.distanceM)} ${where}`;
}

function badgeText(m: ChargerMatch | undefined, placeLabel: string | null): string {
  if (m) return m.match === "at" ? `At ${placeLabel ?? m.poi.name}` : `Near ${placeLabel ?? m.poi.name}`;
  return placeLabel ? `No ${placeLabel} nearby` : "Fast charger";
}

function NotesSection({ siteId }: { siteId: string }) {
  const { notes, add, remove } = useSiteNotes(siteId);
  const [kind, setKind] = useState<NoteKind>("code");
  const [text, setText] = useState("");

  const submit = () => {
    if (!text.trim()) return;
    add(kind, text);
    setText("");
  };

  return (
    <View style={styles.notes}>
      <Text style={styles.notesTitle}>Notes on this device</Text>
      {notes.length === 0 ? (
        <Text style={styles.empty}>No access codes or tips yet.</Text>
      ) : (
        notes.map((n) => (
          <View key={n.id} style={styles.note}>
            <Text style={[styles.noteKind, n.kind === "code" && styles.noteKindCode]}>
              {n.kind === "code" ? "CODE" : "TIP"}
            </Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.noteText}>{n.text}</Text>
              <Text style={styles.noteDate}>{new Date(n.createdAt).toLocaleDateString()}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={`Delete ${n.kind === "code" ? "code" : "tip"} ${n.text}`} onPress={() => remove(n.id)} hitSlop={8}>
              <Text style={styles.delete}>Delete</Text>
            </Pressable>
          </View>
        ))
      )}

      <View style={styles.addRow}>
        <View style={styles.kindToggle}>
          {(["code", "tip"] as NoteKind[]).map((k) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={k === "code" ? "Note type: access code" : "Note type: tip"}
              accessibilityState={{ selected: kind === k }}
              key={k}
              onPress={() => setKind(k)}
              style={[styles.kindBtn, kind === k && styles.kindBtnActive]}
            >
              <Text style={[styles.kindText, kind === k && styles.kindTextActive]}>
                {k === "code" ? "Code" : "Tip"}
              </Text>
            </Pressable>
          ))}
        </View>
        <TextInput
          value={text}
          onChangeText={setText}
          onSubmitEditing={submit}
          placeholder={kind === "code" ? "Gate or garage code" : "Tip for this site"}
          accessibilityLabel={kind === "code" ? "New access code for this site" : "New tip for this site"}
          placeholderTextColor={COLORS.muted}
          style={styles.input}
          returnKeyType="done"
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={kind === "code" ? "Add code" : "Add tip"}
          accessibilityState={{ disabled: !text.trim() }}
          onPress={submit}
          style={[styles.addBtn, !text.trim() && { opacity: 0.4 }]}
          disabled={!text.trim()}
        >
          <Text style={styles.addText}>Add</Text>
        </Pressable>
      </View>
    </View>
  );
}

export default function SiteDetail({ site, match, placeLabel, route, onClose }: Props) {
  const { saved, toggle } = useFavorites();
  const isSaved = saved.has(site.id);
  const { latestCode } = useSiteNotes(site.id);
  // Keep the card above the iPhone home indicator / Android gesture bar.
  const insets = useSafeAreaInsets();
  // Lift the card over the keyboard while a note is being typed, and keep the note box
  // in view: the list gets shorter and scrolls to the end, where the box is.
  const { ref: keyboardRef, onLayout: onKeyboardLayout, overlap: keyboardOverlap, open: keyboardOpen } =
    useKeyboardOverlap();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    if (keyboardOpen) scrollRef.current?.scrollToEnd({ animated: true });
  }, [keyboardOpen, keyboardOverlap]);

  return (
    <View
      ref={keyboardRef}
      onLayout={onKeyboardLayout}
      style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, keyboardOverlap) }]}
      pointerEvents="box-none"
    >
      <View style={styles.sheet}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title} numberOfLines={2}>
              {site.name}
            </Text>
            <Text style={styles.address} numberOfLines={1}>
              {site.name === site.address ? cityLabel(site) : `${site.address}, ${cityLabel(site)}`}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isSaved ? "Remove from saved sites" : "Save this site"}
            accessibilityState={{ selected: isSaved }}
            onPress={() => toggle(site.id)}
            hitSlop={12}
            style={styles.close}
          >
            <Text style={[styles.closeText, isSaved && { color: COLORS.place }]}>{isSaved ? "Saved" : "Save"}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Share ${site.name}`}
            onPress={() => Share.share({ message: shareText(site) }).catch(() => undefined)}
            hitSlop={12}
            style={styles.close}
          >
            <Text style={styles.closeText}>Share</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Close site details" onPress={onClose} hitSlop={12} style={styles.close}>
            <Text style={styles.closeText}>Close</Text>
          </Pressable>
        </View>

        <View style={[styles.badge, { backgroundColor: markerColor(match) }]}>
          <Text style={styles.badgeText}>{badgeText(match, placeLabel)}</Text>
        </View>

        <ScrollView
          ref={scrollRef}
          style={{ maxHeight: keyboardOpen ? 150 : 260 }}
          contentContainerStyle={{ paddingRight: Platform.OS === "web" ? 12 : 0 }}
          keyboardShouldPersistTaps="handled"
        >
          <Row label="Network" value={site.network} />
          <Row label="Fast stalls" value={String(site.stalls)} />
          <Row label="Connectors" value={connectorLabel(site.connectors)} />
          <Row label="Live free / broken" value="Not available yet" />
          <Row label="Facility" value={facilityLabel(site.facilityType)} />
          {match ? <Row label="Next to" value={placeText(match)} /> : null}
          <Row label="Access code" value={latestCode ? latestCode.text : "None saved"} />
          {site.hours ? <Row label="Hours" value={site.hours} /> : null}
          {site.pricing ? <Row label="Pricing" value={site.pricing} /> : null}
          <NotesSection siteId={site.id} />
        </ScrollView>

        <View style={styles.buttons}>
          {route ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Directions to ${route.to.label} with a stop at ${site.name}`}
              accessibilityHint="Opens Google Maps with this charger as a stop on your route"
              style={[styles.button, { flex: 1 }]}
              onPress={() => openStopover(route.from, site, route.to)}
            >
              <Text style={styles.buttonText}>Add as stop</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Directions to ${site.name}`}
            accessibilityHint="Opens your maps app"
            style={[styles.button, { flex: 1 }, route ? styles.buttonSecondary : null]}
            onPress={() => openDirections(site.lat, site.lng, `${site.name}, ${cityLabel(site)}`)}
          >
            <Text style={[styles.buttonText, route ? styles.buttonSecondaryText : null]}>
              {route ? "Go here only" : "Directions"}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 1000,
  },
  sheet: {
    margin: 12,
    backgroundColor: COLORS.card,
    borderRadius: 14,
    padding: 16,
    gap: 10,
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  header: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
  title: { fontSize: 18, fontWeight: "700", color: COLORS.text },
  address: { fontSize: 13, color: COLORS.muted, marginTop: 2 },
  close: { paddingVertical: 4, paddingHorizontal: 8 },
  closeText: { fontSize: 14, color: COLORS.muted, fontWeight: "600" },
  badge: { alignSelf: "flex-start", borderRadius: 6, paddingVertical: 3, paddingHorizontal: 8 },
  badgeText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  label: { fontSize: 14, color: COLORS.muted },
  value: { flexShrink: 1, fontSize: 14, color: COLORS.text, fontWeight: "500", textAlign: "right" },
  notes: { marginTop: 12, gap: 8 },
  notesTitle: { fontSize: 14, fontWeight: "700", color: COLORS.text },
  empty: { fontSize: 13, color: COLORS.muted },
  note: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: COLORS.bg,
    borderRadius: 8,
    padding: 8,
  },
  noteKind: {
    fontSize: 10,
    fontWeight: "800",
    color: COLORS.muted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  noteKindCode: { color: COLORS.at, borderColor: COLORS.at },
  noteText: { fontSize: 14, color: COLORS.text, fontWeight: "500" },
  noteDate: { fontSize: 11, color: COLORS.muted },
  delete: { fontSize: 13, color: COLORS.muted, fontWeight: "600" },
  addRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  kindToggle: { flexDirection: "row", backgroundColor: COLORS.bg, borderRadius: 8, padding: 2 },
  kindBtn: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6 },
  kindBtnActive: { backgroundColor: COLORS.text },
  kindText: { fontSize: 13, fontWeight: "600", color: COLORS.muted },
  kindTextActive: { color: COLORS.onText },
  input: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    color: COLORS.text,
  },
  addBtn: { backgroundColor: COLORS.text, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 14 },
  addText: { color: COLORS.onText, fontSize: 14, fontWeight: "700" },
  button: {
    backgroundColor: COLORS.text,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  buttonText: { color: COLORS.onText, fontSize: 15, fontWeight: "700" },
  buttons: { flexDirection: "row", gap: 8 },
  buttonSecondary: { backgroundColor: COLORS.card, borderWidth: 1, borderColor: COLORS.border },
  buttonSecondaryText: { color: COLORS.text },
});
