import { browserChromeColors } from "../themes/first-paint";

export const MANIFEST_FILE = "manifest.webmanifest";

export const APP_DESCRIPTION =
  "A free, fast, private Markdown editor that runs entirely in your browser. No account, no uploads: your documents stay on your device as plain .md files.";

export const GENERATED_ICONS = [
  { fileName: "icon-192.png", size: 192 },
  { fileName: "icon-512.png", size: 512 },
] as const;

export interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose: "any";
}

export interface WebManifest {
  id: string;
  name: string;
  short_name: string;
  description: string;
  lang: string;
  dir: "ltr";
  start_url: string;
  scope: string;
  display: "standalone";
  background_color: string;
  theme_color: string;
  categories: string[];
  icons: ManifestIcon[];
}

export function webManifest(): WebManifest {
  const canvas = browserChromeColors().light;
  return {
    id: "/",
    name: "emdy",
    short_name: "emdy",
    description: APP_DESCRIPTION,
    lang: "en",
    dir: "ltr",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: canvas,
    theme_color: canvas,
    categories: ["productivity", "utilities"],
    icons: [
      { src: "/logo.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      ...GENERATED_ICONS.map(({ fileName, size }) => ({
        src: `/${fileName}`,
        sizes: `${size}x${size}`,
        type: "image/png",
        purpose: "any" as const,
      })),
      { src: "/apple-touch-icon.png", sizes: "180x180", type: "image/png", purpose: "any" },
    ],
  };
}

export function webManifestSource(): string {
  return `${JSON.stringify(webManifest(), null, 2)}\n`;
}
