import { ensureSyntaxTree, syntaxTree, syntaxTreeAvailable } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { LOCAL_LINK_ATTR } from "~/lib/markdown/href";
import { createEditorExtensions } from "./extensions";
import { linkHrefAt } from "./follow-links";
import {
  cleanUrl,
  isBareUrl,
  linkHref,
  linkReferences,
  REFERENCE_PARSE_BUDGET_MS,
  referenceParsing,
} from "./link-destination";
import { livePreview } from "./live-preview";

const budget = vi.hoisted(() => ({ exhausted: false, referenceBudgetMs: 0 }));

vi.mock("@codemirror/language", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@codemirror/language")>();
  return {
    ...actual,
    ensureSyntaxTree: (...args: Parameters<typeof actual.ensureSyntaxTree>) =>
      budget.exhausted &&
      args[2] === budget.referenceBudgetMs &&
      !actual.syntaxTreeAvailable(args[0], args[1])
        ? null
        : actual.ensureSyntaxTree(...args),
  };
});

budget.referenceBudgetMs = REFERENCE_PARSE_BUDGET_MS;

let view: EditorView | undefined;

afterEach(() => {
  budget.exhausted = false;
  view?.destroy();
  view = undefined;
});

const FAR_TABLE = ["| Where |", "| --- |", "| [Table far][Far  Away] |"].join("\n");

function longDocument(
  paragraphs = 5000,
  line = "keeps the parser busy with a line of plain prose.",
): string {
  const filler = Array.from({ length: paragraphs }, (_, index) => `Paragraph ${index} ${line}\n`);
  return [
    "Read [the far note][far away] first.",
    "",
    FAR_TABLE,
    "",
    ...filler,
    "[Far Away]: Far%20away.md",
  ].join("\n");
}

function firstLink(state: EditorState): ReturnType<typeof syntaxTree>["topNode"] {
  let link: ReturnType<typeof syntaxTree>["topNode"] | null = null;
  syntaxTree(state).iterate({
    enter: (node) => {
      if (link) return false;
      if (node.name === "Link") link = node.node;
    },
  });
  if (!link) throw new Error("no link");
  return link;
}

function hrefs(doc: string): string[] {
  const state = EditorState.create({ doc, extensions: createEditorExtensions() });
  const found: string[] = [];
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name === "Link" || node.name === "Autolink" || isBareUrl(node.node)) {
        found.push(linkHref(state, node.node));
      }
    },
  });
  return found;
}

describe("cleanUrl", () => {
  it("trims and drops angle brackets", () => {
    expect(cleanUrl("  <a b.md> ")).toBe("a b.md");
    expect(cleanUrl("a.md")).toBe("a.md");
  });
});

describe("linkHref", () => {
  it("resolves inline, angle-bracket, and reference destinations", () => {
    expect(
      hrefs(
        [
          "[a](A.md) [b](<B file.md>) [c][Ref  One] [Ref Two][] [ref two] [d][none]",
          "",
          "[ref one]: C.md",
          "[ref two]: <D file.md>",
          "[ref one]: ignored.md",
        ].join("\n"),
      ),
    ).toEqual(["A.md", "B file.md", "C.md", "D file.md", "D file.md", ""]);
  });

  it("adds mailto to a bare email autolink and keeps URL autolinks", () => {
    expect(hrefs("<me@example.com> <https://user@example.com> <mailto:a@b.c>")).toEqual([
      "mailto:me@example.com",
      "https://user@example.com",
      "mailto:a@b.c",
    ]);
  });

  it("links bare URLs, www addresses, and emails pasted into text", () => {
    expect(hrefs("See https://example.com/a?b=1, www.example.org and me@example.com.")).toEqual([
      "https://example.com/a?b=1",
      "https://www.example.org",
      "mailto:me@example.com",
    ]);
  });
});

describe("isBareUrl", () => {
  it("is true only for a URL outside a link, image, autolink, or reference", () => {
    const doc =
      "https://a.example [l](https://b.example) ![i](c.png) <https://d.example>\n\n[r]: e.md";
    const state = EditorState.create({ doc, extensions: createEditorExtensions() });
    const bare: string[] = [];
    syntaxTree(state).iterate({
      enter: (node) => {
        if (isBareUrl(node.node)) bare.push(state.sliceDoc(node.from, node.to));
      },
    });
    expect(bare).toEqual(["https://a.example"]);
  });

  it("is false for a URL nested under emphasis in link text, and true under plain emphasis", () => {
    const doc = "[*www.a.example*](Notes.md) *www.b.example*";
    const state = EditorState.create({ doc, extensions: createEditorExtensions() });
    const bare: string[] = [];
    syntaxTree(state).iterate({
      enter: (node) => {
        if (isBareUrl(node.node)) bare.push(state.sliceDoc(node.from, node.to));
      },
    });
    expect(bare).toEqual(["www.b.example"]);
  });
});

describe("reference definitions", () => {
  it("ignores definitions inside fenced and indented code", () => {
    expect(
      hrefs(
        [
          "[a][x] [b][y]",
          "",
          "```md",
          "[x]: fenced.md",
          "[y]: fenced.md",
          "```",
          "",
          "~~~",
          "[y]: tilde.md",
          "~~~",
          "",
          "    [y]: indented.md",
          "",
          "[x]: real.md",
        ].join("\n"),
      ),
    ).toEqual(["real.md", ""]);
  });

  it("matches labels case-insensitively with collapsed whitespace and Unicode case folding", () => {
    expect(
      hrefs(
        [
          "[one][FOO \t  bar] [Foo Bar][] [ẞ] [three][ss]",
          "",
          "[foo bar]: spaced.md",
          "[SS]: folded.md",
        ].join("\n"),
      ),
    ).toEqual(["spaced.md", "spaced.md", "folded.md", "folded.md"]);
  });
});

describe("reference links in long documents", () => {
  it("resolves a definition thousands of lines below the parsed region", () => {
    const doc = longDocument(1500, "");
    const state = EditorState.create({ doc, extensions: createEditorExtensions() });
    expect(doc.split("\n").length).toBeGreaterThan(3000);
    expect(syntaxTreeAvailable(state)).toBe(false);
    expect(linkHref(state, firstLink(state))).toBe("Far%20away.md");
  });

  it("does not keep a partial answer once the parse completes", () => {
    budget.exhausted = true;
    const state = EditorState.create({ doc: longDocument(), extensions: createEditorExtensions() });
    expect(linkHref(state, firstLink(state))).toBe("");
    expect(linkReferences(state).size).toBe(0);
    expect(ensureSyntaxTree(state, state.doc.length, 1e9)).not.toBeNull();
    expect(linkHref(state, firstLink(state))).toBe("Far%20away.md");
    const next = state.update({ selection: { anchor: 1 } }).state;
    expect(linkHref(next, firstLink(next))).toBe("Far%20away.md");
  });

  it("finishes parsing in a mounted view and redraws links built from the tree", async () => {
    budget.exhausted = true;
    const doc = longDocument();
    view = new EditorView({
      state: EditorState.create({ doc, extensions: [...createEditorExtensions(), livePreview] }),
      parent: document.body,
    });
    const editor = view;
    const position = doc.indexOf("the far note");
    const tableHref = () =>
      editor.contentDOM.querySelector(`[${LOCAL_LINK_ATTR}]`)?.getAttribute(LOCAL_LINK_ATTR);
    expect(syntaxTreeAvailable(editor.state)).toBe(false);
    expect(linkHrefAt(editor.state, position)).toBeNull();
    expect(tableHref()).toBeUndefined();
    await vi.waitFor(() => expect(syntaxTreeAvailable(editor.state)).toBe(true), {
      timeout: 4000,
    });
    expect(syntaxTree(editor.state).length).toBe(doc.length);
    expect(linkHrefAt(editor.state, position)).toBe("Far%20away.md");
    await vi.waitFor(() => expect(tableHref()).toBe("Far%20away.md"));
  });

  it("schedules no work without a language", async () => {
    view = new EditorView({ doc: "[a]\n\n[a]: b.md", extensions: [referenceParsing] });
    const dispatch = vi.spyOn(view, "dispatch");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(dispatch).not.toHaveBeenCalled();
  });
});
