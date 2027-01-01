import type { Plugin } from "vite-plus";
import { contentSecurityPolicy, inlineScriptHashes } from "../../desktop/html";
import { MANIFEST_FILE } from "./pwa/manifest";
import { SERVICE_WORKER_FILE } from "./pwa/service-worker";

export const HEADERS_FILE = "_headers";

export const WEB_ONLY_DIRECTIVES = ["frame-ancestors 'none'", "manifest-src 'self'"] as const;

export const DENIED_FEATURES = [
  "accelerometer",
  "bluetooth",
  "browsing-topics",
  "camera",
  "display-capture",
  "geolocation",
  "gyroscope",
  "hid",
  "magnetometer",
  "microphone",
  "midi",
  "payment",
  "publickey-credentials-get",
  "serial",
  "usb",
  "xr-spatial-tracking",
] as const;

export const IMMUTABLE_ASSETS = "public, max-age=31536000, immutable";
export const REVALIDATE = "no-cache";

export function webContentSecurityPolicy(html: string): string {
  return contentSecurityPolicy(inlineScriptHashes(html), WEB_ONLY_DIRECTIVES);
}

export function permissionsPolicy(): string {
  return DENIED_FEATURES.map((feature) => `${feature}=()`).join(", ");
}

export function webHeaders(html: string): string {
  return [
    "/*",
    `  Content-Security-Policy: ${webContentSecurityPolicy(html)}`,
    "  Referrer-Policy: no-referrer",
    "  X-Content-Type-Options: nosniff",
    "  X-Frame-Options: DENY",
    `  Permissions-Policy: ${permissionsPolicy()}`,
    "",
    "/assets/*",
    `  Cache-Control: ${IMMUTABLE_ASSETS}`,
    "",
    `/${SERVICE_WORKER_FILE}`,
    `  Cache-Control: ${REVALIDATE}`,
    "",
    `/${MANIFEST_FILE}`,
    "  Content-Type: application/manifest+json; charset=utf-8",
    `  Cache-Control: ${REVALIDATE}`,
    "",
  ].join("\n");
}

export function webHeadersPlugin(): Plugin {
  return {
    name: "emdy-web-headers",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const page = bundle["index.html"];
        if (page?.type !== "asset") {
          this.error("index.html is missing from the bundle, so _headers cannot hash its scripts");
        }
        const html =
          typeof page.source === "string" ? page.source : new TextDecoder().decode(page.source);
        this.emitFile({ type: "asset", fileName: HEADERS_FILE, source: webHeaders(html) });
      },
    },
  };
}
