import { describe, expect, it } from "vite-plus/test";
import {
  editorQuery,
  excerptAround,
  MATCH_COUNT_CAP,
  matchCountLabel,
  matcher,
  matchRanges,
  normalizeQuery,
  searchDocuments,
} from "./search";

const doc = (title: string, text = "") => ({ title, text });

describe("normalizeQuery", () => {
  it("trims and collapses whitespace", () => {
    expect(normalizeQuery("  weekly \n  sync ")).toBe("weekly sync");
    expect(normalizeQuery("   ")).toBe("");
  });
});

describe("matcher", () => {
  it("returns nothing for a blank query", () => {
    expect(matcher("")).toBeNull();
    expect(matcher(" \t ")).toBeNull();
  });

  it("matches case-insensitively and treats regex characters literally", () => {
    const pattern = matcher("C++ (draft)");
    expect(pattern?.test("notes on c++ (DRAFT) today")).toBe(true);
    expect(pattern?.test("notes on c (draft)")).toBe(false);
  });

  it("lets a space in the query match any run of whitespace", () => {
    expect(matcher("hello world")?.test("hello\n\n  world")).toBe(true);
  });
});

describe("excerptAround", () => {
  it("keeps short text whole without ellipses", () => {
    expect(excerptAround("find me here", 5, 2)).toEqual({
      before: "find ",
      match: "me",
      after: " here",
    });
  });

  it("clips long context on both sides and collapses line breaks", () => {
    const text = `${"a".repeat(40)}\n\nneedle\n${"b".repeat(120)}`;
    const excerpt = excerptAround(text, text.indexOf("needle"), 6);
    expect(excerpt.before).toBe(`…${"a".repeat(22)} `);
    expect(excerpt.match).toBe("needle");
    expect(excerpt.after).toBe(` ${"b".repeat(79)}…`);
  });
});

describe("searchDocuments", () => {
  const docs = [
    doc("Weekly sync", "Agenda and action items"),
    doc("Reading list", "Books to read this week"),
    doc("Project ideas", "A local-first markdown editor"),
  ];

  it("returns nothing for an empty query", () => {
    expect(searchDocuments(docs, "  ")).toEqual({ titles: [], contents: [] });
  });

  it("lists title matches once and content matches with an excerpt", () => {
    const results = searchDocuments(docs, "week");
    expect(results.titles.map((item) => item.title)).toEqual(["Weekly sync"]);
    expect(results.contents).toEqual([
      {
        item: docs[1],
        excerpt: { before: "Books to read this ", match: "week", after: "" },
        count: 1,
      },
    ]);
  });

  it("keeps the original casing of the matched text", () => {
    const [match] = searchDocuments(docs, "MARKDOWN").contents;
    expect(match.excerpt.match).toBe("markdown");
  });

  it("counts every match in a document and caps the count", () => {
    const [match] = searchDocuments(
      [doc("Notes", "week one, WEEK two, week three")],
      "week",
    ).contents;
    expect(match.count).toBe(3);
    const [many] = searchDocuments([doc("Log", "x ".repeat(MATCH_COUNT_CAP + 50))], "x").contents;
    expect(many.count).toBe(MATCH_COUNT_CAP + 1);
  });

  it("returns empty groups when nothing matches", () => {
    expect(searchDocuments(docs, "zebra")).toEqual({ titles: [], contents: [] });
  });
});

describe("matchRanges", () => {
  it("returns every occurrence in order with exact offsets", () => {
    const text = "Alpha beta ALPHA\nalpha";
    expect(matchRanges(text, "alpha")).toEqual([
      { from: 0, to: 5 },
      { from: 11, to: 16 },
      { from: 17, to: 22 },
    ]);
  });

  it("spans whitespace runs for a multi-word query", () => {
    const text = "say hello\n\n  world twice: hello world";
    const ranges = matchRanges(text, "hello world");
    expect(ranges.map(({ from, to }) => text.slice(from, to))).toEqual([
      "hello\n\n  world",
      "hello world",
    ]);
  });

  it("stops at the limit and returns nothing for a blank query", () => {
    expect(matchRanges("a a a a", "a", 2)).toHaveLength(2);
    expect(matchRanges("a a", "  ")).toEqual([]);
    expect(matchRanges("a a", "a", 0)).toEqual([]);
  });

  it("finds non-Latin text without splitting surrogate pairs", () => {
    const text = "Ünïcode 😀 café CAFÉ";
    expect(matchRanges(text, "café")).toEqual([
      { from: 11, to: 15 },
      { from: 16, to: 20 },
    ]);
  });
});

describe("editorQuery", () => {
  it("passes a single word through as a literal search", () => {
    expect(editorQuery(" C++ ")).toEqual({ search: "C++", regexp: false });
  });

  it("turns spaces into whitespace runs with regex characters escaped", () => {
    const query = editorQuery("a.b  c");
    expect(query).toEqual({ search: "a\\.b\\s+c", regexp: true });
    expect(new RegExp(query?.search ?? "").test("a.b\n c")).toBe(true);
  });

  it("returns nothing for a blank query", () => {
    expect(editorQuery("   ")).toBeNull();
  });
});

describe("matchCountLabel", () => {
  it("prints the count, capped with a plus", () => {
    expect(matchCountLabel(3)).toBe("3");
    expect(matchCountLabel(MATCH_COUNT_CAP)).toBe(String(MATCH_COUNT_CAP));
    expect(matchCountLabel(MATCH_COUNT_CAP + 1)).toBe(`${MATCH_COUNT_CAP}+`);
  });
});
