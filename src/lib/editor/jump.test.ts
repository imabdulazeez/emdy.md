import { getSearchQuery } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createEditorExtensions } from "./extensions";
import { readOnlyPreview } from "./follow-links";
import {
  isRangeVisible,
  JUMP_FLASH_MS,
  jumpFlash,
  jumpHighlight,
  keepRangeInView,
  locateOccurrence,
  revealMatch,
} from "./jump";

let view: EditorView | undefined;

function mount(doc: string, readOnly = false) {
  view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [...createEditorExtensions(), jumpHighlight, readOnly ? readOnlyPreview : []],
    }),
    parent: document.body,
  });
  return view;
}

afterEach(() => {
  view?.destroy();
  view = undefined;
  vi.useRealTimers();
});

describe("locateOccurrence", () => {
  const text = "one Needle, two needle, three NEEDLE";

  it("finds the requested occurrence", () => {
    expect(locateOccurrence(text, "needle", 0)).toEqual({ from: 4, to: 10 });
    expect(locateOccurrence(text, "needle", 2)).toEqual({ from: 30, to: 36 });
  });

  it("falls back to the last occurrence when the text has fewer", () => {
    expect(locateOccurrence(text, "needle", 9)).toEqual({ from: 30, to: 36 });
  });

  it("returns nothing when the query is gone or blank", () => {
    expect(locateOccurrence(text, "haystack", 0)).toBeNull();
    expect(locateOccurrence(text, " ", 0)).toBeNull();
  });
});

describe("revealMatch", () => {
  it("selects the occurrence and seeds the search query in an editable view", () => {
    const editor = mount("alpha\nbeta gamma\nbeta");
    const range = revealMatch(editor, { query: "beta", occurrence: 1, select: true });
    expect(range).toEqual({ from: 17, to: 21 });
    expect(editor.state.selection.main).toMatchObject({ anchor: 17, head: 21 });
    const query = getSearchQuery(editor.state);
    expect(query.search).toBe("beta");
    expect(query.regexp).toBe(false);
    expect(query.caseSensitive).toBe(false);
    expect(jumpFlash(editor.state)).toBeNull();
  });

  it("uses a whitespace-tolerant regex query for a multi-word search", () => {
    const editor = mount("say hello\n world");
    const range = revealMatch(editor, { query: "hello world", occurrence: 0, select: true });
    expect(range).toEqual({ from: 4, to: 16 });
    expect(getSearchQuery(editor.state)).toMatchObject({ search: "hello\\s+world", regexp: true });
  });

  it("flashes the match without moving the selection in a read-only view", () => {
    vi.useFakeTimers();
    const editor = mount("alpha beta", true);
    revealMatch(editor, { query: "beta", occurrence: 0, select: false });
    expect(editor.state.selection.main.head).toBe(0);
    expect(jumpFlash(editor.state)).toEqual({ from: 6, to: 10 });
    expect(editor.contentDOM.querySelector("[data-jump-flash]")?.textContent).toBe("beta");
    vi.advanceTimersByTime(JUMP_FLASH_MS);
    expect(jumpFlash(editor.state)).toBeNull();
  });

  it("keeps the flash on its text when the document changes", () => {
    const editor = mount("alpha beta");
    revealMatch(editor, { query: "beta", occurrence: 0, select: false });
    editor.dispatch({ changes: { from: 0, insert: "xx " } });
    expect(jumpFlash(editor.state)).toEqual({ from: 9, to: 13 });
  });

  it("still seeds the query when the text no longer contains a match", () => {
    const editor = mount("nothing here");
    expect(revealMatch(editor, { query: "needle", occurrence: 0, select: true })).toBeNull();
    expect(getSearchQuery(editor.state).search).toBe("needle");
  });
});

describe("keepRangeInView", () => {
  it("leaves the view alone when the range is visible or out of bounds", () => {
    const editor = mount("short");
    const dispatch = vi.spyOn(editor, "dispatch");
    vi.spyOn(editor, "coordsAtPos").mockReturnValue({ top: 0, bottom: 0, left: 0, right: 0 });
    expect(isRangeVisible(editor, { from: 0, to: 1 })).toBe(true);
    keepRangeInView(editor, { from: 0, to: 1 });
    keepRangeInView(editor, { from: 99, to: 100 });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("scrolls when the range is outside the scroller", () => {
    const editor = mount("short");
    const dispatch = vi.spyOn(editor, "dispatch");
    vi.spyOn(editor, "coordsAtPos").mockReturnValue({ top: 500, bottom: 520, left: 0, right: 0 });
    keepRangeInView(editor, { from: 0, to: 1 });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});
