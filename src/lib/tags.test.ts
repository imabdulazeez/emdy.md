import { describe, expect, it } from "vite-plus/test";
import {
  buildTagTree,
  extractTags,
  flattenTagTree,
  hasTag,
  isTagName,
  maskInline,
  scanTags,
  tagKey,
} from "./tags";

describe("extractTags", () => {
  it("finds inline hashtags in prose", () => {
    expect(extractTags("Plan #work and #home today.\n#idea at line start")).toEqual([
      "work",
      "home",
      "idea",
    ]);
  });

  it("returns each tag once, keeping its first casing", () => {
    expect(extractTags("#Work then #work then #WORK")).toEqual(["Work"]);
  });

  it("skips headings and closing heading sequences", () => {
    expect(extractTags("# Heading\n## Another ##\n#\n")).toEqual([]);
    expect(extractTags("## Heading #inside")).toEqual(["inside"]);
  });

  it("skips numbers-only and digit-first hashes", () => {
    expect(extractTags("Issue #123 and #1st and #a1")).toEqual(["a1"]);
  });

  it("skips fenced and indented code", () => {
    const text = [
      "```js",
      "#notag",
      "```",
      "~~~~",
      "#notag",
      "```",
      "#stillcode",
      "~~~~",
      "",
      "    #indented",
      "",
      "#after",
    ].join("\n");
    expect(extractTags(text)).toEqual(["after"]);
  });

  it("skips fences inside blockquotes", () => {
    expect(extractTags("> ```\n> #quoted\n> ```\n> #real")).toEqual(["real"]);
  });

  it("keeps tags in indented list continuations", () => {
    expect(extractTags("- item\n\n    #continued")).toEqual(["continued"]);
  });

  it("skips inline code spans", () => {
    expect(extractTags("Use `#notag` or ``a #no ` b`` but #yes")).toEqual(["yes"]);
    expect(extractTags("Unclosed ` #open")).toEqual(["open"]);
  });

  it("skips URLs, links, and their fragments", () => {
    const text = [
      "See https://example.com/#frag and www.example.com/#frag",
      "[#label](https://x.dev/#a) and [jump](#section) ![#alt](pic.png)",
      "<https://example.com/#auto> [ref][#notag]",
      "[def]: https://example.com/#target",
    ].join("\n");
    expect(extractTags(text)).toEqual([]);
  });

  it("skips emails, escapes, entities, and heading anchors", () => {
    expect(extractTags("me@x.com#foo a#b \\#esc &#x41; # Title {#anchor}")).toEqual([]);
  });

  it("skips HTML tags, blocks, and comments", () => {
    const text = [
      '<span data-x="#attr">#inline</span>',
      "",
      "<div>",
      "#inblock",
      "</div>",
      "",
      "<!-- #comment",
      "#still -->",
      "#visible",
    ].join("\n");
    expect(extractTags(text)).toEqual(["inline", "visible"]);
  });

  it("ignores comment openers inside code", () => {
    expect(extractTags("Use `<!--` to open a comment.\n\n#work")).toEqual(["work"]);
    expect(extractTags("Type `<!--` #one then `-->` #two")).toEqual(["one", "two"]);
    expect(extractTags("```html\n<!-- snippet\n```\n\n#work")).toEqual(["work"]);
    expect(extractTags("    <!-- indented\n\n#work")).toEqual(["work"]);
    expect(extractTags("a <!-- #x --> #y <!-- #z\n#w\n--> #v")).toEqual(["y", "v"]);
  });

  it("reads unicode and nested tags", () => {
    expect(extractTags("#café #日本語 #project/alpha #über-wichtig #a_b")).toEqual([
      "café",
      "日本語",
      "project/alpha",
      "über-wichtig",
      "a_b",
    ]);
  });

  it("rejects malformed nesting", () => {
    expect(extractTags("#a//b #c/ #d#e #f@g")).toEqual([]);
  });

  it("ends a tag at sentence punctuation", () => {
    expect(extractTags("(#paren) #end. #comma, “#quote”")).toEqual([
      "paren",
      "end",
      "comma",
      "quote",
    ]);
  });

  it("reads frontmatter tags and skips the frontmatter body", () => {
    expect(extractTags("---\ntags: [Alpha, '#beta', 12]\n---\n#gamma")).toEqual([
      "Alpha",
      "beta",
      "gamma",
    ]);
    expect(extractTags("---\ntags:\n  - one\n  - two/three\n---\n")).toEqual(["one", "two/three"]);
    expect(extractTags("---\ntags: one, two three\ntitle: '#no'\n---\n")).toEqual([
      "one",
      "two",
      "three",
    ]);
  });

  it("reads frontmatter tags followed by YAML comments", () => {
    const text = "---\ntags:\n  - \"#work\" # active\n  - 'project/alpha' # main\n---\n";
    expect(extractTags(text)).toEqual(["work", "project/alpha"]);
    expect(extractTags("---\ntags: [work, home] # see [1]\n---\n")).toEqual(["work", "home"]);
  });

  it("treats an unclosed frontmatter block as body text", () => {
    expect(extractTags("---\n#body")).toEqual(["body"]);
  });
});

describe("scanTags", () => {
  it("reports offsets that include the hash", () => {
    expect(scanTags("a #b c")).toEqual([{ from: 2, to: 4, name: "b" }]);
  });
});

describe("maskInline", () => {
  it("keeps the line length", () => {
    const line = "`x` [a](b) <i> https://x";
    expect(maskInline(line)).toHaveLength(line.length);
    expect(maskInline(line).trim()).toBe("");
  });
});

describe("isTagName and tagKey", () => {
  it("validates names and folds case", () => {
    expect(isTagName("a/b")).toBe(true);
    expect(isTagName("1a")).toBe(false);
    expect(isTagName("a b")).toBe(false);
    expect(tagKey("Café")).toBe(tagKey("café".replace("é", "É")));
  });
});

describe("hasTag", () => {
  it("matches the tag and its children", () => {
    expect(hasTag(["Project/Alpha"], "project")).toBe(true);
    expect(hasTag(["project"], "project")).toBe(true);
    expect(hasTag(["projects"], "project")).toBe(false);
    expect(hasTag(["project"], "project/alpha")).toBe(false);
  });
});

describe("buildTagTree", () => {
  it("counts documents per tag, including parents of nested tags", () => {
    const tree = buildTagTree([["project/alpha", "home"], ["project/beta"], ["project"]]);
    expect(tree.map((node) => [node.key, node.count])).toEqual([
      ["home", 1],
      ["project", 3],
    ]);
    expect(tree[1].children.map((node) => [node.key, node.name, node.count])).toEqual([
      ["project/alpha", "alpha", 1],
      ["project/beta", "beta", 1],
    ]);
  });

  it("counts a document once even when it names a tag and its child", () => {
    const tree = buildTagTree([["a", "a/b"]]);
    expect(tree[0].count).toBe(1);
    expect(tree[0].children[0].count).toBe(1);
  });

  it("labels each tag with its most common casing", () => {
    const tree = buildTagTree([["Work"], ["work"], ["work"], ["WORK/Plan"]]);
    expect(tree[0].label).toBe("work");
    expect(tree[0].count).toBe(4);
    expect(tree[0].children[0].label).toBe("WORK/Plan");
  });

  it("flattens depth first", () => {
    const tree = buildTagTree([["a/b/c", "d"]]);
    expect(flattenTagTree(tree).map((node) => node.key)).toEqual(["a", "a/b", "a/b/c", "d"]);
  });
});
