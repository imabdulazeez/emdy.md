import { describe, expect, it, vi } from "vite-plus/test";
import { createHeadingIndex, extractHeadings, mightHaveHeadings } from "./heading-index";

describe("extractHeadings", () => {
  it("lists ATX and setext headings with levels, lines, and route slugs", () => {
    const text = "# Title\n\nIntro\n\nSection *one*\n---\n\n## Notes\n\n## Notes\n";
    expect(extractHeadings(text)).toEqual([
      { text: "Title", level: 1, line: 1, slug: "title" },
      { text: "Section one", level: 2, line: 5, slug: "section-one" },
      { text: "Notes", level: 2, line: 8, slug: "notes" },
      { text: "Notes", level: 2, line: 10, slug: "notes-2" },
    ]);
  });

  it("ignores hashes inside fenced code", () => {
    expect(extractHeadings("```sh\n# not a heading\n```\n\n## Real\n")).toEqual([
      { text: "Real", level: 2, line: 5, slug: "real" },
    ]);
  });
});

describe("mightHaveHeadings", () => {
  it("spots ATX and setext headings and skips plain text", () => {
    expect(mightHaveHeadings("# One")).toBe(true);
    expect(mightHaveHeadings("text\n## Two")).toBe(true);
    expect(mightHaveHeadings("Title\n=====\n")).toBe(true);
    expect(mightHaveHeadings("Just a #hashtag and prose.")).toBe(false);
    expect(mightHaveHeadings("")).toBe(false);
  });
});

describe("createHeadingIndex", () => {
  it("parses each document once per text and reuses the result", () => {
    const extract = vi.fn(extractHeadings);
    const index = createHeadingIndex(extract);
    const first = index.headings({ id: "a", text: "# One" });
    expect(index.headings({ id: "a", text: "# One" })).toBe(first);
    expect(extract).toHaveBeenCalledTimes(1);
    expect(index.parses()).toBe(1);

    const changed = index.headings({ id: "a", text: "# One\n\n## Two" });
    expect(changed.map((heading) => heading.text)).toEqual(["One", "Two"]);
    expect(index.parses()).toBe(2);
  });

  it("skips the parser for documents without heading markers", () => {
    const extract = vi.fn(extractHeadings);
    const index = createHeadingIndex(extract);
    expect(index.headings({ id: "a", text: "plain prose" })).toEqual([]);
    expect(index.headings({ id: "a", text: "plain prose" })).toEqual([]);
    expect(extract).not.toHaveBeenCalled();
  });

  it("forgets documents that are gone and clears everything", () => {
    const extract = vi.fn(extractHeadings);
    const index = createHeadingIndex(extract);
    index.headings({ id: "a", text: "# A" });
    index.headings({ id: "b", text: "# B" });
    index.prune(new Set(["b"]));
    index.headings({ id: "b", text: "# B" });
    expect(extract).toHaveBeenCalledTimes(2);
    index.headings({ id: "a", text: "# A" });
    expect(extract).toHaveBeenCalledTimes(3);
    index.clear();
    expect(index.parses()).toBe(0);
    index.headings({ id: "b", text: "# B" });
    expect(extract).toHaveBeenCalledTimes(4);
  });
});
