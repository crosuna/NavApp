import { Component, ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { COLORS } from "../data";
import { clearPrefs } from "../prefs";

type Props = { children: ReactNode };
type State = { error: Error | null; tries: number };

/**
 * If drawing the app throws, show this instead of a blank screen. Reload draws the app
 * again; saved notes and settings are kept. After a second crash, it also offers to
 * forget the saved view settings, in case one of those is what breaks it.
 */
export default class CrashScreen extends Component<Props, State> {
  state: State = { error: null, tries: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error("NavApp crashed:", error, info.componentStack);
  }

  reload = () => this.setState((s) => ({ error: null, tries: s.tries + 1 }));

  reset = async () => {
    await clearPrefs();
    this.reload();
  };

  render() {
    const { error, tries } = this.state;
    if (!error) return <View key={tries} style={{ flex: 1 }}>{this.props.children}</View>;
    return (
      <View style={styles.wrap} accessibilityRole="alert">
        <Text style={styles.title}>Something went wrong</Text>
        <Text style={styles.body}>
          NavApp hit an error and stopped drawing the screen. Your notes are saved.
        </Text>
        <Pressable accessibilityRole="button" onPress={this.reload} style={styles.button}>
          <Text style={styles.buttonText}>Reload</Text>
        </Pressable>
        {tries > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Forgets the saved network, place and recent searches. Notes are kept."
            onPress={this.reset}
            style={styles.secondary}
          >
            <Text style={styles.secondaryText}>Reset view settings and reload</Text>
          </Pressable>
        ) : null}
        <Text style={styles.detail} numberOfLines={4} selectable>
          {error.message || String(error)}
        </Text>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    gap: 14,
    backgroundColor: COLORS.card,
  },
  title: { fontSize: 20, fontWeight: "700", color: COLORS.text },
  body: { fontSize: 15, color: COLORS.text, textAlign: "center" },
  button: { backgroundColor: COLORS.text, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 32 },
  buttonText: { color: COLORS.onText, fontSize: 15, fontWeight: "700" },
  secondary: { paddingVertical: 8, paddingHorizontal: 12 },
  secondaryText: { color: COLORS.text, fontSize: 14, fontWeight: "600", textDecorationLine: "underline" },
  detail: { fontSize: 12, color: COLORS.muted, textAlign: "center", marginTop: 8 },
});
