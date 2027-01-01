import { describe, expect, it } from "vite-plus/test";
import { foldQuery, fuzzyMatch, highlightSegments, MAX_FUZZY_TEXT } from "./fuzzy";

const score = (query: string, text: string) => fuzzyMatch(query, text)?.score ?? null;

describe("foldQuery", () => {
  it("lowercases and drops whitespace", () => {
    expect(foldQuery("  Tog Foc ")).toBe("togfoc");
    expect(foldQuery("")).toBe("");
  });
});

describe("fuzzyMatch", () => {
  it("matches every text with an empty query", () => {
    expect(fuzzyMatch("", "Anything")).toEqual({ score: 0, positions: [] });
    expect(fuzzyMatch("   ", "Anything")).toEqual({ score: 0, positions: [] });
  });

  it("requires the query characters in order", () => {
    expect(fuzzyMatch("rdl", "Reading list")).not.toBeNull();
    expect(fuzzyMatch("ldr", "Reading list")).toBeNull();
    expect(fuzzyMatch("xyz", "Reading list")).toBeNull();
  });

  it("ignores case and spaces in the query", () => {
    expect(fuzzyMatch("TOG FOC", "Toggle focus mode")?.positions).toEqual([0, 1, 2, 7, 8, 9]);
  });

  it("prefers word starts over letters buried inside words", () => {
    expect(fuzzyMatch("rl", "Reading list")?.positions).toEqual([0, 8]);
    expect(score("rl", "Reading list")!).toBeGreaterThan(score("rl", "Ordinary fuel")!);
  });

  it("prefers consecutive runs", () => {
    expect(score("read", "Reading list")!).toBeGreaterThan(score("read", "Raw edits and")!);
  });

  it("ranks an exact match above a prefix, and a prefix above a later match", () => {
    expect(score("bold", "Bold")!).toBeGreaterThan(score("bold", "Bolder")!);
    expect(score("bold", "Bolder")!).toBeGreaterThan(score("bold", "Make bold")!);
  });

  it("prefers shorter texts when the match is otherwise equal", () => {
    expect(score("idea", "Ideas")!).toBeGreaterThan(score("idea", "Ideas for the weekend")!);
  });

  it("rewards camel case boundaries", () => {
    expect(fuzzyMatch("ml", "MarkdownLink")?.positions).toEqual([0, 8]);
  });

  it("keeps positions aligned with the original text, including astral characters", () => {
    const text = "🙂 Weekly sync";
    const match = fuzzyMatch("ws", text)!;
    expect(match.positions.map((index) => text[index])).toEqual(["W", "s"]);
  });

  it("only scores the start of very long texts", () => {
    const long = `${"a".repeat(MAX_FUZZY_TEXT)}zebra`;
    expect(fuzzyMatch("zebra", long)).toBeNull();
    expect(fuzzyMatch("aaa", long)).not.toBeNull();
  });
});

describe("highlightSegments", () => {
  it("splits text into matched and unmatched runs", () => {
    expect(highlightSegments("Reading list", [0, 1, 8])).toEqual([
      { text: "Re", match: true },
      { text: "ading ", match: false },
      { text: "l", match: true },
      { text: "ist", match: false },
    ]);
  });

  it("returns one plain segment without positions", () => {
    expect(highlightSegments("Plain", [])).toEqual([{ text: "Plain", match: false }]);
    expect(highlightSegments("", [])).toEqual([]);
  });
});
