import { createHash } from "node:crypto";

export const SERVICE_WORKER_FILE = "sw.js";
export const CACHE_PREFIX = "emdy-";
export const NAVIGATION_TIMEOUT_MS = 4000;

export interface PrecacheEntry {
  url: string;
  source: string | Uint8Array;
}

export type BundleItem =
  | { type: "chunk"; code: string }
  | { type: "asset"; source: string | Uint8Array };

export function bundleEntries(bundle: Readonly<Record<string, BundleItem>>): PrecacheEntry[] {
  const entries: PrecacheEntry[] = [];
  for (const [fileName, item] of Object.entries(bundle)) {
    const source = item.type === "chunk" ? item.code : item.source;
    if (fileName === "index.html") entries.push({ url: "/", source });
    else if (fileName.startsWith("assets/") && !fileName.endsWith(".map"))
      entries.push({ url: `/${fileName}`, source });
  }
  return entries;
}

export function precacheUrls(entries: readonly PrecacheEntry[]): string[] {
  return [...new Set(entries.map((entry) => entry.url))].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
}

export function cacheVersion(entries: readonly PrecacheEntry[]): string {
  const digest = (source: string | Uint8Array) => createHash("sha256").update(source).digest("hex");
  const lines = entries.map((entry) => `${entry.url} ${digest(entry.source)}`).sort();
  return digest(lines.join("\n")).slice(0, 16);
}

export function cacheName(entries: readonly PrecacheEntry[]): string {
  return `${CACHE_PREFIX}${cacheVersion(entries)}`;
}

export function serviceWorkerSource(entries: readonly PrecacheEntry[]): string {
  return `const CACHE = ${JSON.stringify(cacheName(entries))};
const PREFIX = ${JSON.stringify(CACHE_PREFIX)};
const ROOT = "/";
const ASSETS = "/assets/";
const PRECACHE = ${JSON.stringify(precacheUrls(entries))};
const NAVIGATION_TIMEOUT = ${NAVIGATION_TIMEOUT_MS};

function sameOrigin(path) {
  return new URL(path, self.location.origin).href;
}

function fromCache(request) {
  return caches
    .keys()
    .then((keys) =>
      [CACHE, ...keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE)].reduce(
        (found, key) =>
          found.then((hit) => hit || caches.open(key).then((cache) => cache.match(request))),
        Promise.resolve(undefined),
      ),
    );
}

function store(key, response) {
  if (!response.ok || response.type !== "basic") return Promise.resolve();
  const copy = response.clone();
  return caches.open(CACHE).then((cache) => cache.put(key, copy));
}

function navigate(event) {
  const network = fetch(event.request);
  event.waitUntil(network.then((response) => store(ROOT, response)).catch(() => undefined));
  const cached = () => fromCache(ROOT).then((response) => response || network);
  const timeout = new Promise((resolve) => setTimeout(resolve, NAVIGATION_TIMEOUT));
  return Promise.race([network.catch(cached), timeout.then(cached)]);
}

function cacheFirst(event) {
  return fromCache(event.request).then(
    (hit) =>
      hit ||
      fetch(event.request).then((response) => {
        event.waitUntil(store(event.request, response));
        return response;
      }),
  );
}

function networkFirst(event) {
  return fetch(event.request).catch((error) =>
    fromCache(event.request).then((hit) => hit || Promise.reject(error)),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll(
          PRECACHE.map(
            (path) =>
              new Request(sameOrigin(path), {
                cache: path.startsWith(ASSETS) ? "default" : "no-cache",
              }),
          ),
        ),
      ),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(PREFIX) && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    if (url.pathname === ROOT) event.respondWith(navigate(event));
    return;
  }
  event.respondWith(url.pathname.startsWith(ASSETS) ? cacheFirst(event) : networkFirst(event));
});
`;
}
