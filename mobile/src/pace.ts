// Request pacing for free shared servers.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Start slots at least gapMs apart across the whole app; each caller waits for its turn.
// Requests may overlap once started (fine for fast servers like Photon and Nominatim).
export function pacer(gapMs: number): () => Promise<void> {
  let queue: Promise<void> = Promise.resolve();
  let lastAt = 0;
  return () => {
    const slot = queue.then(async () => {
      const wait = lastAt + gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      lastAt = Date.now();
    });
    queue = slot.catch(() => undefined);
    return slot;
  };
}

// One task at a time, the next starting at least gapMs after the last one finished. For
// servers that limit how many queries one address may run at once (Overpass).
export function exclusive(gapMs: number): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  let lastEnd = 0;
  return <T>(task: () => Promise<T>) => {
    const run = tail.then(async () => {
      const wait = lastEnd + gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      try {
        return await task();
      } finally {
        lastEnd = Date.now();
      }
    });
    tail = run.catch(() => undefined);
    return run;
  };
}

// The error a cancelled lookup ends with; callers tell it apart from a server failure.
export function abortError(): Error {
  const e = new Error("cancelled");
  e.name = "AbortError";
  return e;
}

export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError();
}

// fetch that gives up after `ms`, or at once when `signal` (the lookup) is cancelled.
export async function timedFetch(
  url: string,
  init: RequestInit,
  ms: number,
  signal?: AbortSignal
): Promise<Response> {
  throwIfAborted(signal);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const cancel = () => ctrl.abort();
  signal?.addEventListener("abort", cancel);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
