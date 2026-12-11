import { describe, expect, it, vi } from "vite-plus/test";
import { extractHeadings } from "./heading-index";
import {
  FOCUSED_LIMIT,
  MIXED_LIMIT,
  paletteSections,
  parsePaletteQuery,
  RECENT_LIMIT,
  type PaletteDocument,
} from "./palette";

const docs: PaletteDocument[] = [
  { id: "welcom", title: "Welcome to emdy", modified: 1 },
  { id: "weekly", title: "Weekly sync", modified: 3 },
  { id: "readng", title: "Reading list", modified: 2 },
];

const texts: Record<string, string> = {
  welcom: "# Welcome to emdy\n\n## Why local-first?\n",
  weekly: "# Weekly sync\n\n## Decisions\n\n## Action items\n",
  readng: "# Reading list\n\n## Now\n\n## Later\n",
};

const commands = [
  { id: "toggle-focus", label: "Toggle focus mode" },
  { id: "bold", label: "Bold" },
  { id: "theme-dark", label: "Appearance: Dark" },
];

const input = (overrides = {}) => ({
  documents: docs,
  activeId: "readng",
  headings: (doc: PaletteDocument) => extractHeadings(texts[doc.id]),
  commands,
  ...overrides,
});

const labels = (raw: string, overrides = {}) =>
  paletteSections(raw, input(overrides)).map((section) => ({
    label: section.label,
    items: section.results.map((result) =>
      result.kind === "command"
        ? result.command.label
        : result.kind === "heading"
          ? `${result.doc.title} › ${result.heading.text}`
          : result.doc.title,
    ),
  }));

describe("parsePaletteQuery", () => {
  it("reads the > and # prefixes", () => {
    expect(parsePaletteQuery("> focus")).toEqual({ mode: "commands", text: "focus" });
    expect(parsePaletteQuery("#later")).toEqual({ mode: "headings", text: "later" });
    expect(parsePaletteQuery("  read ")).toEqual({ mode: "all", text: "read" });
    expect(parsePaletteQuery("")).toEqual({ mode: "all", text: "" });
  });
});

describe("paletteSections", () => {
  it("lists recent documents for an empty query", () => {
    expect(labels("")).toEqual([
      { label: "Documents", items: ["Weekly sync", "Reading list", "Welcome to emdy"] },
    ]);
  });

  it("caps recent documents", () => {
    const many = Array.from({ length: 20 }, (_, index) => ({
      id: `doc${index}`,
      title: `Doc ${index}`,
      modified: index,
    }));
    const [section] = paletteSections("", input({ documents: many, headings: () => [] }));
    expect(section.results).toHaveLength(RECENT_LIMIT);
  });

  it("mixes documents, headings, and commands for a plain query", () => {
    expect(labels("week")).toEqual([
      { label: "Documents", items: ["Weekly sync"] },
      { label: "Headings", items: ["Weekly sync › Weekly sync"] },
    ]);
    expect(labels("focus")).toEqual([{ label: "Commands", items: ["Toggle focus mode"] }]);
  });

  it("returns matched positions for highlighting", () => {
    const [section] = paletteSections("rl", input());
    expect(section.results[0]).toMatchObject({ kind: "document", positions: [0, 8] });
  });

  it("lists only commands after >, all of them when empty", () => {
    expect(labels(">")).toEqual([
      { label: "Commands", items: ["Toggle focus mode", "Bold", "Appearance: Dark"] },
    ]);
    expect(labels("> dark")).toEqual([{ label: "Commands", items: ["Appearance: Dark"] }]);
  });

  it("lists only headings after #, the active document first", () => {
    expect(labels("#")[0].items.slice(0, 3)).toEqual([
      "Reading list › Reading list",
      "Reading list › Now",
      "Reading list › Later",
    ]);
    expect(labels("# decis")).toEqual([{ label: "Headings", items: ["Weekly sync › Decisions"] }]);
  });

  it("gives each heading result a key from its document and slug", () => {
    const [section] = paletteSections("#later", input());
    expect(section.results[0]).toMatchObject({
      kind: "heading",
      key: "heading:readng:later",
      heading: { slug: "later", line: 5 },
    });
  });

  it("caps mixed and focused sections", () => {
    const many = Array.from({ length: 80 }, (_, index) => ({
      id: `doc${index}`,
      title: `Note ${index}`,
      modified: index,
    }));
    const headings = () => extractHeadings("## Note heading\n");
    const mixed = paletteSections("note", input({ documents: many, headings }));
    expect(mixed.map((section) => section.results.length)).toEqual([MIXED_LIMIT, MIXED_LIMIT]);
    const focused = paletteSections("#note", input({ documents: many, headings }));
    expect(focused[0].results).toHaveLength(FOCUSED_LIMIT);
  });

  it("does not read headings for an empty plain query or a command query", () => {
    const headings = vi.fn(() => []);
    paletteSections("", input({ headings }));
    paletteSections(">bold", input({ headings }));
    expect(headings).not.toHaveBeenCalled();
  });
});
