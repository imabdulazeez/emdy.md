import { describe, expect, it } from "vite-plus/test";
import { isDocumentId } from "~/lib/route";
import {
  baseName,
  decodeMarkdown,
  IMPORT_ACCEPT,
  importKind,
  isMarkdownEntry,
  libraryFilenames,
  markdownDocuments,
  mayHoldArchive,
  stripByteOrderMark,
  zipFilename,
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
    expect(importKind(".zip")).toBeNull();
  });

  it("recognizes zip files of Markdown", () => {
    expect(importKind("emdy-2026-01-02.zip")).toBe("zip");
    expect(importKind("Notes.ZIP", "application/zip")).toBe("zip");
  });

  it("looks for an export inside unnamed, untyped, and text files only", () => {
    expect(mayHoldArchive("")).toBe(true);
    expect(mayHoldArchive("application/octet-stream")).toBe(true);
    expect(mayHoldArchive("text/plain")).toBe(true);
    expect(mayHoldArchive("image/png")).toBe(false);
    expect(mayHoldArchive("video/mp4")).toBe(false);
  });

  it("lists every accepted type for the file picker", () => {
    expect(IMPORT_ACCEPT).toBe(
      ".json,application/json,.md,.markdown,text/markdown,.zip,application/zip",
    );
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

  it("keeps the heading title of a file named after it the way the library names files", () => {
    const docs = markdownDocuments(
      [
        { name: "Q3 plans.md", text: "# Q3: plans\n\nbody" },
        { name: "Notes 2.md", text: "# Notes\n\nsecond" },
        { name: "folder/Notes.md", text: "# Notes" },
        { name: "Q3 plans.md", text: "# Q4: plans" },
        { name: "Notes 2.md", text: "# Notes 2" },
      ],
      1,
    );
    expect(docs.map((doc) => doc.title)).toEqual([
      "Q3: plans",
      "Notes",
      "Notes",
      "Q3 plans",
      "Notes 2",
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

describe("isMarkdownEntry", () => {
  it("accepts Markdown files at any depth", () => {
    expect(isMarkdownEntry("Note.md")).toBe(true);
    expect(isMarkdownEntry("folder/sub/Note.markdown")).toBe(true);
  });

  it("skips folders, hidden files, metadata, and other files", () => {
    expect(isMarkdownEntry("folder/")).toBe(false);
    expect(isMarkdownEntry(".emdy/index.json")).toBe(false);
    expect(isMarkdownEntry(".hidden.md")).toBe(false);
    expect(isMarkdownEntry("folder/.secret/Note.md")).toBe(false);
    expect(isMarkdownEntry("__MACOSX/._Note.md")).toBe(false);
    expect(isMarkdownEntry("photo.png")).toBe(false);
    expect(isMarkdownEntry("")).toBe(false);
  });
});

describe("libraryFilenames", () => {
  it("keeps each document's own library file name", () => {
    expect(
      libraryFilenames([
        { title: "Welcome", file: "Welcome.md" },
        { title: "Welcome", file: "Welcome 2.md" },
        { title: "Notes", file: "Notes.markdown" },
      ]),
    ).toEqual(["Welcome.md", "Welcome 2.md", "Notes.markdown"]);
  });

  it("names documents without a file, or with a clashing one, after their titles", () => {
    expect(
      libraryFilenames([
        { title: "Plan", file: "Plan.md" },
        { title: "Plan" },
        { title: "Other", file: "plan.MD" },
        { title: "a/b: c?" },
      ]),
    ).toEqual(["Plan.md", "Plan 2.md", "Other.md", "ab c.md"]);
  });
});

describe("zipFilename", () => {
  it("names the zip after the local export date", () => {
    expect(zipFilename(new Date(2026, 0, 2, 23, 59).getTime())).toBe("emdy-2026-01-02.zip");
    expect(zipFilename(new Date(2026, 11, 31, 0, 1).getTime())).toBe("emdy-2026-12-31.zip");
  });
});
