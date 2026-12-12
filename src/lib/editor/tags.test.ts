import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { isMacPlatform } from "~/lib/shortcuts";
import { createEditorExtensions } from "./extensions";
import { readOnlyPreview } from "./follow-links";
import { documentTags, TAG_CLASS, tagAt, tagsInRange } from "./tags";

let view: EditorView | undefined;

function stateOf(doc: string): EditorState {
  const state = EditorState.create({ doc, extensions: createEditorExtensions() });
  ensureSyntaxTree(state, state.doc.length, 1_000);
  return state;
}

function mount(doc: string, readOnly = false) {
  const onTag = vi.fn();
  view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [
        ...createEditorExtensions(),
        documentTags(onTag),
        readOnly ? readOnlyPreview : [],
      ],
    }),
    parent: document.body,
  });
  return { view, onTag };
}

function tagElements(editor: EditorView): HTMLElement[] {
  return [...editor.contentDOM.querySelectorAll<HTMLElement>(`.${TAG_CLASS}`)];
}

afterEach(() => {
  view?.destroy();
  view = undefined;
});

describe("tagsInRange", () => {
  it("finds tags in prose with document offsets", () => {
    const doc = "Intro\nPlan #work and #home/garden";
    const state = stateOf(doc);
    expect(tagsInRange(state, 0, doc.length)).toEqual([
      { from: 11, to: 16, name: "work" },
      { from: 21, to: 33, name: "home/garden" },
    ]);
  });

  it("skips headings markers, code, links, URLs, and HTML", () => {
    const doc = [
      "# Heading",
      "`#code` [#link](x) https://x.dev/#frag <b>#bold</b>",
      "```",
      "#fenced",
      "```",
      "<!-- #comment -->",
      "## Title #real",
    ].join("\n");
    const state = stateOf(doc);
    expect(tagsInRange(state, 0, doc.length).map((tag) => tag.name)).toEqual(["bold", "real"]);
  });

  it("skips frontmatter", () => {
    const doc = "---\ntitle: '#no'\ntags: [a]\n---\n#yes";
    expect(tagsInRange(stateOf(doc), 0, doc.length).map((tag) => tag.name)).toEqual(["yes"]);
  });
});

describe("tagAt", () => {
  it("names the tag around a position", () => {
    const state = stateOf("a #tag b");
    expect(tagAt(state, 2)).toBe("tag");
    expect(tagAt(state, 6)).toBe("tag");
    expect(tagAt(state, 0)).toBeNull();
  });
});

describe("documentTags", () => {
  it("marks each tag with its name", () => {
    const { view: editor } = mount("Plan #work and `#code`");
    const tags = tagElements(editor);
    expect(tags.map((tag) => [tag.textContent, tag.dataset.tag])).toEqual([["#work", "work"]]);
    expect(tags[0].getAttribute("role")).toBeNull();
  });

  it("updates marks as the text changes", () => {
    const { view: editor } = mount("Plan");
    editor.dispatch({ changes: { from: 4, insert: " #new" } });
    expect(tagElements(editor).map((tag) => tag.dataset.tag)).toEqual(["new"]);
  });

  it("follows a Mod-click in an editable view and ignores a plain click", () => {
    const { view: editor, onTag } = mount("Plan #work");
    const tag = tagElements(editor)[0];
    tag.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    tag.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(onTag).not.toHaveBeenCalled();
    const mac = isMacPlatform();
    const event = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      metaKey: mac,
      ctrlKey: !mac,
    });
    tag.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(onTag).toHaveBeenCalledWith("work");
  });

  it("follows a click, Enter, and Space in the read-only preview", () => {
    const { view: editor, onTag } = mount("Plan #work", true);
    const tag = tagElements(editor)[0];
    expect(tag.getAttribute("role")).toBe("button");
    expect(tag.getAttribute("tabindex")).toBe("0");
    tag.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(onTag).toHaveBeenCalledWith("work");
    tag.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    expect(onTag).toHaveBeenCalledTimes(2);
    const space = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    tag.dispatchEvent(space);
    expect(space.defaultPrevented).toBe(true);
    expect(onTag).toHaveBeenCalledTimes(3);
  });

  it("ignores clicks away from a tag", () => {
    const { view: editor, onTag } = mount("Plan #work", true);
    editor.contentDOM.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(onTag).not.toHaveBeenCalled();
  });
});
