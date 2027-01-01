import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  isInMemoryImageSource,
  isRemoteImageSource,
  resolveImageSource,
  setImageResolver,
} from "./image-source";

afterEach(() => setImageResolver(null));

describe("isRemoteImageSource", () => {
  it("accepts absolute http and https urls only", () => {
    expect(isRemoteImageSource("https://img.test/a.png")).toBe(true);
    expect(isRemoteImageSource("HTTP://img.test/a.png")).toBe(true);
    for (const src of ["//img.test/a.png", "https:///a.png", "https:/a.png", "/a.png", "a.png"]) {
      expect(isRemoteImageSource(src)).toBe(false);
    }
  });
});

describe("isInMemoryImageSource", () => {
  it("accepts data images and blob urls only", () => {
    expect(isInMemoryImageSource("data:image/png;base64,AA")).toBe(true);
    expect(isInMemoryImageSource("blob:https://emdy.md/1234")).toBe(true);
    expect(isInMemoryImageSource("data:text/html,hi")).toBe(false);
    expect(isInMemoryImageSource("images/a.png")).toBe(false);
  });
});

describe("resolveImageSource", () => {
  it("passes remote and in-memory images through", () => {
    for (const src of ["https://img.test/a.png", "data:image/png;base64,AA", "blob:x"]) {
      expect(resolveImageSource(src)).toBe(src);
    }
    expect(resolveImageSource("  https://img.test/a.png ")).toBe("https://img.test/a.png");
  });

  it("never turns a path into a request against the app origin", () => {
    for (const src of ["images/a.png", "./x.png", "../up.png", "/logo.svg", "//host/a.png", ""]) {
      expect(resolveImageSource(src)).toBeNull();
    }
  });

  it("asks the installed resolver for anything else", () => {
    const resolve = vi.fn((src: string) => (src === "images/a.png" ? "blob:local-a" : null));
    setImageResolver(resolve);
    expect(resolveImageSource("images/a.png")).toBe("blob:local-a");
    expect(resolveImageSource("images/b.png")).toBeNull();
    expect(resolve).toHaveBeenCalledWith("images/a.png");
    resolve.mockClear();
    resolveImageSource("https://img.test/a.png");
    expect(resolve).not.toHaveBeenCalled();
  });

  it("refuses a resolver answer that would still use the network", () => {
    setImageResolver(() => "/images/a.png");
    expect(resolveImageSource("images/a.png")).toBeNull();
    setImageResolver(() => "https://img.test/a.png");
    expect(resolveImageSource("images/a.png")).toBeNull();
    setImageResolver(() => "data:image/png;base64,AA");
    expect(resolveImageSource("images/a.png")).toBe("data:image/png;base64,AA");
  });

  it("stops resolving once the resolver is removed", () => {
    setImageResolver(() => "blob:local");
    setImageResolver(null);
    expect(resolveImageSource("images/a.png")).toBeNull();
  });
});
