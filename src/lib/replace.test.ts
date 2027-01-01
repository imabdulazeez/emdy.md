import { describe, expect, it, vi } from "vite-plus/test";
import { applyTextEdits } from "~/lib/markdown/document-links";
import {
  compileFind,
  expandReplacement,
  findAll,
  invertEdits,
  planReplacement,
  rebaseEdits,
  scanDocuments,
  shiftRange,
  type FindOptions,
} from "./replace";

const options = (find: string, overrides: Partial<FindOptions> = {}): FindOptions => ({
  find,
  matchCase: false,
  wholeWord: false,
  regex: false,
  ...overrides,
});

function compiled(find: string, overrides: Partial<FindOptions> = {}): RegExp {
  const pattern = compileFind(options(find, overrides));
  if (!pattern?.ok) throw new Error("expected a valid pattern");
  return pattern.regexp;
}

const texts = (text: string, pattern: RegExp) =>
  findAll(text, pattern).map((match) => text.slice(match.from, match.to));

describe("compileFind", () => {
  it("returns nothing for an empty search", () => {
    expect(compileFind(options(""))).toBeNull();
  });

  it("ignores case unless asked to match it", () => {
    expect(texts("Cat cat CAT", compiled("cat"))).toEqual(["Cat", "cat", "CAT"]);
    expect(texts("Cat cat CAT", compiled("cat", { matchCase: true }))).toEqual(["cat"]);
  });

  it("treats regex characters literally outside regex mode", () => {
    expect(texts("a.b axb (x)", compiled("a.b"))).toEqual(["a.b"]);
    expect(texts("cost $5 (x)", compiled("$5 (x)"))).toEqual(["$5 (x)"]);
  });

  it("matches whole words only, including non-Latin words", () => {
    const pattern = compiled("cat", { wholeWord: true });
    expect(texts("cat category bobcat cat_x cat.", pattern)).toEqual(["cat", "cat"]);
    expect(texts("über überall Über", compiled("über", { wholeWord: true }))).toEqual([
      "über",
      "Über",
    ]);
    expect(texts("café cafés", compiled("café", { wholeWord: true }))).toEqual(["café"]);
  });

  it("compiles a regex and reports an invalid one", () => {
    expect(texts("a1 b22 c", compiled("[a-z]\\d+", { regex: true }))).toEqual(["a1", "b22"]);
    const invalid = compileFind(options("(unclosed", { regex: true }));
    expect(invalid).toMatchObject({ ok: false });
    expect(invalid && !invalid.ok && invalid.error).toMatch(/\S/);
    expect(invalid && !invalid.ok && invalid.error).not.toMatch(/^Invalid regular expression/);
  });

  it("anchors ^ and $ to each line in regex mode", () => {
    expect(texts("- one\n- two", compiled("^- ", { regex: true }))).toEqual(["- ", "- "]);
  });

  it("combines whole word with a regex alternation", () => {
    expect(texts("cat dog catdog", compiled("cat|dog", { regex: true, wholeWord: true }))).toEqual([
      "cat",
      "dog",
    ]);
  });
});

describe("findAll", () => {
  it("returns offsets and capture groups", () => {
    const [match] = findAll("- John Smith", compiled("(?<first>\\w+) (\\w+)", { regex: true }));
    expect(match).toMatchObject({ from: 2, to: 12, groups: ["John", "Smith"] });
    expect(match.named).toEqual({ first: "John" });
  });

  it("skips zero-length matches without looping forever", () => {
    expect(findAll("abc", compiled("x*", { regex: true }))).toEqual([]);
    expect(texts("aa b aaa", compiled("a*", { regex: true }))).toEqual(["aa", "aaa"]);
    expect(findAll("😀😀", compiled("(?=😀)", { regex: true }))).toEqual([]);
  });

  it("stops at the limit", () => {
    expect(findAll("a a a a", compiled("a"), 2)).toHaveLength(2);
  });

  it("finds text beside astral characters with correct offsets", () => {
    const text = "😀 naïve 😀 NAÏVE";
    const matches = findAll(text, compiled("naïve"));
    expect(matches.map(({ from, to }) => [from, to])).toEqual([
      [3, 8],
      [12, 17],
    ]);
  });
});

describe("expandReplacement", () => {
  const text = "John Smith";
  const [match] = findAll(text, compiled("(?<first>\\w+) (\\w+)", { regex: true }));

  it("leaves the template alone outside regex mode", () => {
    expect(expandReplacement("$2, $1 $$", match, text, false)).toBe("$2, $1 $$");
  });

  it("substitutes numbered and named groups, the match, and escaped dollars", () => {
    expect(expandReplacement("$2, $1", match, text, true)).toBe("Smith, John");
    expect(expandReplacement("$<first>!", match, text, true)).toBe("John!");
    expect(expandReplacement("[$&] costs $$5", match, text, true)).toBe("[John Smith] costs $5");
  });

  it("keeps references to groups that do not exist as written", () => {
    expect(expandReplacement("$3 $0 $", match, text, true)).toBe("$3 $0 $");
    expect(expandReplacement("$<nope>", match, text, true)).toBe("");
    expect(expandReplacement("$<open", match, text, true)).toBe("$<open");
  });

  it("reads two-digit groups when they exist and falls back to one digit", () => {
    const many = findAll(
      "abcdefghijk",
      compiled("(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)(k)", { regex: true }),
    )[0];
    expect(expandReplacement("$11-$10-$1", many, "abcdefghijk", true)).toBe("k-j-a");
    expect(expandReplacement("$12", many, "abcdefghijk", true)).toBe("a2");
  });

  it("substitutes the text before and after the match", () => {
    const [mid] = findAll("one two three", compiled("two"));
    expect(expandReplacement("<$`|$'>", mid, "one two three", true)).toBe("<one | three>");
  });

  it("treats an unmatched optional group as empty", () => {
    const [optional] = findAll("ab", compiled("a(x)?b", { regex: true }));
    expect(expandReplacement("[$1]", optional, "ab", true)).toBe("[]");
  });
});

describe("planReplacement", () => {
  it("replaces several matches on one line with correct offsets", () => {
    const text = "cat and cat\nno cats here? cat";
    const matches = findAll(text, compiled("cat", { wholeWord: true }));
    const plan = planReplacement(text, matches, "dog", false);
    expect(plan.text).toBe("dog and dog\nno cats here? dog");
    expect(plan.count).toBe(3);
    expect(plan.edits).toEqual([
      { from: 0, to: 3, insert: "dog" },
      { from: 8, to: 11, insert: "dog" },
      { from: 26, to: 29, insert: "dog" },
    ]);
    expect(applyTextEdits(text, plan.edits)).toBe(plan.text);
  });

  it("leaves excluded matches untouched", () => {
    const text = "a1 a2 a3";
    const matches = findAll(text, compiled("a(\\d)", { regex: true }));
    const plan = planReplacement(text, matches, "b$1", true, (index) => index !== 1);
    expect(plan.text).toBe("b1 a2 b3");
    expect(plan.count).toBe(2);
  });

  it("handles replacements of different lengths, including empty ones", () => {
    const text = "x-y-z";
    const matches = findAll(text, compiled("-"));
    expect(planReplacement(text, matches, "", false).text).toBe("xyz");
    expect(planReplacement(text, matches, " -- ", false).text).toBe("x -- y -- z");
  });

  it("treats frontmatter as ordinary text", () => {
    const text = "---\ntags: [draft]\n---\n\nA draft.";
    const plan = planReplacement(text, findAll(text, compiled("draft")), "final", false);
    expect(plan.text).toBe("---\ntags: [final]\n---\n\nA final.");
  });

  it("returns the text unchanged when everything is excluded", () => {
    const text = "aaa";
    const plan = planReplacement(text, findAll(text, compiled("a")), "b", false, () => false);
    expect(plan).toEqual({ text, edits: [], count: 0 });
  });
});

describe("invertEdits", () => {
  it("restores the original text from the replaced one", () => {
    const text = "one two one three one";
    const plan = planReplacement(text, findAll(text, compiled("one")), "1️⃣ longer", false);
    const inverse = invertEdits(text, plan.edits);
    expect(applyTextEdits(plan.text, inverse)).toBe(text);
  });

  it("restores deletions", () => {
    const text = "a, b, c";
    const plan = planReplacement(text, findAll(text, compiled(", ")), "", false);
    expect(applyTextEdits(plan.text, invertEdits(text, plan.edits))).toBe(text);
  });
});

describe("rebaseEdits", () => {
  const original = "alpha beta gamma beta delta";
  const plan = planReplacement(original, findAll(original, compiled("beta")), "BETA", false);
  const inverse = invertEdits(original, plan.edits);

  it("keeps edits as they are when nothing changed", () => {
    expect(rebaseEdits(inverse, plan.text, plan.text)).toEqual({ edits: inverse, skipped: 0 });
  });

  it("shifts edits after a later change and keeps those before it", () => {
    const current = `START ${plan.text}`;
    const shifted = rebaseEdits(inverse, plan.text, current);
    expect(shifted.skipped).toBe(0);
    expect(applyTextEdits(current, shifted.edits)).toBe(`START ${original}`);
    const appended = `${plan.text} END`;
    const kept = rebaseEdits(inverse, plan.text, appended);
    expect(applyTextEdits(appended, kept.edits)).toBe(`${original} END`);
  });

  it("skips edits whose text was changed since and reverts the rest", () => {
    const current = plan.text.replace("gamma BETA", "gamma beta!");
    const result = rebaseEdits(inverse, plan.text, current);
    expect(result.skipped).toBe(1);
    expect(applyTextEdits(current, result.edits)).toBe("alpha beta gamma beta! delta");
  });
});

describe("scanDocuments", () => {
  const items = [
    { id: "a", title: "A", text: "needle one" },
    { id: "b", title: "B", text: "nothing" },
    { id: "c", title: "C", text: "needle needle" },
  ];

  it("scans in slices on the scheduler and reports when done", () => {
    const queue: (() => void)[] = [];
    const schedule = (run: () => void) => {
      queue.push(run);
      return () => {};
    };
    let clock = 0;
    const chunks: [string[], boolean][] = [];
    scanDocuments(
      items,
      compiled("needle"),
      (found, done) => chunks.push([found.map((doc) => `${doc.id}:${doc.matches.length}`), done]),
      { schedule, sliceMs: 1, now: () => clock++ },
    );
    expect(chunks).toEqual([]);
    while (queue.length > 0) queue.shift()!();
    expect(chunks).toEqual([
      [["a:1"], false],
      [[], false],
      [["c:2"], true],
    ]);
  });

  it("stops when cancelled", () => {
    vi.useFakeTimers();
    const onChunk = vi.fn();
    const cancel = scanDocuments(items, compiled("needle"), onChunk);
    cancel();
    vi.runAllTimers();
    expect(onChunk).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("reports an empty library as done", () => {
    vi.useFakeTimers();
    const onChunk = vi.fn();
    scanDocuments([], compiled("needle"), onChunk);
    vi.runAllTimers();
    expect(onChunk).toHaveBeenCalledWith([], true);
    vi.useRealTimers();
  });
});

describe("shiftRange", () => {
  it("moves an untouched range by the edits before it", () => {
    const text = "cat dog cat bird cat";
    const matches = findAll(text, compiled("cat"));
    const plan = planReplacement(text, matches, "lion", false, (index) => index !== 1);
    const [from, to] = shiftRange(matches[1].from, matches[1].to, plan.edits);
    expect(plan.text.slice(from, to)).toBe("cat");
    expect(shiftRange(0, 3, [])).toEqual([0, 3]);
  });
});
