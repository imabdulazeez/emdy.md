import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite-plus";
import { GENERATED_ICONS, MANIFEST_FILE, webManifestSource } from "./manifest";
import { decodePng, encodePng, resizeImage } from "./png";
import {
  bundleEntries,
  SERVICE_WORKER_FILE,
  serviceWorkerSource,
  type PrecacheEntry,
} from "./service-worker";

export const ICON_SOURCE = "desktop/resources/icon.png";
export const PRECACHED_PUBLIC_FILES = ["favicon.ico", "logo.svg", "apple-touch-icon.png"] as const;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

export function pwaFiles(iconSource: Uint8Array): Map<string, string | Uint8Array> {
  const icon = decodePng(iconSource);
  const files = new Map<string, string | Uint8Array>([[MANIFEST_FILE, webManifestSource()]]);
  for (const { fileName, size } of GENERATED_ICONS)
    files.set(fileName, encodePng(resizeImage(icon, size, size)));
  return files;
}

export function contentTypeOf(fileName: string): string {
  const extension = fileName.slice(fileName.lastIndexOf("."));
  return CONTENT_TYPES[extension] ?? "application/octet-stream";
}

export function pwaPlugin(): Plugin {
  let root = process.cwd();
  let publicDir = resolve(root, "public");
  let generated: Map<string, string | Uint8Array> | undefined;
  const files = () => (generated ??= pwaFiles(readFileSync(resolve(root, ICON_SOURCE))));

  return {
    name: "emdy-pwa",
    configResolved(config) {
      root = config.root;
      publicDir = config.publicDir;
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const name = request.url?.split("?")[0].slice(1) ?? "";
        const file = name ? files().get(name) : undefined;
        if (file === undefined) {
          next();
          return;
        }
        response.setHeader("Content-Type", contentTypeOf(name));
        response.end(file);
      });
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        if (bundle["index.html"]?.type !== "asset") {
          this.error("index.html is missing from the bundle, so sw.js cannot precache it");
        }
        const entries: PrecacheEntry[] = bundleEntries(bundle);
        for (const [fileName, source] of files()) {
          this.emitFile({ type: "asset", fileName, source });
          entries.push({ url: `/${fileName}`, source });
        }
        for (const fileName of PRECACHED_PUBLIC_FILES)
          entries.push({ url: `/${fileName}`, source: readFileSync(join(publicDir, fileName)) });
        this.emitFile({
          type: "asset",
          fileName: SERVICE_WORKER_FILE,
          source: serviceWorkerSource(entries),
        });
      },
    },
  };
}
