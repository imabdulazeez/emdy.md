import { describe, expect, it } from "vite-plus/test";
import { isDocumentId } from "~/lib/route";
import {
  baseName,
  decodeMarkdown,
  IMPORT_ACCEPT,
  importKind,
  markdownDocuments,
  stripByteOrderMark,
} from "./markdown-files";

describe("importKind", () => {
  it("recognizes Markdown files by either extension, in any case", () => {
    expect(importKind("Notes.md")).toBe("markdown");
    expect(importKind("Notes.MARKDOWN")).toBe("markdown");
    expect(importKind("Notes.Md", "text/plain")).toBe("markdown");
  });

  it("treats JSON files and nameless blobs as emdy exports", () => {
    expect(importKind("emdy-2026-01-02.json")).toBe("archive");
    expect(importKind("export", "application/json")).toBe("archive");
    expect(importKind("")).toBe("archive");
  });

  it("rejects everything else", () => {
    expect(importKind("photo.png", "image/png")).toBeNull();
    expect(importKind("notes.txt")).toBeNull();
    expect(importKind(".md")).toBeNull();
  });

  it("lists every accepted type for the file picker", () => {
    expect(IMPORT_ACCEPT).toBe(".json,application/json,.md,.markdown,text/markdown");
  });
});

describe("decoding", () => {
  it("decodes UTF-8 and drops a byte order mark", () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("# Café ☕")]);
    expect(decodeMarkdown(bytes)).toBe("# Café ☕");
    expect(stripByteOrderMark("\uFEFF# Title")).toBe("# Title");
    expect(stripByteOrderMark("# Title\uFEFF")).toBe("# Title\uFEFF");
  });

  it("keeps line endings as they are", () => {
    expect(decodeMarkdown(new TextEncoder().encode("a\r\nb\n"))).toBe("a\r\nb\n");
  });
});

describe("markdownDocuments", () => {
  it("titles each document after its file name", () => {
    const docs = markdownDocuments(
      [
        { name: "Weekly  sync.md", text: "# Agenda", modified: 50 },
        { name: "notes/Ideas.markdown", text: "\uFEFFfirst" },
        { name: "Résumé.md", text: "" },
        { name: " .md", text: "blank" },
      ],
      100,
    );
    expect(docs.map((doc) => doc.title)).toEqual(["Weekly sync", "Ideas", "Résumé", "Untitled"]);
    expect(docs.map((doc) => doc.text)).toEqual(["# Agenda", "first", "", "blank"]);
    expect(docs.map((doc) => [doc.created, doc.modified])).toEqual([
      [50, 50],
      [100, 100],
      [100, 100],
      [100, 100],
    ]);
  });

  it("mints a fresh, unique id for every document", () => {
    const docs = markdownDocuments(
      Array.from({ length: 20 }, (_, index) => ({ name: `${index}.md`, text: "" })),
      1,
      ["taken1"],
    );
    const ids = docs.map((doc) => doc.id);
    expect(new Set(ids).size).toBe(20);
    expect(ids).not.toContain("taken1");
    expect(ids.every(isDocumentId)).toBe(true);
  });

  it("falls back to the import time for a missing or invalid modified date", () => {
    const [zero, negative] = markdownDocuments(
      [
        { name: "a.md", text: "", modified: 0 },
        { name: "b.md", text: "", modified: Number.NaN },
      ],
      42,
    );
    expect(zero.modified).toBe(42);
    expect(negative.modified).toBe(42);
  });
});

describe("baseName", () => {
  it("strips any folder from a path", () => {
    expect(baseName("a/b/Note.md")).toBe("Note.md");
    expect(baseName("a\\b\\Note.md")).toBe("Note.md");
    expect(baseName("Note.md")).toBe("Note.md");
  });
});
