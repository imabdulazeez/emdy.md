import { describe, expect, it } from "vite-plus/test";
import {
  collectBacklinks,
  findMentions,
  linksTo,
  memoizeResolver,
  mentionPattern,
  mightLink,
  plainText,
  referenceLabel,
  sameReport,
  scanDocument,
  snippetAt,
  type BacklinkSource,
} from "./backlinks";

function mentionsIn(text: string, title: string) {
  const pattern = mentionPattern(title)!;
  return findMentions(text, pattern, scanDocument(text).excluded).map((range) =>
    text.slice(range.from, range.to),
  );
}

const FILES: Record<string, string> = {
  "c.md": "c",
  "project c.md": "c",
  "a.md": "a",
};

const resolve = (file: string) => FILES[file.toLowerCase()] ?? null;

function report(target: string, title: string, sources: BacklinkSource[]) {
  return collectBacklinks({
    target,
    title,
    sources,
    scan: (source) => scanDocument(source.text),
    mentions: (source, pattern) =>
      findMentions(source.text, pattern, scanDocument(source.text).excluded),
    resolve,
  });
}

describe("scanDocument", () => {
  it("finds inline links to documents with their file and heading", () => {
    const text = "See [C](C.md) and [the intro](Project%20C.md#Intro) and [web](https://c.md).";
    const { links } = scanDocument(text);
    expect(links.map((link) => [text.slice(link.from, link.to), link.file, link.heading])).toEqual([
      ["[C](C.md)", "C.md", null],
      ["[the intro](Project%20C.md#Intro)", "Project C.md", "intro"],
    ]);
  });

  it("follows full, collapsed, and shortcut reference links", () => {
    const text = [
      "Read [the doc][ref], [Ref][], and [REF].",
      "",
      "[ref]: <Project C.md#Setup>",
      "[unused]: A.md",
    ].join("\n");
    const { links } = scanDocument(text);
    expect(links.map((link) => [text.slice(link.from, link.to), link.file, link.heading])).toEqual([
      ["[the doc][ref]", "Project C.md", "setup"],
      ["[Ref][]", "Project C.md", "setup"],
      ["[REF]", "Project C.md", "setup"],
    ]);
  });

  it("finds links in table cells but not in code or images", () => {
    const text = [
      "| a | b |",
      "| - | - |",
      "| [C](C.md) | `[x](C.md)` |",
      "",
      "![pic](C.md)",
      "",
      "```",
      "[fenced](C.md)",
      "```",
      "",
      "    [indented](C.md)",
    ].join("\n");
    expect(scanDocument(text).links.map((link) => text.slice(link.from, link.to))).toEqual([
      "[C](C.md)",
    ]);
  });

  it("records code, links, and HTML as ranges a mention cannot fall in", () => {
    const text = "x `code` [l](a.md) <b>y</b>";
    expect(scanDocument(text).excluded.map((range) => text.slice(range.from, range.to))).toEqual([
      "`code`",
      "[l](a.md)",
      "<b>",
      "</b>",
    ]);
  });
});

describe("mightLink and referenceLabel", () => {
  it("only reports text that can hold a link destination", () => {
    expect(mightLink("plain text [not a link]")).toBe(false);
    expect(mightLink("[a](b.md)")).toBe(true);
    expect(mightLink("[a]: b.md")).toBe(true);
  });

  it("normalizes reference labels", () => {
    expect(referenceLabel("[  Some   Label ]")).toBe("some label");
  });
});

describe("mention detection", () => {
  it("matches case-insensitively on word boundaries", () => {
    expect(
      mentionsIn("project c, PROJECT C. projectc subproject c Project Cs", "Project C"),
    ).toEqual(["project c", "PROJECT C"]);
  });

  it("skips code, links, URLs, and HTML", () => {
    const text = [
      "Project C is here, `Project C` is code, [Project C](C.md) is linked.",
      "<span title='Project C'>x</span> https://example.com/Project%20C",
      "",
      "```",
      "Project C",
      "```",
    ].join("\n");
    expect(mentionsIn(text, "Project C")).toEqual(["Project C"]);
  });

  it("handles unicode titles and boundaries", () => {
    expect(mentionsIn("Über café notes, ÜBER CAFÉ, überCafé, Über cafés", "Über Café")).toEqual([
      "Über café",
      "ÜBER CAFÉ",
    ]);
    expect(mentionsIn("日記 and 日記帳", "日記")).toEqual(["日記"]);
  });

  it("escapes punctuation in titles and allows wrapped lines", () => {
    expect(mentionsIn("Plan (v2) and\nplan  (v2)? Plan v2", "Plan (v2)")).toEqual([
      "Plan (v2)",
      "plan  (v2)",
    ]);
    expect(mentionsIn("Project\nC", "Project C")).toEqual(["Project\nC"]);
  });

  it("has no pattern for a blank title", () => {
    expect(mentionPattern("   ")).toBeNull();
  });

  it("matches composed and decomposed accents in either the title or the text", () => {
    const composed = "Caf\u00e9";
    const decomposed = "Cafe\u0301";
    for (const title of [composed, decomposed])
      expect(mentionsIn(`${composed} then ${decomposed}`, title)).toEqual([composed, decomposed]);
  });
});

describe("snippetAt and plainText", () => {
  it("returns the plain line around the range", () => {
    const text = "# Notes\n\n- See **the** [Project C](C.md) for `details`.\nNext";
    const from = text.indexOf("[Project");
    const to = text.indexOf(")", from) + 1;
    expect(snippetAt(text, from, to)).toEqual({
      before: "See the ",
      match: "Project C",
      after: " for details.",
    });
  });

  it("trims a long line around the match", () => {
    const text = `${"word ".repeat(60)}TARGET${" tail".repeat(60)}`;
    const from = text.indexOf("TARGET");
    const snippet = snippetAt(text, from, from + 6, 60);
    expect(snippet.match).toBe("TARGET");
    expect(snippet.before.startsWith("…")).toBe(true);
    expect(snippet.after.endsWith("…")).toBe(true);
    expect(snippet.before.length + snippet.after.length).toBeLessThanOrEqual(56);
  });

  it("formats only the context near the match on a very long line", () => {
    const text = `${"[".repeat(200_000)} TARGET ${"[".repeat(200_000)}`;
    const from = text.indexOf("TARGET");
    const started = performance.now();
    const snippet = snippetAt(text, from, from + 6);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(snippet.match).toBe("TARGET");
    expect(snippet.before.startsWith("…")).toBe(true);
    expect(snippet.after.endsWith("…")).toBe(true);
  });

  it("marks context cut before formatting even when little text is left", () => {
    const image = `![a](${"x".repeat(1500)})`;
    const text = `start ${image} TARGET end`;
    const from = text.indexOf("TARGET");
    expect(snippetAt(text, from, from + 6).before.startsWith("…")).toBe(true);
  });

  it("strips Markdown syntax and table pipes", () => {
    expect(plainText("| *a* | ![img](x.png) | [r][ref] | snake_case_name |")).toBe(
      " a img r snake_case_name ",
    );
  });
});

describe("collectBacklinks", () => {
  const sources: BacklinkSource[] = [
    { id: "a", text: "Links to [C](C.md) and [again](c.md#top)." },
    { id: "b", text: "See [ref].\n\nProject C is great.\n\n[ref]: Project%20C.md" },
    { id: "c", text: "Self [C](C.md) and Project C." },
    { id: "d", text: "Nothing here." },
  ];

  it("groups links by source, excludes the target itself, and counts each link", () => {
    const result = report("c", "Project C", sources);
    expect(result.target).toBe("c");
    expect(result.links.map((group) => [group.id, group.count])).toEqual([
      ["a", 2],
      ["b", 1],
    ]);
    expect(result.links[0].first.snippet).toEqual({
      before: "Links to ",
      match: "C",
      after: " and again.",
    });
  });

  it("lists unlinked mentions with a snippet", () => {
    const result = report("c", "Project C", sources);
    expect(result.mentions.map((group) => group.id)).toEqual(["b"]);
    expect(result.mentions[0].first.snippet.match).toBe("Project C");
  });

  it("resolves each file once", () => {
    let calls = 0;
    const counted = memoizeResolver((file) => {
      calls += 1;
      return resolve(file);
    });
    const scan = scanDocument("[a](C.md) [b](C.md) [c](Gone.md) [d](Gone.md)");
    expect(linksTo(scan, "c", counted)).toHaveLength(2);
    expect(calls).toBe(2);
  });

  it("compares reports by content", () => {
    expect(sameReport(report("c", "Project C", sources), report("c", "Project C", sources))).toBe(
      true,
    );
    expect(sameReport(report("c", "Project C", sources), report("a", "A", sources))).toBe(false);
    expect(sameReport(null, null)).toBe(true);
    expect(sameReport(report("c", "Project C", sources), null)).toBe(false);
  });
});
