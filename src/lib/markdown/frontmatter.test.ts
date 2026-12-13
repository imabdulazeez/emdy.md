import { describe, expect, it } from "vite-plus/test";
import { parseFrontmatter, parseScalar } from "./frontmatter";

describe("parseFrontmatter", () => {
  it("returns null without an opening fence", () => {
    expect(parseFrontmatter("# Title\n---\ntags: [a]\n---\n")).toBeNull();
    expect(parseFrontmatter(" ---\ntags: a\n---\n")).toBeNull();
    expect(parseFrontmatter("")).toBeNull();
  });

  it("returns null when the block never closes", () => {
    expect(parseFrontmatter("---\ntags: [a]\nbody")).toBeNull();
    expect(parseFrontmatter("---\ntags: [a]\n")).toBeNull();
  });

  it("parses scalars and reports where the body starts", () => {
    const text = "---\ntitle: Notes\ncount: 3\ndraft: true\nempty:\n---\nBody";
    const result = parseFrontmatter(text);
    expect(result?.data).toEqual({ title: "Notes", count: 3, draft: true, empty: null });
    expect(text.slice(result!.end)).toBe("Body");
  });

  it("accepts a closing fence at the end of the text and a dotted closing fence", () => {
    expect(parseFrontmatter("---\na: b\n---")).toEqual({ data: { a: "b" }, end: 12 });
    expect(parseFrontmatter("---\na: b\n...\nrest")?.data).toEqual({ a: "b" });
  });

  it("handles CRLF line endings and a byte order mark", () => {
    const text = "﻿---\r\ntags: [one, two]\r\n---\r\nBody";
    const result = parseFrontmatter(text);
    expect(result?.data).toEqual({ tags: ["one", "two"] });
    expect(text.slice(result!.end)).toBe("Body");
  });

  it("parses flow lists with quoted items", () => {
    expect(parseFrontmatter("---\ntags: [a, \"b, c\", 'd']\n---\n")?.data).toEqual({
      tags: ["a", "b, c", "d"],
    });
    expect(parseFrontmatter("---\ntags: []\n---\n")?.data).toEqual({ tags: [] });
  });

  it("parses block lists", () => {
    const text = "---\ntags:\n  - alpha\n  - 'beta'\n- gamma\ntitle: x\n---\n";
    expect(parseFrontmatter(text)?.data).toEqual({ tags: ["alpha", "beta", "gamma"], title: "x" });
  });

  it("ignores comments, blank lines, and nested maps", () => {
    const text = "---\n# comment\n\ntags: [a] # trailing\nmeta:\n  author: me\nnote: a#b\n---\n";
    expect(parseFrontmatter(text)?.data).toEqual({ tags: ["a"], meta: null, note: "a#b" });
  });

  it("ends a flow list at its closing bracket, not one in a trailing comment", () => {
    expect(parseFrontmatter("---\ntags: [work, home] # see [1]\n---\n")?.data).toEqual({
      tags: ["work", "home"],
    });
    expect(parseFrontmatter("---\ntags: ['a]', b] # [c]\n---\n")?.data).toEqual({
      tags: ["a]", "b"],
    });
  });

  it("does not let list items attach to a key after an intervening key", () => {
    const text = "---\ntitle: x\n  - stray\n---\n";
    expect(parseFrontmatter(text)?.data).toEqual({ title: "x" });
  });
});

describe("parseScalar", () => {
  it("unquotes and unescapes strings", () => {
    expect(parseScalar('"a \\"b\\""')).toBe('a "b"');
    expect(parseScalar("'it''s'")).toBe("it's");
  });

  it("unquotes strings followed by a comment", () => {
    expect(parseScalar('"#work" # active')).toBe("#work");
    expect(parseScalar("'project/alpha' # main")).toBe("project/alpha");
    expect(parseScalar("'a # b' # c")).toBe("a # b");
    expect(parseScalar("'a'b")).toBe("'a'b");
  });

  it("reads null, booleans, and numbers", () => {
    expect(parseScalar("~")).toBeNull();
    expect(parseScalar("null")).toBeNull();
    expect(parseScalar("false")).toBe(false);
    expect(parseScalar("-1.5")).toBe(-1.5);
    expect(parseScalar("1.2.3")).toBe("1.2.3");
  });
});
