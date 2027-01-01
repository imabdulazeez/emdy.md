import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  bundleEntries,
  CACHE_PREFIX,
  cacheName,
  cacheVersion,
  NAVIGATION_TIMEOUT_MS,
  precacheUrls,
  serviceWorkerSource,
  type PrecacheEntry,
} from "./service-worker";

const ORIGIN = "https://emdy.md";

type RequestLike = { url: string; method?: string; mode?: string; cache?: string };
type Input = string | RequestLike;

const keyOf = (input: Input) => new URL(typeof input === "string" ? input : input.url, ORIGIN).href;

function basic(body: string, status = 200): Response {
  const response = new Response(body, { status });
  Object.defineProperty(response, "type", { value: "basic" });
  return response;
}

class FakeCache {
  readonly entries = new Map<string, Response>();
  constructor(private readonly network: (input: Input) => Promise<Response>) {}
  async match(input: Input) {
    return this.entries.get(keyOf(input))?.clone();
  }
  async put(input: Input, response: Response) {
    this.entries.set(keyOf(input), response);
  }
  async addAll(requests: RequestLike[]) {
    for (const request of requests) {
      const response = await this.network(request);
      if (!response.ok) throw new TypeError(`Failed to cache ${request.url}`);
      this.entries.set(keyOf(request), response);
    }
  }
}

class FakeCacheStorage {
  readonly stores = new Map<string, FakeCache>();
  constructor(private readonly network: (input: Input) => Promise<Response>) {}
  async open(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new FakeCache(this.network));
    return this.stores.get(name)!;
  }
  async keys() {
    return [...this.stores.keys()];
  }
  async delete(name: string) {
    return this.stores.delete(name);
  }
}

const ENTRIES: PrecacheEntry[] = [
  { url: "/", source: "<html>v1</html>" },
  { url: "/assets/index-abc.js", source: "app()" },
  { url: "/assets/render.worker-def.js", source: "worker()" },
  { url: "/logo.svg", source: "<svg/>" },
  { url: "/manifest.webmanifest", source: "{}" },
];

function serviceWorker(entries: PrecacheEntry[] = ENTRIES) {
  const listeners = new Map<string, (event: unknown) => void>();
  const timers: (() => void)[] = [];
  const network = vi.fn<(input: Input) => Promise<Response>>(async (input) =>
    basic(`network ${keyOf(input)}`),
  );
  const fetch = (input: Input) => network(input);
  const caches = new FakeCacheStorage(fetch);
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
  };
  runInNewContext(serviceWorkerSource(entries), {
    self,
    caches,
    fetch,
    Request: class {
      readonly url: string;
      readonly cache: string;
      constructor(url: string, init: { cache: string }) {
        this.url = url;
        this.cache = init.cache;
      }
    },
    URL,
    setTimeout: (callback: () => void) => timers.push(callback),
  });

  function lifecycle(type: "install" | "activate") {
    const pending: Promise<unknown>[] = [];
    listeners.get(type)!({ waitUntil: (promise: Promise<unknown>) => pending.push(promise) });
    return Promise.all(pending);
  }

  function request(path: string, init: Omit<RequestLike, "url"> = {}) {
    const pending: Promise<unknown>[] = [];
    let response: Promise<Response> | undefined;
    listeners.get("fetch")!({
      request: { method: "GET", mode: "cors", ...init, url: new URL(path, ORIGIN).href },
      respondWith: (promise: Promise<Response>) => {
        response = Promise.resolve(promise);
      },
      waitUntil: (promise: Promise<unknown>) => pending.push(Promise.resolve(promise)),
    });
    return { response, settled: () => Promise.all(pending) };
  }

  const current = () => caches.open(cacheName(entries));
  return { self, caches, network, timers, lifecycle, request, current };
}

describe("bundleEntries", () => {
  it("precaches the page and every emitted asset, including lazy chunks and workers", () => {
    const bundle = {
      "index.html": { type: "asset" as const, source: "<html></html>" },
      "assets/index-a1.js": { type: "chunk" as const, code: "main()" },
      "assets/render.worker-b2.js": { type: "chunk" as const, code: "worker()" },
      "assets/docx-c3.js": { type: "chunk" as const, code: "docx()" },
      "assets/lucide-registry-d4.js": { type: "chunk" as const, code: "icons()" },
      "assets/index-e5.css": { type: "asset" as const, source: new Uint8Array([1, 2]) },
      "assets/index-a1.js.map": { type: "asset" as const, source: "{}" },
      _headers: { type: "asset" as const, source: "/*" },
      "robots.txt": { type: "asset" as const, source: "" },
    };
    const entries = bundleEntries(bundle);
    expect(precacheUrls(entries)).toEqual([
      "/",
      "/assets/docx-c3.js",
      "/assets/index-a1.js",
      "/assets/index-e5.css",
      "/assets/lucide-registry-d4.js",
      "/assets/render.worker-b2.js",
    ]);
    expect(entries.find((entry) => entry.url === "/assets/docx-c3.js")?.source).toBe("docx()");
  });
});

describe("cacheVersion", () => {
  it("is stable for the same files in any order", () => {
    expect(cacheVersion(ENTRIES)).toBe(cacheVersion([...ENTRIES].reverse()));
    expect(cacheVersion(ENTRIES)).toMatch(/^[0-9a-f]{16}$/);
    expect(cacheName(ENTRIES)).toBe(`${CACHE_PREFIX}${cacheVersion(ENTRIES)}`);
  });

  it("changes when a file is added or its content changes", () => {
    const edited = ENTRIES.map((entry) =>
      entry.url === "/" ? { ...entry, source: "<html>v2</html>" } : entry,
    );
    expect(cacheVersion(edited)).not.toBe(cacheVersion(ENTRIES));
    const added = [...ENTRIES, { url: "/assets/new-x.js", source: "x" }];
    expect(cacheVersion(added)).not.toBe(cacheVersion(ENTRIES));
  });
});

describe("serviceWorkerSource", () => {
  it("names the versioned cache and lists only same-origin paths", () => {
    const source = serviceWorkerSource(ENTRIES);
    expect(source).toContain(JSON.stringify(cacheName(ENTRIES)));
    expect(source).toContain(JSON.stringify(precacheUrls(ENTRIES)));
    expect(source).not.toMatch(/https?:\/\//);
  });

  it("precaches every path on install, revalidating unhashed files, and waits for older tabs to close", async () => {
    const worker = serviceWorker();
    await worker.lifecycle("install");
    const requested = worker.network.mock.calls.map(([input]) => input as RequestLike);
    expect(requested.map((request) => [request.url, request.cache])).toEqual([
      [`${ORIGIN}/`, "no-cache"],
      [`${ORIGIN}/assets/index-abc.js`, "default"],
      [`${ORIGIN}/assets/render.worker-def.js`, "default"],
      [`${ORIGIN}/logo.svg`, "no-cache"],
      [`${ORIGIN}/manifest.webmanifest`, "no-cache"],
    ]);
    expect([...(await worker.current()).entries.keys()]).toHaveLength(ENTRIES.length);
    expect(worker.self.skipWaiting).not.toHaveBeenCalled();
  });

  it("deletes only the app's older caches on activate and takes control", async () => {
    const worker = serviceWorker();
    await worker.caches.open(`${CACHE_PREFIX}0000000000000000`);
    await worker.caches.open("someone-else");
    await worker.lifecycle("install");
    await worker.lifecycle("activate");
    expect(await worker.caches.keys()).toEqual(["someone-else", cacheName(ENTRIES)]);
    expect(worker.self.clients.claim).toHaveBeenCalledOnce();
  });

  it("lets cross-origin requests pass straight through", () => {
    const worker = serviceWorker();
    expect(worker.request("https://images.example.com/photo.png").response).toBeUndefined();
    expect(worker.request("https://example.com/", { mode: "navigate" }).response).toBeUndefined();
    expect(worker.network).not.toHaveBeenCalled();
  });

  it("lets requests other than GET pass straight through", () => {
    const worker = serviceWorker();
    for (const method of ["POST", "PUT", "HEAD"])
      expect(worker.request("/assets/index-abc.js", { method }).response).toBeUndefined();
    expect(worker.network).not.toHaveBeenCalled();
  });

  it("leaves navigations to other paths to the browser", () => {
    const worker = serviceWorker();
    expect(worker.request("/robots.txt", { mode: "navigate" }).response).toBeUndefined();
  });

  it("serves the root page from the network and keeps a copy for offline use", async () => {
    const worker = serviceWorker();
    await worker.lifecycle("install");
    worker.network.mockImplementation(async () => basic("<html>v2</html>"));
    const { response, settled } = worker.request("/", { mode: "navigate" });
    expect(await (await response)!.text()).toBe("<html>v2</html>");
    await settled();
    const stored = await (await worker.current()).match("/");
    expect(await stored!.text()).toBe("<html>v2</html>");
  });

  it("falls back to the cached page when the network is unreachable", async () => {
    const worker = serviceWorker();
    await worker.lifecycle("install");
    worker.network.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    const { response } = worker.request("/", { mode: "navigate" });
    expect(await (await response)!.text()).toBe(`network ${ORIGIN}/`);
  });

  it("uses the cached page when the network stalls, then stores the late response", async () => {
    const worker = serviceWorker();
    await worker.lifecycle("install");
    let respond: (response: Response) => void = () => undefined;
    worker.network.mockImplementation(
      () => new Promise<Response>((resolve) => (respond = resolve)),
    );
    const { response, settled } = worker.request("/", { mode: "navigate" });
    expect(worker.timers).toHaveLength(1);
    worker.timers[0]();
    expect(await (await response)!.text()).toBe(`network ${ORIGIN}/`);
    respond(basic("<html>late</html>"));
    await settled();
    expect(await (await (await worker.current()).match("/"))!.text()).toBe("<html>late</html>");
    expect(NAVIGATION_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it("fails the navigation offline when nothing has been cached", async () => {
    const worker = serviceWorker();
    worker.network.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(worker.request("/", { mode: "navigate" }).response).rejects.toThrow(
      "Failed to fetch",
    );
  });

  it("does not keep an error page in place of the cached page", async () => {
    const worker = serviceWorker();
    await worker.lifecycle("install");
    worker.network.mockImplementation(async () => basic("down", 503));
    const { response, settled } = worker.request("/", { mode: "navigate" });
    expect((await response)!.status).toBe(503);
    await settled();
    expect(await (await (await worker.current()).match("/"))!.text()).toBe(`network ${ORIGIN}/`);
  });

  it("serves hashed assets from the cache without touching the network", async () => {
    const worker = serviceWorker();
    await worker.lifecycle("install");
    worker.network.mockClear();
    const { response } = worker.request("/assets/render.worker-def.js");
    expect(await (await response)!.text()).toBe(`network ${ORIGIN}/assets/render.worker-def.js`);
    expect(worker.network).not.toHaveBeenCalled();
  });

  it("fetches and stores an asset missing from the cache", async () => {
    const worker = serviceWorker();
    await worker.lifecycle("install");
    worker.network.mockClear();
    const { response, settled } = worker.request("/assets/late-chunk.js");
    expect(await (await response)!.text()).toBe(`network ${ORIGIN}/assets/late-chunk.js`);
    await settled();
    expect(worker.network).toHaveBeenCalledOnce();
    expect((await worker.current()).entries.has(`${ORIGIN}/assets/late-chunk.js`)).toBe(true);
  });

  it("serves a newer build's precached assets offline while the older worker is still active", async () => {
    const worker = serviceWorker();
    await worker.lifecycle("install");
    await worker.lifecycle("activate");
    const waiting = await worker.caches.open(`${CACHE_PREFIX}ffffffffffffffff`);
    await waiting.put("/assets/docx-new.js", basic("docx v2"));
    const unrelated = await worker.caches.open("someone-else");
    await unrelated.put("/assets/foreign.js", basic("foreign"));
    worker.network.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await (await worker.request("/assets/docx-new.js").response)!.text()).toBe("docx v2");
    expect(await (await worker.request("/assets/index-abc.js").response)!.text()).toBe(
      `network ${ORIGIN}/assets/index-abc.js`,
    );
    await expect(worker.request("/assets/foreign.js").response).rejects.toThrow("Failed to fetch");
  });

  it("prefers its own cache over another build's copy of the same path", async () => {
    const worker = serviceWorker();
    const other = await worker.caches.open(`${CACHE_PREFIX}0000000000000000`);
    await other.put("/", basic("<html>old</html>"));
    await worker.lifecycle("install");
    worker.network.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    const { response } = worker.request("/", { mode: "navigate" });
    expect(await (await response)!.text()).toBe(`network ${ORIGIN}/`);
  });

  it("tries the network first for other same-origin files and falls back offline", async () => {
    const worker = serviceWorker();
    await worker.lifecycle("install");
    worker.network.mockImplementation(async () => basic("fresh logo"));
    expect(await (await worker.request("/logo.svg").response)!.text()).toBe("fresh logo");
    worker.network.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await (await worker.request("/logo.svg").response)!.text()).toBe(
      `network ${ORIGIN}/logo.svg`,
    );
    await expect(worker.request("/unknown.txt").response).rejects.toThrow("Failed to fetch");
  });
});
