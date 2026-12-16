// Telling "no internet" apart from "the server is busy or down".
//
// A fetch that never reaches any server rejects with a TypeError whose wording depends on
// the platform. Timeouts and HTTP errors (429, 503...) are not counted: those mean a
// server was reached, or may have been.

const NETWORK_MESSAGES = [
  /network request failed/i, // React Native
  /failed to fetch/i, // Chrome, Edge
  /load failed/i, // Safari
  /networkerror/i, // Firefox
];

export function isNetworkError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  if (e.name === "OfflineError") return true;
  return NETWORK_MESSAGES.some((re) => re.test(e.message));
}

/** Every server failed without being reached: most likely the phone has no connection. */
export class OfflineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfflineError";
  }
}

export function isOffline(e: unknown): boolean {
  return e instanceof Error && e.name === "OfflineError";
}

/**
 * Waits between automatic retries while offline. Retrying costs nothing while there is
 * no connection (fetch fails at once), and it stops after a few tries so a server that
 * refuses connections is not asked forever. Retry and coming back to the app still work.
 */
export const OFFLINE_RETRY_MS = [10_000, 20_000, 40_000, 80_000];
