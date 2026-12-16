// Errors that happen outside drawing the screen (in a button handler, a timer, a promise
// nobody waited for) never reach the crash screen. Log them with a clear tag so a test
// session leaves clues in the Expo terminal (or the device log in a build). The default
// handling (red box in development, app close on a fatal error) is unchanged.

import { Platform } from "react-native";

export function errorText(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err) ?? String(err);
  } catch {
    return String(err);
  }
}

export function logError(where: "uncaught" | "promise", err: unknown, fatal?: boolean) {
  const message = errorText(err);
  console.error(`[NavApp ${where}${fatal ? ", fatal" : ""}] ${message}`);
}

let installed = false;

export function installErrorLogging() {
  if (installed) return;
  installed = true;

  if (Platform.OS === "web") {
    if (typeof window === "undefined") return;
    window.addEventListener("error", (e) => logError("uncaught", e.error ?? e.message));
    window.addEventListener("unhandledrejection", (e) => logError("promise", e.reason));
    return;
  }

  // React Native's global handler for uncaught errors: log, then pass on as before.
  const utils = (globalThis as any).ErrorUtils;
  if (utils?.setGlobalHandler) {
    const previous = utils.getGlobalHandler?.();
    utils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
      logError("uncaught", error, isFatal);
      previous?.(error, isFatal);
    });
  }

  // Promises nobody waited for. In development React Native already warns about these
  // (and owns the tracker), so this is for builds only.
  const hermes = (globalThis as any).HermesInternal;
  if (!__DEV__ && hermes?.enablePromiseRejectionTracker) {
    hermes.enablePromiseRejectionTracker({
      allRejections: true,
      onUnhandled: (_id: number, rejection: unknown) => logError("promise", rejection),
    });
  }
}
