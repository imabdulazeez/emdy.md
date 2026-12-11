import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { MANIFEST_FILE, webManifestSource } from "./manifest";
import { contentTypeOf, ICON_SOURCE, PRECACHED_PUBLIC_FILES, pwaFiles, pwaPlugin } from "./plugin";
import { decodePng } from "./png";
import { cacheName, SERVICE_WORKER_FILE } from "./service-worker";

type Emitted = { type: "asset"; fileName: string; source: string | Uint8Array };
type Handler = (
  this: { emitFile: (file: Emitted) => void; error: (message: string) => never },
  options: unknown,
  bundle: Record<string, unknown>,
) => void;

const root = process.cwd();
const iconSource = new Uint8Array(readFileSync(resolve(root, ICON_SOURCE)));
const files = pwaFiles(iconSource);

function build(bundle: Record<string, unknown>): Map<string, string | Uint8Array> {
  const plugin = pwaPlugin();
  (plugin.configResolved as (config: unknown) => void)({
    root,
    publicDir: resolve(root, "public"),
  });
  const { order, handler } = plugin.generateBundle as unknown as {
    order: string;
    handler: Handler;
  };
  expect(order).toBe("post");
  const emitted = new Map<string, string | Uint8Array>();
  handler.call(
    {
      emitFile: (file) => emitted.set(file.fileName, file.source),
      error: (message: string): never => {
        throw new Error(message);
      },
    },
    {},
    bundle,
  );
  return emitted;
}

const BUNDLE = {
  "index.html": { type: "asset", source: "<html></html>" },
  "assets/index-a1.js": { type: "chunk", code: "main()" },
  "assets/render.worker-b2.js": { type: "chunk", code: "worker()" },
  "assets/index-c3.css": { type: "asset", source: "body{}" },
};

describe("pwaFiles", () => {
  it("writes the manifest and the launcher icons from the desktop icon", () => {
    expect([...files.keys()]).toEqual([MANIFEST_FILE, "icon-192.png", "icon-512.png"]);
    expect(files.get(MANIFEST_FILE)).toBe(webManifestSource());
    for (const size of [192, 512]) {
      const icon = decodePng(files.get(`icon-${size}.png`) as Uint8Array);
      expect([icon.width, icon.height]).toEqual([size, size]);
    }
  });

  it("generates the same icon bytes on every build", () => {
    expect(pwaFiles(iconSource).get("icon-512.png")).toEqual(files.get("icon-512.png"));
  });
});

describe("contentTypeOf", () => {
  it("serves the manifest and icons with their media types", () => {
    expect(contentTypeOf(MANIFEST_FILE)).toBe("application/manifest+json");
    expect(contentTypeOf("icon-192.png")).toBe("image/png");
    expect(contentTypeOf("other.bin")).toBe("application/octet-stream");
  });
});

describe("pwaPlugin", () => {
  it("emits the manifest, the icons, and a service worker that precaches the build", () => {
    const emitted = build(BUNDLE);
    expect([...emitted.keys()]).toEqual([...files.keys(), SERVICE_WORKER_FILE]);
    const worker = emitted.get(SERVICE_WORKER_FILE) as string;
    for (const path of [
      "/",
      "/assets/index-a1.js",
      "/assets/render.worker-b2.js",
      "/assets/index-c3.css",
      `/${MANIFEST_FILE}`,
      "/icon-192.png",
      "/icon-512.png",
      ...PRECACHED_PUBLIC_FILES.map((name) => `/${name}`),
    ])
      expect(worker).toContain(JSON.stringify(path));
    expect(worker).not.toContain("og-image");
  });

  it("versions the cache by the precached content", () => {
    const first = build(BUNDLE).get(SERVICE_WORKER_FILE) as string;
    const again = build(BUNDLE).get(SERVICE_WORKER_FILE) as string;
    const changed = build({
      ...BUNDLE,
      "index.html": { type: "asset", source: "<html>new</html>" },
    }).get(SERVICE_WORKER_FILE) as string;
    expect(again).toBe(first);
    const name = (source: string) => /const CACHE = "([^"]+)"/.exec(source)![1];
    expect(name(changed)).not.toBe(name(first));
    expect(name(first)).toBe(
      cacheName([
        { url: "/", source: "<html></html>" },
        { url: "/assets/index-a1.js", source: "main()" },
        { url: "/assets/render.worker-b2.js", source: "worker()" },
        { url: "/assets/index-c3.css", source: "body{}" },
        ...[...files].map(([fileName, source]) => ({ url: `/${fileName}`, source })),
        ...PRECACHED_PUBLIC_FILES.map((fileName) => ({
          url: `/${fileName}`,
          source: readFileSync(resolve(root, "public", fileName)),
        })),
      ]),
    );
  });

  it("fails the build when there is no page to precache", () => {
    expect(() => build({ "assets/index-a1.js": BUNDLE["assets/index-a1.js"] })).toThrow(
      /index\.html/,
    );
  });

  it("serves the manifest and icons from the dev server and passes everything else on", () => {
    const plugin = pwaPlugin();
    let middleware: (request: { url?: string }, response: unknown, next: () => void) => void = () =>
      undefined;
    (plugin.configureServer as (server: unknown) => void)({
      middlewares: { use: (handler: typeof middleware) => (middleware = handler) },
    });
    const response = { setHeader: vi.fn(), end: vi.fn() };
    const next = vi.fn();
    middleware({ url: `/${MANIFEST_FILE}` }, response, next);
    expect(response.setHeader).toHaveBeenCalledWith("Content-Type", "application/manifest+json");
    expect(response.end).toHaveBeenCalledWith(webManifestSource());
    middleware({ url: "/src/index.tsx" }, response, next);
    middleware({ url: `/${SERVICE_WORKER_FILE}` }, response, next);
    expect(next).toHaveBeenCalledTimes(2);
    expect(response.end).toHaveBeenCalledOnce();
  });
});
