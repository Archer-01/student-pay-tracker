/**
 * The service worker's page loads (sw/service-worker.js), run in a sandbox with a fake network
 * and cache: what an installed app opens on, when the server is fine, down, or failing.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const SOURCE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../sw/service-worker.js"), "utf8")
  .replace('"__ARDOISE_BUILD_ID__"', '"test"')
  .replace("/*__ARDOISE_PRECACHE__*/ []", '["/"]');

type FetchEvent = { request: Request; respondWith: (r: Promise<Response>) => void };

function worker(network: (request: Request) => Promise<Response>) {
  const handlers: Record<string, (event: unknown) => void> = {};
  const stored = new Map<string, Response>();
  const fetchSpy = vi.fn(network);
  const cache = {
    match: async (key: string) => stored.get(key)?.clone(),
    put: async (key: string, r: Response) => void stored.set(key, r),
    addAll: async (requests: (Request | string)[]) => {
      for (const item of requests) {
        const request = typeof item === "string" ? new Request(`https://ardoise.test${item}`) : item;
        stored.set(new URL(request.url).pathname, await fetchSpy(request));
      }
    },
  };
  const context = {
    self: {
      location: { origin: "https://ardoise.test" },
      addEventListener: (type: string, fn: (event: unknown) => void) => (handlers[type] = fn),
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    },
    caches: { open: async () => cache, keys: async () => [], match: cache.match, delete: async () => true },
    fetch: (input: Request | string) =>
      fetchSpy(typeof input === "string" ? new Request(`https://ardoise.test${input}`) : input),
    Request: class extends Request {
      constructor(input: string | Request, init?: RequestInit) {
        super(typeof input === "string" ? new URL(input, "https://ardoise.test") : input, init);
      }
    },
    Response,
    Headers,
    URL,
    setTimeout,
    clearTimeout,
  };
  runInNewContext(SOURCE, context);

  return {
    fetchSpy,
    async install() {
      let done: Promise<unknown> = Promise.resolve();
      handlers.install({ waitUntil: (p: Promise<unknown>) => (done = p) });
      await done;
    },
    async open(path: string): Promise<Response> {
      let answer: Promise<Response> | undefined;
      const request = new Request(`https://ardoise.test${path}`);
      // Node's Request refuses mode "navigate"; the worker only reads it.
      Object.defineProperty(request, "mode", { value: "navigate" });
      handlers.fetch({ request, respondWith: (r) => (answer = r) } as FetchEvent);
      return answer!;
    },
  };
}

const page = (text: string, status = 200) =>
  new Response(text, { status, headers: { "Content-Type": "text/html" } });

describe("the service worker's page loads", () => {
  it("fills its cache from the server, never the browser's stored copy (decision 0025)", async () => {
    const sw = worker(async () => page("app v2"));
    await sw.install();
    expect(sw.fetchSpy.mock.calls[0][0].cache).toBe("reload");
  });

  it("opens the server's page when the server answers", async () => {
    let up = false;
    const sw = worker(async () => page(up ? "app v2" : "app v1"));
    await sw.install();
    up = true;
    expect(await (await sw.open("/students")).text()).toBe("app v2");
  });

  it("opens the stored app when the server is restarting (5xx), not the platform's error page", async () => {
    let restarting = false;
    const sw = worker(async () => (restarting ? page("<h1>502 Bad Gateway</h1>", 502) : page("app")));
    await sw.install();
    restarting = true;
    const response = await sw.open("/");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("app");
  });

  it("opens the stored app with no network at all", async () => {
    let offline = false;
    const sw = worker(async () => {
      if (offline) throw new TypeError("Failed to fetch");
      return page("app");
    });
    await sw.install();
    offline = true;
    expect(await (await sw.open("/tasks")).text()).toBe("app");
  });

  it("passes a 4xx on: only the server failing falls back", async () => {
    let gone = false;
    const sw = worker(async () => (gone ? page("not found", 404) : page("app")));
    await sw.install();
    gone = true;
    expect((await sw.open("/x")).status).toBe(404);
  });
});
