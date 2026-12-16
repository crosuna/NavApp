import { ComponentRef, useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, KeyboardEvent, Platform, View } from "react-native";

/**
 * How far the keyboard reaches up over a view whose bottom edge sits at `viewBottom`
 * (window coordinates). Zero when the keyboard is closed, or when the system already
 * shrank the window so the view ends above the keyboard.
 */
export function keyboardOverlap(viewBottom: number | null, keyboardTop: number | null): number {
  if (viewBottom == null || keyboardTop == null) return 0;
  return Math.max(0, Math.round(viewBottom - keyboardTop));
}

/**
 * Keyboard overlap for a bottom-anchored view. Attach `ref` and `onLayout` to the view.
 * Measuring instead of trusting the keyboard height works whether or not Android
 * resizes the window (edge-to-edge builds do not; older ones do), and on iOS.
 */
export function useKeyboardOverlap() {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [bottom, setBottom] = useState<number | null>(null);
  const [kbTop, setKbTop] = useState<number | null>(null);

  const measure = useCallback(() => {
    ref.current?.measureInWindow((_x, y, _w, h) => setBottom(y + h));
  }, []);

  useEffect(() => {
    if (Platform.OS === "web") return;
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const show = Keyboard.addListener(showEvent, (e: KeyboardEvent) => {
      setKbTop(e.endCoordinates.screenY);
      measure();
    });
    const hide = Keyboard.addListener(hideEvent, () => setKbTop(null));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [measure]);

  return { ref, onLayout: measure, overlap: keyboardOverlap(bottom, kbTop), open: kbTop != null };
}
