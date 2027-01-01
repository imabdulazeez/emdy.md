import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vite-plus/test";
import { unzipMarkdownFiles, zipMarkdownFiles } from "./markdown-zip";

describe("zipMarkdownFiles", () => {
  it("stores every file under its name with its exact text", () => {
    const bytes = zipMarkdownFiles([
      { name: "Welcome to emdy.md", text: "# Welcome\n" },
      { name: "Résumé — 2026 ☕.md", text: "Ünïcode body 🌱" },
      { name: "Empty.md", text: "" },
    ]);
    const entries = unzipSync(bytes);
    expect(Object.keys(entries)).toEqual(["Welcome to emdy.md", "Résumé — 2026 ☕.md", "Empty.md"]);
    expect(strFromU8(entries["Welcome to emdy.md"])).toBe("# Welcome\n");
    expect(strFromU8(entries["Résumé — 2026 ☕.md"])).toBe("Ünïcode body 🌱");
    expect(strFromU8(entries["Empty.md"])).toBe("");
  });

  it("accepts modified dates the zip format cannot hold", () => {
    const bytes = zipMarkdownFiles([
      { name: "Old.md", text: "old", modified: 1 },
      { name: "Now.md", text: "now", modified: new Date(2026, 4, 1).getTime() },
      { name: "Odd.md", text: "odd", modified: Number.NaN },
    ]);
    expect(Object.keys(unzipSync(bytes))).toEqual(["Old.md", "Now.md", "Odd.md"]);
  });

  it("produces an empty but valid zip for an empty library", () => {
    expect(unzipSync(zipMarkdownFiles([]))).toEqual({});
  });
});

describe("unzipMarkdownFiles", () => {
  it("reads Markdown entries back and leaves out everything else", () => {
    const bytes = zipSync({
      "Plans.md": strToU8("\uFEFF# Plans"),
      "notes/Ideas.markdown": strToU8("ideas"),
      "notes/": new Uint8Array(),
      "photo.png": new Uint8Array([1, 2, 3]),
      ".emdy/index.json": strToU8("{}"),
      ".hidden.md": strToU8("hidden"),
      "__MACOSX/._Plans.md": strToU8("resource fork"),
    });
    expect(unzipMarkdownFiles(bytes)).toEqual([
      { name: "Plans.md", text: "# Plans" },
      { name: "notes/Ideas.markdown", text: "ideas" },
    ]);
  });

  it("round-trips what it zipped", () => {
    const files = [
      { name: "Café ☕.md", text: "a\nb" },
      { name: "Second.md", text: "two" },
    ];
    expect(unzipMarkdownFiles(zipMarkdownFiles(files))).toEqual(files);
  });

  it("throws on bytes that are not a zip", () => {
    expect(() => unzipMarkdownFiles(strToU8("not a zip"))).toThrow();
  });
});
