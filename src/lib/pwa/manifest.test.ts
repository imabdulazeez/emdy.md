import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_THEME } from "../themes/palettes";
import {
  APP_DESCRIPTION,
  GENERATED_ICONS,
  MANIFEST_FILE,
  webManifest,
  webManifestSource,
} from "./manifest";

const page = new DOMParser().parseFromString(
  readFileSync(resolve(process.cwd(), "index.html"), "utf8"),
  "text/html",
);

describe("webManifest", () => {
  const manifest = webManifest();

  it("installs the app at the root as a standalone window", () => {
    expect(manifest).toMatchObject({
      id: "/",
      name: "emdy",
      short_name: "emdy",
      start_url: "/",
      scope: "/",
      display: "standalone",
    });
  });

  it("takes its colours from the Paper canvas rather than a copied value", () => {
    expect(manifest.background_color).toBe(DEFAULT_THEME.light.canvas);
    expect(manifest.theme_color).toBe(DEFAULT_THEME.light.canvas);
  });

  it("uses the same description as the page", () => {
    expect(manifest.description).toBe(APP_DESCRIPTION);
    expect(page.head.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(
      APP_DESCRIPTION,
    );
  });

  it("lists the scalable logo, the generated launcher sizes, and the touch icon", () => {
    expect(manifest.icons.map((icon) => [icon.src, icon.sizes, icon.type])).toEqual([
      ["/logo.svg", "any", "image/svg+xml"],
      ["/icon-192.png", "192x192", "image/png"],
      ["/icon-512.png", "512x512", "image/png"],
      ["/apple-touch-icon.png", "180x180", "image/png"],
    ]);
    const generated = new Set<string>(GENERATED_ICONS.map(({ fileName }) => `/${fileName}`));
    for (const icon of manifest.icons) {
      if (generated.has(icon.src)) continue;
      expect(existsSync(resolve(process.cwd(), "public", icon.src.slice(1)))).toBe(true);
    }
  });

  it("points only at same-origin paths", () => {
    expect(JSON.stringify(manifest)).not.toMatch(/https?:/);
  });
});

describe("webManifestSource", () => {
  it("serializes the manifest as JSON that the page links to", () => {
    expect(JSON.parse(webManifestSource())).toEqual(webManifest());
    expect(page.head.querySelector('link[rel="manifest"]')?.getAttribute("href")).toBe(
      `/${MANIFEST_FILE}`,
    );
  });
});
