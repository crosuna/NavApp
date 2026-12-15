// One-at-a-time request pacing for a free shared server: each caller waits for its slot,
// and slots are at least gapMs apart across the whole app.
export function pacer(gapMs: number): () => Promise<void> {
  let queue: Promise<void> = Promise.resolve();
  let lastAt = 0;
  return () => {
    const slot = queue.then(async () => {
      const wait = lastAt + gapMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastAt = Date.now();
    });
    queue = slot.catch(() => undefined);
    return slot;
  };
}
