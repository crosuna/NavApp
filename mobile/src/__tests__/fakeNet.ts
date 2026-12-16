// Shared by the tests that talk to the free map servers: a fake network, so no test ever
// touches the real (rate-limited) services, and fresh copies of modules whose state
// (servers resting, request queues, caches) must not leak from one test to the next.

export type Reply = { status?: number; body?: unknown; fail?: boolean };
export type Route = (url: string, init?: RequestInit) => Reply | Promise<Reply>;

/** A fetch Response with the given status and JSON body. */
export function reply({ status = 200, body = {} }: Reply = {}): Response {
  const text = JSON.stringify(body);
  return {
    ok: status < 400,
    status,
    text: async () => text,
    json: async () => JSON.parse(text),
  } as Response;
}

/**
 * Replace fetch. `route` decides each answer from the URL; `fail` acts like an unreachable
 * server (the TypeError a browser throws). Returns the URLs asked, in order.
 */
export function fakeFetch(route: Route): string[] {
  const calls: string[] = [];
  (globalThis as any).fetch = jest.fn(async (url: string, init?: RequestInit) => {
    calls.push(url);
    const r = await route(url, init);
    if (r.fail) throw new TypeError("Failed to fetch");
    return reply(r);
  });
  return calls;
}

// Load before faking fetch: loading Expo installs its own fetch.
export function loadPoi(): typeof import("../poi") {
  let mod!: typeof import("../poi");
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh copy per test
    mod = require("../poi");
  });
  return mod;
}

export function loadRoute(): typeof import("../route") {
  let mod!: typeof import("../route");
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh copy per test
    mod = require("../route");
  });
  return mod;
}
