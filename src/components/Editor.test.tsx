import { isolateHistory, undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { render, screen, waitFor, within } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { TEST_DOCUMENTS } from "~/test-documents";
import { createSignal, flush } from "solid-js";
import { cursor, resetCursorState } from "~/state/cursor";
import {
  activeDocumentId,
  createDocument,
  deleteDocument,
  docText,
  documents,
  findDocument,
  openDocument,
  resetDocumentState,
  saveDocumentText,
  setDocText,
  updateDocumentText,
} from "~/state/document";
import { editorApi, resetEditorApiState } from "~/state/editor-api";
import { activeFormats, resetFormattingState } from "~/state/formatting";
import { pendingReveal, requestReveal, resetJumpState } from "~/state/jump";
import { jumpFlash } from "~/lib/editor/jump";
import { getSearchQuery } from "@codemirror/search";
import { resetRulersState, setShowRulers } from "~/state/rulers";
import { outline, outlineDocumentId, resetStatsState } from "~/state/stats";
import { indexTags, resetTagState, tagFilter } from "~/state/tags";
import { editorFocusRequested, requestEditorFocus, resetUiState, sidebarOpen } from "~/state/ui";
import {
  anchoredLine,
  anchorViewportLine,
  resetViewportState,
  setViewportLine,
  viewportLine,
} from "~/state/viewport";
import { documentPosition, resetWorkspaceState, savePosition } from "~/state/workspace";
import Editor, { SNAPSHOT_DEBOUNCE_MS } from "./Editor";

beforeEach(() => resetDocumentState(TEST_DOCUMENTS));

afterEach(() => {
  resetDocumentState(TEST_DOCUMENTS);
  resetCursorState();
  resetEditorApiState();
  resetFormattingState();
  resetRulersState();
  resetStatsState();
  resetViewportState();
  resetWorkspaceState();
  resetUiState();
  resetJumpState();
  resetTagState();
  vi.useRealTimers();
});

function viewOf() {
  const content = screen.getByTestId("editor").querySelector<HTMLElement>(".cm-content")!;
  return EditorView.findFromDOM(content)!;
}

describe("Editor", () => {
  it("reports the reading position while scrolling", async () => {
    flush(() => setDocText("# One\n\ntext\n\n## Two"));
    render(() => <Editor />);
    expect(viewportLine()).toBe(0);
    viewOf().scrollDOM.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(viewportLine()).toBeGreaterThan(0);
  });

  it("renders the read-only preview with the editable preview's widgets and no way to edit", async () => {
    const user = userEvent.setup();
    const text = "# Title\n\n- [ ] task\n\n```ts\nconst a = 1;\n```";
    flush(() => setDocText(text));
    render(() => <Editor mode="reader" />);
    const host = screen.getByTestId("editor");
    expect(host).toHaveAttribute("data-editor-mode", "preview");
    expect(host).toHaveAttribute("data-readonly", "true");
    const content = screen.getByRole("document", { name: "Preview" });
    expect(content).toHaveAttribute("contenteditable", "false");
    expect(within(content).getByRole("heading", { level: 1, name: "Title" })).toBeInTheDocument();
    expect(content).toHaveAttribute("aria-readonly", "true");
    expect(within(content).getByText("ts")).toHaveClass("cm-live-language");
    expect(within(content).getByRole("button", { name: "Copy code" })).toBeInTheDocument();
    const task = within(content).getByRole("checkbox", { name: "Open task" });
    expect(task).toHaveAttribute("aria-disabled", "true");
    await user.click(task);
    expect(task).not.toBeChecked();
    expect(
      editorApi()!.runCommand(({ state, dispatch }) => {
        dispatch(state.update({ changes: { from: 0, insert: "x" } }));
        return true;
      }),
    ).toBe(false);
    expect(viewOf().state.doc.toString()).toBe(text);
    expect(screen.queryByText("Start writing…")).toBeNull();
  });

  it("shows tags in the preview and filters the sidebar by a clicked tag", async () => {
    const user = userEvent.setup();
    flush(() => setDocText("Plan for #Work today"));
    render(() => <Editor mode="reader" />);
    const tag = within(screen.getByRole("document", { name: "Preview" })).getByRole("button", {
      name: "#Work",
    });
    expect(tag).toHaveClass("cm-tag");
    await user.click(tag);
    expect(tagFilter()).toBe("work");
    expect(sidebarOpen()).toBe(true);
  });

  it("offers library tags in the composer", async () => {
    flush(() => indexTags([{ id: "other1", text: "#roadmap" }]));
    flush(() => setDocText("Next #road"));
    render(() => <Editor />);
    const view = viewOf();
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    view.focus();
    view.dispatch({
      changes: { from: view.state.doc.length, insert: "m" },
      userEvent: "input.type",
    });
    await waitFor(() =>
      expect(document.querySelector(".cm-tooltip-autocomplete")).toHaveTextContent("#roadmap"),
    );
  });

  it("mounts CodeMirror with visible Markdown syntax", () => {
    flush(() => setDocText("cursor\n\n# **Hello**\n\n- [ ] task\n\n[link](https://example.com)"));
    render(() => <Editor />);
    expect(screen.getByTestId("editor")).toHaveAttribute("data-editor-mode", "source");
    const textbox = screen.getByRole("textbox", { name: "Markdown editor" });
    const lines = [...textbox.querySelectorAll(".cm-line")].map((line) => line.textContent);
    expect(lines).toContain("# **Hello**");
    expect(lines).toContain("- [ ] task");
    expect(lines).toContain("[link](https://example.com)");
    expect(textbox.querySelector("input")).toBeNull();
    expect(textbox.querySelector("[class*='cm-md-'], [class*='cm-code-']")).toBeNull();
    expect(viewOf().state.doc.toString()).toBe(
      "cursor\n\n# **Hello**\n\n- [ ] task\n\n[link](https://example.com)",
    );
  });

  it("switches presentation with the mode prop", () => {
    const [mode, setMode] = createSignal<"editor" | "preview" | "reader">("editor");
    render(() => <Editor mode={mode()} />);
    expect(screen.getByTestId("editor")).toHaveAttribute("data-editor-mode", "source");
    flush(() => setMode("preview"));
    expect(screen.getByTestId("editor")).toHaveAttribute("data-editor-mode", "preview");
    flush(() => setMode("reader"));
    expect(screen.getByTestId("editor")).toHaveAttribute("data-editor-mode", "preview");
    expect(screen.getByTestId("editor")).toHaveAttribute("data-readonly", "true");
    expect(viewOf().state.readOnly).toBe(true);
    flush(() => setMode("preview"));
    expect(screen.getByTestId("editor")).not.toHaveAttribute("data-readonly");
    expect(viewOf().state.readOnly).toBe(false);
  });

  it("opens a document it has not shown before at the top", () => {
    render(() => <Editor mode="reader" />);
    const scroller = viewOf().scrollDOM;
    scroller.scrollTop = 500;
    const next = TEST_DOCUMENTS.find((doc) => doc.id !== activeDocumentId())!.id;
    flush(() => openDocument(next));
    expect(scroller.scrollTop).toBe(0);
  });

  it("scrolls to the very top for a line in the document's first block", () => {
    flush(() => setDocText("# One\n\ntext\n\n## Two"));
    render(() => <Editor mode="reader" />);
    const scroller = viewOf().scrollDOM;
    scroller.scrollTop = 300;
    editorApi()!.scrollToLine(1);
    expect(scroller.scrollTop).toBe(0);
    expect(viewOf().state.selection.main.head).toBe(0);
  });

  it("lets go of a jumped-to line as soon as the reader scrolls", () => {
    flush(() => setDocText("# One\n\ntext\n\n## Two\n\nmore"));
    render(() => <Editor mode="reader" />);
    flush(() => anchorViewportLine(5));
    editorApi()!.scrollToLine(5);
    expect(anchoredLine()).toBe(5);
    viewOf().scrollDOM.dispatchEvent(new WheelEvent("wheel", { deltaY: -100 }));
    flush();
    expect(anchoredLine()).toBe(0);

    flush(() => anchorViewportLine(5));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp" }));
    flush();
    expect(anchoredLine()).toBe(0);

    flush(() => anchorViewportLine(5));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    flush();
    expect(anchoredLine()).toBe(5);
  });

  it("keeps a jumped-to line when caret keys move within the editable preview", () => {
    flush(() => setDocText("# One\n\ntext\n\n## Two\n\nmore"));
    render(() => <Editor mode="preview" />);
    flush(() => anchorViewportLine(5));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "End" }));
    flush();
    expect(anchoredLine()).toBe(5);
  });

  it("applies the current mode to a document restored from the session", () => {
    const [mode, setMode] = createSignal<"editor" | "preview" | "reader">("preview");
    render(() => <Editor mode={mode()} />);
    const first = activeDocumentId();
    const second = TEST_DOCUMENTS.find((doc) => doc.id !== first)!.id;
    flush(() => openDocument(second));
    flush(() => setMode("reader"));
    flush(() => openDocument(first));
    expect(viewOf().state.readOnly).toBe(true);
  });

  it("opens the table copy menu from a rendered table in editable preview", async () => {
    const user = userEvent.setup();
    flush(() => setDocText("Intro\n\n| a | b |\n| - | - |\n| 1, 2 | x |"));
    render(() => <Editor mode="preview" />);
    await user.click(screen.getByRole("button", { name: "Copy table" }));
    const menu = await screen.findByRole("menu", { name: "Copy table" });
    await user.click(within(menu).getByRole("menuitem", { name: "Copy as CSV" }));
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('a,b\n"1, 2",x'));
    expect(screen.getByRole("status")).toHaveTextContent("Copied table as CSV");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.getByRole("button", { name: "Copy table" })).toHaveFocus();
  });

  it("drops an open table copy menu when the view changes", async () => {
    const user = userEvent.setup();
    const [mode, setMode] = createSignal<"editor" | "preview" | "reader">("preview");
    flush(() => setDocText("| a |\n| - |\n| 1 |"));
    render(() => <Editor mode={mode()} />);
    await user.click(screen.getByRole("button", { name: "Copy table" }));
    await screen.findByRole("menu", { name: "Copy table" });
    flush(() => setMode("editor"));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("publishes a debounced snapshot after edits", () => {
    vi.useFakeTimers();
    flush(() => setDocText("abc"));
    render(() => <Editor />);
    const view = viewOf();
    view.dispatch({ changes: { from: 3, insert: "d" } });
    expect(docText()).toBe("abc");
    vi.advanceTimersByTime(SNAPSHOT_DEBOUNCE_MS - 1);
    expect(docText()).toBe("abc");
    vi.advanceTimersByTime(1);
    flush();
    expect(docText()).toBe("abcd");
    expect(findDocument(activeDocumentId())?.revision).toBe(1);
  });

  it("publishes the outline from the syntax tree and clears it on unmount", async () => {
    flush(() => setDocText("# One\n\ntext\n\n## **Two**"));
    const { unmount } = render(() => <Editor />);
    await waitFor(() =>
      expect(outline()).toEqual([
        { level: 1, text: "One", line: 1 },
        { level: 2, text: "Two", line: 5 },
      ]),
    );
    expect(outlineDocumentId()).toBe(activeDocumentId());
    viewOf().dispatch({ changes: { from: 0, insert: "# Zero\n\n" } });
    await waitFor(() => expect(outline()[0]).toEqual({ level: 1, text: "Zero", line: 1 }));
    unmount();
    flush();
    expect(outline()).toEqual([]);
    expect(outlineDocumentId()).toBeNull();
  });

  it("updates the cursor position", () => {
    flush(() => setDocText("one\ntwo"));
    render(() => <Editor />);
    viewOf().dispatch({ selection: { anchor: 6 } });
    flush();
    expect(cursor()).toEqual({ line: 2, column: 3 });
  });

  it("publishes the active formats at the cursor and clears them on unmount", () => {
    flush(() => setDocText("# Title\n\n- **bold** item"));
    const { unmount } = render(() => <Editor />);
    viewOf().dispatch({ selection: { anchor: 14 } });
    flush();
    expect(activeFormats()).toMatchObject({ bold: true, bulletList: true, heading: 0 });
    viewOf().dispatch({ selection: { anchor: 3 } });
    flush();
    expect(activeFormats()).toMatchObject({ bold: false, bulletList: false, heading: 1 });
    unmount();
    flush();
    expect(activeFormats().heading).toBe(0);
  });

  it("publishes active formats on initial mount", () => {
    flush(() => setDocText("## Heading"));
    render(() => <Editor />);
    expect(activeFormats().heading).toBe(2);
  });

  it("refreshes the active formats when switching documents", () => {
    flush(() => setDocText("## Heading"));
    render(() => <Editor />);
    viewOf().dispatch({ selection: { anchor: 5 } });
    flush();
    expect(activeFormats().heading).toBe(2);
    flush(() => createDocument());
    expect(activeFormats().heading).toBe(0);
  });

  it("registers an editor api that scrolls and focuses", () => {
    flush(() => setDocText("a\nb\nc"));
    render(() => <Editor />);
    const api = editorApi();
    expect(api).not.toBeNull();
    api!.scrollToLine(3);
    expect(viewOf().state.selection.main.head).toBe(4);
    api!.scrollToLine(99);
    expect(viewOf().state.selection.main.head).toBe(4);
    api!.focus();
    expect(api!.getText()).toBe("a\nb\nc");
  });

  it("applies app edits outside the undo history unless asked to make them undoable", () => {
    flush(() => setDocText("one two three"));
    render(() => <Editor />);
    const api = editorApi()!;
    api.applyEdits([{ from: 0, to: 3, insert: "1" }]);
    expect(api.getText()).toBe("1 two three");
    expect(undo(viewOf())).toBe(false);
    api.applyEdits(
      [
        { from: 2, to: 5, insert: "2" },
        { from: 6, to: 11, insert: "3" },
      ],
      { undoable: true },
    );
    expect(api.getText()).toBe("1 2 3");
    expect(undo(viewOf())).toBe(true);
    expect(api.getText()).toBe("1 two three");
  });

  it("takes focus when a new document asks for it", () => {
    render(() => <Editor />);
    const textbox = screen.getByRole("textbox", { name: "Markdown editor" });
    expect(textbox).not.toHaveFocus();
    flush(() => {
      createDocument();
      requestEditorFocus();
    });
    expect(textbox).toHaveFocus();
    expect(editorFocusRequested()).toBe(false);
  });

  it("takes a focus request made before it mounts", () => {
    flush(requestEditorFocus);
    render(() => <Editor />);
    expect(screen.getByRole("textbox", { name: "Markdown editor" })).toHaveFocus();
    expect(editorFocusRequested()).toBe(false);
  });

  it("flushes pending edits and unregisters on unmount", () => {
    vi.useFakeTimers();
    flush(() => setDocText("x"));
    const { unmount } = render(() => <Editor />);
    viewOf().dispatch({ changes: { from: 1, insert: "y" } });
    unmount();
    flush();
    expect(docText()).toBe("xy");
    expect(editorApi()).toBeNull();
  });

  it("loads a document for the first time with the cursor at the start", () => {
    flush(() => setDocText("first\nsecond"));
    render(() => <Editor />);
    viewOf().dispatch({ selection: { anchor: 8 } });
    flush();
    expect(cursor().line).toBe(2);
    const other = documents()[1];
    flush(() => openDocument(other.id));
    expect(viewOf().state.doc.toString()).toBe(other.text);
    expect(cursor()).toEqual({ line: 1, column: 1 });
    flush(() => createDocument());
    expect(viewOf().state.doc.toString()).toBe("");
  });

  it("records the selection and reading line for the open document", async () => {
    const [first, second] = documents();
    flush(() => setDocText("one\ntwo\nthree"));
    render(() => <Editor />);
    viewOf().dispatch({ selection: { anchor: 2, head: 6 } });
    expect(documentPosition(first.id)).toMatchObject({ anchor: 2, head: 6 });
    flush(() => setViewportLine(3));
    expect(documentPosition(first.id)?.line).toBe(3);
    flush(() => openDocument(second.id));
    flush(() => setViewportLine(2));
    expect(documentPosition(second.id)?.line).toBe(2);
    expect(documentPosition(first.id)).toEqual({ anchor: 2, head: 6, line: 3 });
  });

  it("restores a saved selection when a document is opened for the first time", () => {
    const [first, second] = documents();
    flush(() => setDocText("alpha beta"));
    flush(() => savePosition(first.id, { anchor: 6, head: 10, line: 1 }));
    flush(() => savePosition(second.id, { anchor: 4, head: 4, line: 1 }));
    render(() => <Editor />);
    expect(viewOf().state.selection.main.anchor).toBe(6);
    expect(viewOf().state.selection.main.head).toBe(10);
    expect(cursor()).toEqual({ line: 1, column: 11 });
    flush(() => openDocument(second.id));
    expect(viewOf().state.selection.main.head).toBe(4);
    expect(cursor()).toEqual({ line: 1, column: 5 });
  });

  it("clamps a saved selection that no longer fits the document", () => {
    const [first] = documents();
    flush(() => setDocText("ab"));
    flush(() => savePosition(first.id, { anchor: 40, head: 50, line: 99 }));
    render(() => <Editor />);
    expect(viewOf().state.selection.main.anchor).toBe(2);
    expect(viewOf().state.selection.main.head).toBe(2);
  });

  it("shows line numbers and the column ruler only while rulers are on", () => {
    render(() => <Editor />);
    const host = screen.getByTestId("editor");
    expect(host).toHaveAttribute("data-rulers", "false");
    expect(host.querySelector(".cm-lineNumbers")).toBeNull();
    expect(screen.queryByTestId("column-ruler")).toBeNull();
    flush(() => setShowRulers(true));
    expect(host).toHaveAttribute("data-rulers", "true");
    expect(host.querySelector(".cm-lineNumbers")).not.toBeNull();
    expect(screen.getByTestId("column-ruler")).toHaveAttribute("aria-hidden", "true");
    flush(() => setShowRulers(false));
    expect(host).toHaveAttribute("data-rulers", "false");
    expect(host.querySelector(".cm-lineNumbers")).toBeNull();
    expect(screen.queryByTestId("column-ruler")).toBeNull();
  });

  it("drops the column ruler but keeps line numbers in editable preview", () => {
    const [mode, setMode] = createSignal<"editor" | "preview" | "reader">("editor");
    flush(() => setShowRulers(true));
    render(() => <Editor mode={mode()} />);
    const host = screen.getByTestId("editor");
    expect(screen.getByTestId("column-ruler")).toBeInTheDocument();
    flush(() => setMode("preview"));
    expect(host.querySelector(".cm-lineNumbers")).not.toBeNull();
    expect(screen.queryByTestId("column-ruler")).toBeNull();
    flush(() => setMode("editor"));
    expect(screen.getByTestId("column-ruler")).toBeInTheDocument();
  });

  it("applies the current rulers setting to a document restored from its session", () => {
    const [first, second] = documents();
    render(() => <Editor />);
    const host = screen.getByTestId("editor");
    flush(() => openDocument(second.id));
    flush(() => setShowRulers(true));
    expect(host.querySelector(".cm-lineNumbers")).not.toBeNull();
    flush(() => openDocument(first.id));
    expect(host.querySelector(".cm-lineNumbers")).not.toBeNull();
    flush(() => setShowRulers(false));
    flush(() => openDocument(second.id));
    expect(host.querySelector(".cm-lineNumbers")).toBeNull();
    expect(screen.queryByTestId("column-ruler")).toBeNull();
  });

  it("restores text, selection, and undo history when returning to a document", () => {
    vi.useFakeTimers();
    const [first, second] = documents();
    flush(() => setDocText("draft"));
    render(() => <Editor />);
    const isolated = isolateHistory.of("full");
    viewOf().dispatch({ changes: { from: 5, insert: " one" }, annotations: isolated });
    viewOf().dispatch({ changes: { from: 9, insert: " two" }, annotations: isolated });
    viewOf().dispatch({ selection: { anchor: 3 } });
    flush(() => openDocument(second.id));
    expect(viewOf().state.doc.toString()).toBe(second.text);
    flush(() => openDocument(first.id));
    expect(viewOf().state.doc.toString()).toBe("draft one two");
    expect(cursor()).toEqual({ line: 1, column: 4 });
    expect(undo(viewOf())).toBe(true);
    expect(viewOf().state.doc.toString()).toBe("draft one");
    vi.runAllTimers();
    flush();
    expect(findDocument(first.id)?.text).toBe("draft one");
  });

  it("flushes pending edits into the document they belong to before switching", () => {
    vi.useFakeTimers();
    const [first, second] = documents();
    flush(() => setDocText("draft"));
    render(() => <Editor />);
    viewOf().dispatch({ changes: { from: 5, insert: "!" } });
    flush(() => openDocument(second.id));
    expect(findDocument(first.id)?.text).toBe("draft!");
    expect(docText()).toBe(second.text);
    expect(viewOf().state.doc.toString()).toBe(second.text);
    vi.runAllTimers();
    flush();
    expect(findDocument(second.id)?.text).toBe(second.text);
  });

  it("reloads the active document when its text is replaced outside the editor", () => {
    vi.useFakeTimers();
    flush(() => setDocText("typed"));
    render(() => <Editor />);
    const id = activeDocumentId();
    flush(() => saveDocumentText(id, "saved elsewhere"));
    expect(viewOf().state.doc.toString()).toBe("typed");
    flush(() => updateDocumentText(id, "imported"));
    expect(viewOf().state.doc.toString()).toBe("imported");
    expect(undo(viewOf())).toBe(true);
    expect(viewOf().state.doc.toString()).toBe("typed");
    vi.runAllTimers();
    flush();
    expect(findDocument(id)?.text).toBe("typed");
  });

  it("does not resurrect a kept state for a document that was replaced while inactive", () => {
    const [first, second] = documents();
    flush(() => setDocText("draft"));
    render(() => <Editor />);
    flush(() => openDocument(second.id));
    flush(() => updateDocumentText(first.id, "rewritten"));
    flush(() => openDocument(first.id));
    expect(viewOf().state.doc.toString()).toBe("rewritten");
    expect(undo(viewOf())).toBe(false);
  });

  it("forgets kept states for deleted documents", () => {
    const [first, second] = documents();
    flush(() => setDocText("draft"));
    render(() => <Editor />);
    flush(() => openDocument(second.id));
    flush(() => deleteDocument(first.id));
    expect(documents().some((doc) => doc.id === first.id)).toBe(false);
    expect(viewOf().state.doc.toString()).toBe(second.text);
  });
});

describe("Editor reveals a search match", () => {
  const text = "intro line\n\nfirst needle here\n\nmore text\n\nsecond Needle there";

  it("selects the match in the document it opens", () => {
    flush(() => setDocText("nothing here"));
    const target = TEST_DOCUMENTS.find((doc) => doc.id !== activeDocumentId())!.id;
    flush(() => updateDocumentText(target, text));
    render(() => <Editor />);
    flush(() => {
      requestReveal({ documentId: target, query: "needle", occurrence: 0 });
      openDocument(target);
    });
    const view = viewOf();
    expect(view.state.doc.toString()).toBe(text);
    const { from, to } = view.state.selection.main;
    expect(view.state.sliceDoc(from, to)).toBe("needle");
    expect(from).toBe(text.indexOf("needle"));
    expect(getSearchQuery(view.state).search).toBe("needle");
    expect(pendingReveal()).toBeNull();
  });

  it("selects the requested occurrence when the document is already open", () => {
    flush(() => setDocText(text));
    render(() => <Editor mode="preview" />);
    flush(() => requestReveal({ documentId: activeDocumentId(), query: "needle", occurrence: 1 }));
    const { from, to } = viewOf().state.selection.main;
    expect(viewOf().state.sliceDoc(from, to)).toBe("Needle");
    expect(from).toBe(text.lastIndexOf("Needle"));
  });

  it("flashes the match instead of selecting it in the read-only preview", () => {
    flush(() => setDocText(text));
    render(() => <Editor mode="reader" />);
    const before = viewOf().state.selection.main;
    flush(() => requestReveal({ documentId: activeDocumentId(), query: "needle", occurrence: 0 }));
    expect(viewOf().state.selection.main.eq(before)).toBe(true);
    expect(jumpFlash(viewOf().state)).toEqual({
      from: text.indexOf("needle"),
      to: text.indexOf("needle") + 6,
    });
  });

  it("releases an anchored reading line so the match stays in view", () => {
    flush(() => setDocText(text));
    render(() => <Editor />);
    flush(() => anchorViewportLine(3));
    flush(() => requestReveal({ documentId: activeDocumentId(), query: "needle", occurrence: 0 }));
    expect(anchoredLine()).toBe(0);
  });

  it("leaves a request for another document pending", () => {
    render(() => <Editor />);
    const other = TEST_DOCUMENTS.find((doc) => doc.id !== activeDocumentId())!.id;
    flush(() => requestReveal({ documentId: other, query: "a", occurrence: 0 }));
    expect(pendingReveal()?.documentId).toBe(other);
  });

  it("reveals the match in the split pane that shows the document", () => {
    const [focused, background] = TEST_DOCUMENTS;
    flush(() => updateDocumentText(background.id, text));
    render(() => (
      <>
        <div data-testid="pane-focused">
          <Editor documentId={focused.id} active />
        </div>
        <div data-testid="pane-background">
          <Editor documentId={background.id} active={false} />
        </div>
      </>
    ));
    flush(() => requestReveal({ documentId: background.id, query: "needle", occurrence: 0 }));
    const view = EditorView.findFromDOM(
      screen.getByTestId("pane-background").querySelector<HTMLElement>(".cm-content")!,
    )!;
    const { from, to } = view.state.selection.main;
    expect(view.state.sliceDoc(from, to)).toBe("needle");
    expect(pendingReveal()).toBeNull();
  });
});

describe("Editor in a split pane", () => {
  const [focusedDoc, backgroundDoc] = TEST_DOCUMENTS;

  function hostFor(id: string) {
    return screen.getByTestId(`pane-${id}`).querySelector<HTMLElement>(".cm-content")!;
  }

  function viewFor(id: string) {
    return EditorView.findFromDOM(hostFor(id))!;
  }

  function mountPair(active: () => string) {
    return render(() => (
      <>
        <div data-testid={`pane-${focusedDoc.id}`}>
          <Editor documentId={focusedDoc.id} active={active() === focusedDoc.id} />
        </div>
        <div data-testid={`pane-${backgroundDoc.id}`}>
          <Editor documentId={backgroundDoc.id} active={active() === backgroundDoc.id} />
        </div>
      </>
    ));
  }

  it("gives each pane its own mode hint and describes its editor with it", () => {
    mountPair(() => focusedDoc.id);
    const ids = [focusedDoc.id, backgroundDoc.id].map((id) => {
      const hintId = hostFor(id).getAttribute("aria-describedby")!;
      const hint = document.getElementById(hintId);
      expect(hint).not.toBeNull();
      expect(screen.getByTestId(`pane-${id}`).contains(hint)).toBe(true);
      expect(hint).toHaveTextContent("Raw Markdown. Every Markdown marker is visible.");
      return hintId;
    });
    expect(new Set(ids).size).toBe(2);
    expect(document.querySelectorAll(`[id="${ids[0]}"]`)).toHaveLength(1);
    expect(document.querySelectorAll(`[id="${ids[1]}"]`)).toHaveLength(1);
  });

  it("shows each pane's own document", () => {
    mountPair(() => focusedDoc.id);
    expect(viewFor(focusedDoc.id).state.doc.toString()).toBe(focusedDoc.text);
    expect(viewFor(backgroundDoc.id).state.doc.toString()).toBe(backgroundDoc.text);
  });

  it("publishes shared state only from the focused pane", async () => {
    mountPair(() => focusedDoc.id);
    const api = editorApi();
    expect(api?.getText()).toBe(focusedDoc.text);
    await waitFor(() => expect(outlineDocumentId()).toBe(focusedDoc.id));
    const background = viewFor(backgroundDoc.id);
    background.dispatch({ selection: { anchor: 5 } });
    flush();
    expect(cursor()).toEqual({ line: 1, column: 1 });
    expect(documentPosition(backgroundDoc.id)).toMatchObject({ anchor: 5, head: 5 });
    expect(editorApi()).toBe(api);
  });

  it("saves edits in the background pane to its own document", () => {
    vi.useFakeTimers();
    mountPair(() => focusedDoc.id);
    viewFor(backgroundDoc.id).dispatch({ changes: { from: 0, insert: "Side " } });
    vi.advanceTimersByTime(SNAPSHOT_DEBOUNCE_MS);
    flush();
    expect(findDocument(backgroundDoc.id)?.text).toBe(`Side ${backgroundDoc.text}`);
    expect(findDocument(focusedDoc.id)?.text).toBe(focusedDoc.text);
  });

  it("takes over the shared state when its pane gains focus", async () => {
    const [active, setActive] = createSignal(focusedDoc.id);
    mountPair(active);
    flush(() => setActive(backgroundDoc.id));
    expect(editorApi()?.getText()).toBe(backgroundDoc.text);
    await waitFor(() => expect(outlineDocumentId()).toBe(backgroundDoc.id));
    viewFor(backgroundDoc.id).dispatch({ selection: { anchor: 0 } });
    flush();
    expect(cursor()).toEqual({ line: 1, column: 1 });
  });

  it("takes a focus request only in the focused pane", () => {
    const [active, setActive] = createSignal(focusedDoc.id);
    mountPair(active);
    flush(() => setActive(backgroundDoc.id));
    flush(() => requestEditorFocus());
    expect(viewFor(backgroundDoc.id).hasFocus).toBe(true);
    expect(viewFor(focusedDoc.id).hasFocus).toBe(false);
    expect(editorFocusRequested()).toBe(false);
  });

  it("follows a replacement of the background document from disk", () => {
    mountPair(() => focusedDoc.id);
    flush(() => updateDocumentText(backgroundDoc.id, "changed elsewhere"));
    expect(viewFor(backgroundDoc.id).state.doc.toString()).toBe("changed elsewhere");
    expect(viewFor(focusedDoc.id).state.doc.toString()).toBe(focusedDoc.text);
  });

  it("leaves the focused pane's state alone when the background pane unmounts", async () => {
    const [showBackground, setShowBackground] = createSignal(true);
    render(() => (
      <>
        <div data-testid={`pane-${focusedDoc.id}`}>
          <Editor documentId={focusedDoc.id} active />
        </div>
        {showBackground() && (
          <div data-testid={`pane-${backgroundDoc.id}`}>
            <Editor documentId={backgroundDoc.id} active={false} />
          </div>
        )}
      </>
    ));
    await waitFor(() => expect(outlineDocumentId()).toBe(focusedDoc.id));
    const api = editorApi();
    flush(() => setShowBackground(false));
    expect(editorApi()).toBe(api);
    expect(outlineDocumentId()).toBe(focusedDoc.id);
  });

  it("records the background pane's reading line as it scrolls", async () => {
    mountPair(() => focusedDoc.id);
    flush(() => setViewportLine(0));
    viewFor(backgroundDoc.id).scrollDOM.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(documentPosition(backgroundDoc.id)?.line).toBeGreaterThan(0);
    expect(viewportLine()).toBe(0);
  });
});
