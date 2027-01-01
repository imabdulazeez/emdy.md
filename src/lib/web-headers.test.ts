import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { contentSecurityPolicy } from "../../desktop/html";
import { injectFirstPaintThemes } from "./themes/first-paint";
import {
  DENIED_FEATURES,
  HEADERS_FILE,
  permissionsPolicy,
  WEB_ONLY_DIRECTIVES,
  webContentSecurityPolicy,
  webHeaders,
  webHeadersPlugin,
} from "./web-headers";

const builtHtml = injectFirstPaintThemes(
  readFileSync(resolve(process.cwd(), "index.html"), "utf8"),
);
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("base64");
const firstPaintScript = /<script>([\s\S]*?)<\/script>/.exec(builtHtml)![1];

function directives(policy: string): string[] {
  return policy.split(";").map((directive) => directive.trim());
}

describe("webContentSecurityPolicy", () => {
  const policy = webContentSecurityPolicy(builtHtml);

  it("allows the first-paint script with the palettes injected by its hash", () => {
    expect(firstPaintScript).not.toContain("__EMDY_THEMES__");
    expect(directives(policy)).toContain(`script-src 'self' 'sha256-${sha(firstPaintScript)}'`);
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });

  it("matches the desktop policy and adds only the web directives", () => {
    const desktop = contentSecurityPolicy([sha(firstPaintScript)]);
    expect(policy).toBe(`${desktop}; ${WEB_ONLY_DIRECTIVES.join("; ")}`);
    expect(directives(policy)).toContain("frame-ancestors 'none'");
    expect(directives(policy)).toContain("manifest-src 'self'");
    expect(directives(policy)).toContain("worker-src 'self' blob:");
  });

  it("still lets documents embed remote and inline images", () => {
    expect(directives(policy)).toContain("img-src 'self' data: blob: https: http:");
  });

  it("does not hash the structured data block", () => {
    expect(policy.match(/'sha256-/g)).toHaveLength(1);
  });
});

describe("permissionsPolicy", () => {
  it("denies every listed device feature and leaves the clipboard alone", () => {
    const policy = permissionsPolicy();
    for (const feature of ["camera", "microphone", "geolocation", "payment", "usb"]) {
      expect(DENIED_FEATURES).toContain(feature);
      expect(policy).toContain(`${feature}=()`);
    }
    expect(policy).not.toMatch(/clipboard|fullscreen/);
    expect(policy.split(", ")).toHaveLength(DENIED_FEATURES.length);
  });
});

describe("webHeaders", () => {
  it("writes the security headers for every path and the asset cache rule", () => {
    const headers = webHeaders(builtHtml);
    expect(headers.startsWith("/*\n")).toBe(true);
    expect(headers).toContain(
      `  Content-Security-Policy: ${webContentSecurityPolicy(builtHtml)}\n`,
    );
    expect(headers).toContain("  Referrer-Policy: no-referrer\n");
    expect(headers).toContain("  X-Content-Type-Options: nosniff\n");
    expect(headers).toContain("  X-Frame-Options: DENY\n");
    expect(headers).toContain(`  Permissions-Policy: ${permissionsPolicy()}\n`);
    expect(headers).toContain("/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n");
  });

  it("makes the service worker and manifest revalidate", () => {
    const headers = webHeaders(builtHtml);
    expect(headers).toContain("\n/sw.js\n  Cache-Control: no-cache\n");
    expect(headers).toContain(
      "\n/manifest.webmanifest\n  Content-Type: application/manifest+json; charset=utf-8\n  Cache-Control: no-cache\n",
    );
  });
});

describe("webHeadersPlugin", () => {
  type Handler = (
    this: { emitFile: ReturnType<typeof vi.fn>; error: (message: string) => never },
    options: unknown,
    bundle: Record<string, unknown>,
  ) => void;

  const plugin = webHeadersPlugin();
  const { order, handler } = plugin.generateBundle as unknown as {
    order: string;
    handler: Handler;
  };

  function run(bundle: Record<string, unknown>) {
    const context = {
      emitFile: vi.fn(),
      error: (message: string): never => {
        throw new Error(message);
      },
    };
    handler.call(context, {}, bundle);
    return context.emitFile;
  }

  it("runs only for builds, after the page is written", () => {
    expect(plugin.apply).toBe("build");
    expect(order).toBe("post");
  });

  it("emits _headers hashed from the built page", () => {
    const emitFile = run({ "index.html": { type: "asset", source: builtHtml } });
    expect(emitFile).toHaveBeenCalledWith({
      type: "asset",
      fileName: HEADERS_FILE,
      source: webHeaders(builtHtml),
    });
  });

  it("decodes a page emitted as bytes", () => {
    const emitFile = run({
      "index.html": { type: "asset", source: new TextEncoder().encode(builtHtml) },
    });
    expect(emitFile.mock.calls[0][0].source).toBe(webHeaders(builtHtml));
  });

  it("fails the build when there is no page to hash", () => {
    expect(() => run({})).toThrow(/index\.html/);
  });
});
