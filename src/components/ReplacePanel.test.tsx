import { render, screen, waitFor, within } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { applyTextEdits, type TextEdit } from "~/lib/markdown/document-links";
import { findDocument, resetDocumentState } from "~/state/document";
import { registerLiveEditor, resetEditorApiState, type EditorApi } from "~/state/editor-api";
import { lastReplacement, resetReplaceState } from "~/state/replace";
import { resetUndoNoticeState, undoNotice } from "~/state/undo-notice";
import ReplacePanel, { SHOWN_MATCHES } from "./ReplacePanel";

const DOCS = [
  { id: "alpha1", title: "Alpha", text: "red fish, red boat\nblue red" },
  { id: "beta22", title: "Beta", text: "---\ncolor: red\n---\nA red door." },
  { id: "gamma3", title: "Gamma", text: "nothing to see" },
];

beforeEach(() => {
  flush(() => resetDocumentState(DOCS));
});

afterEach(() => {
  resetReplaceState();
  resetUndoNoticeState();
  resetEditorApiState();
  flush(() => resetDocumentState([]));
});

function mount(initialFind = "red") {
  const onClose = vi.fn();
  const trigger = document.createElement("button");
  document.body.append(trigger);
  const result = render(() => (
    <ReplacePanel initialFind={initialFind} returnFocus={trigger} onClose={onClose} />
  ));
  return { ...result, onClose, trigger };
}

const findBox = () => screen.getByRole("textbox", { name: "Find" });
const replaceBox = () => screen.getByRole("textbox", { name: "Replace with" });
const status = () => screen.getAllByRole("status")[0];
const group = (title: string) => screen.getByRole("list", { name: title });
const replaceAll = () => screen.getByRole("button", { name: "Replace all…" });

async function settled(text: string) {
  await waitFor(() => expect(status()).toHaveTextContent(text));
}

describe("ReplacePanel", () => {
  it("opens as a dialog with the find field prefilled and focused", async () => {
    mount();
    expect(screen.getByRole("dialog", { name: "Replace in library" })).toBeInTheDocument();
    await waitFor(() => expect(findBox()).toHaveFocus());
    expect(findBox()).toHaveValue("red");
    await settled("5 matches in 2 documents");
  });

  it("groups matches by document with their context and a preview of the replacement", async () => {
    const user = userEvent.setup();
    mount();
    await settled("5 matches in 2 documents");
    expect(within(group("Alpha")).getAllByRole("checkbox")).toHaveLength(3);
    expect(within(group("Beta")).getAllByRole("checkbox")).toHaveLength(2);
    expect(screen.queryByRole("list", { name: "Gamma" })).toBeNull();
    const first = group("Alpha").querySelector("[data-replace-context]")!;
    expect(first.querySelector("del")).toHaveTextContent("red");
    expect(first).toHaveTextContent("red fish, red boat blue red");
    await user.type(replaceBox(), "green");
    expect(first.querySelector("ins")).toHaveTextContent("green");
  });

  it("applies match case, whole word, and regex options", async () => {
    const user = userEvent.setup();
    flush(() =>
      resetDocumentState([{ id: "words1", title: "Words", text: "Red redder red RED bored" }]),
    );
    mount();
    await settled("5 matches in 1 document");
    await user.click(screen.getByRole("checkbox", { name: "Whole word" }));
    await settled("3 matches in 1 document");
    await user.click(screen.getByRole("checkbox", { name: "Match case" }));
    await settled("1 match in 1 document");
    await user.click(screen.getByRole("checkbox", { name: "Regular expression" }));
    await user.clear(findBox());
    await user.type(findBox(), "[[Rr]e(d)");
    expect(findBox()).toHaveValue("[Rr]e(d)");
    await settled("2 matches in 1 document");
  });

  it("shows an inline error for an invalid regular expression and disables replacing", async () => {
    const user = userEvent.setup();
    mount();
    await settled("5 matches");
    await user.click(screen.getByRole("checkbox", { name: "Regular expression" }));
    await user.clear(findBox());
    await user.type(findBox(), "re(d");
    expect(findBox()).toHaveAttribute("aria-invalid", "true");
    const error = document.getElementById(findBox().getAttribute("aria-describedby")!);
    expect(error?.textContent?.startsWith("Invalid regular expression: ")).toBe(true);
    expect(screen.queryByRole("list", { name: "Matches" })).toBeNull();
    expect(replaceAll()).toBeDisabled();
  });

  it("confirms with the count, replaces only included matches, and undoes the replace", async () => {
    const user = userEvent.setup();
    mount();
    await settled("5 matches in 2 documents");
    await user.type(replaceBox(), "green");
    await user.click(screen.getByRole("checkbox", { name: "Include match 2 in Alpha" }));
    expect(status()).toHaveTextContent("5 matches in 2 documents, 4 selected");
    expect(within(group("Alpha")).getAllByRole("checkbox")[1]).not.toBeChecked();
    await user.click(replaceAll());
    const confirm = screen.getByRole("group", { name: "Confirm replace" });
    expect(confirm).toHaveTextContent("Replace 4 matches in 2 documents?");
    await waitFor(() =>
      expect(within(confirm).getByRole("button", { name: "Replace" })).toHaveFocus(),
    );
    await user.click(within(confirm).getByRole("button", { name: "Replace" }));
    expect(findDocument("alpha1")?.text).toBe("green fish, red boat\nblue green");
    expect(findDocument("beta22")?.text).toBe("---\ncolor: green\n---\nA green door.");
    expect(findDocument("gamma3")?.text).toBe("nothing to see");
    expect(screen.getByText("Replaced 4 matches in 2 documents.")).toBeInTheDocument();
    expect(undoNotice()?.message).toBe("Replaced 4 matches in 2 documents");
    await settled("1 match in 1 document, 0 selected");
    expect(within(group("Alpha")).getByRole("checkbox")).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Undo replace" }));
    expect(findDocument("alpha1")?.text).toBe(DOCS[0].text);
    expect(findDocument("beta22")?.text).toBe(DOCS[1].text);
    expect(lastReplacement()).toBeNull();
    expect(screen.getByText("Restored 4 matches.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo replace" })).toBeNull();
  });

  it("cancels the confirmation with Escape before closing", async () => {
    const user = userEvent.setup();
    const { onClose, trigger } = mount();
    await settled("5 matches");
    await user.click(replaceAll());
    expect(screen.getByRole("group", { name: "Confirm replace" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Confirm replace" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    findBox().focus();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(findDocument("alpha1")?.text).toBe(DOCS[0].text);
  });

  it("replaces within one document", async () => {
    const user = userEvent.setup();
    mount();
    await settled("5 matches");
    await user.type(replaceBox(), "blue");
    await user.click(screen.getByRole("button", { name: "Replace in Beta" }));
    expect(findDocument("beta22")?.text).toBe("---\ncolor: blue\n---\nA blue door.");
    expect(findDocument("alpha1")?.text).toBe(DOCS[0].text);
    await settled("3 matches in 1 document");
  });

  it("expands capture groups in regex mode", async () => {
    const user = userEvent.setup();
    mount("");
    await user.click(screen.getByRole("checkbox", { name: "Regular expression" }));
    await user.type(findBox(), "(\\w+) (fish|boat)");
    await user.type(replaceBox(), "$2 of $1");
    await settled("2 matches in 1 document");
    await user.click(screen.getByRole("button", { name: "Replace in Alpha" }));
    expect(findDocument("alpha1")?.text).toBe("fish of red, boat of red\nblue red");
  });

  it("replaces nothing when a document changed after the search", async () => {
    const user = userEvent.setup();
    let text = DOCS[0].text;
    const api: EditorApi = {
      scrollToLine: vi.fn(),
      focus: vi.fn(),
      getText: () => text,
      flush: vi.fn(),
      runCommand: vi.fn(() => false),
      applyEdits: (edits: readonly TextEdit[]) => {
        text = applyTextEdits(text, edits);
      },
    };
    registerLiveEditor(api, () => "alpha1");
    mount();
    await settled("5 matches");
    text = `typed ${text}`;
    await user.click(replaceAll());
    await user.click(screen.getByRole("button", { name: "Replace" }));
    expect(findDocument("beta22")?.text).toBe(DOCS[1].text);
    expect(text).toBe(`typed ${DOCS[0].text}`);
    expect(
      screen.getByText(/1 document changed since the search, so nothing was replaced/),
    ).toBeInTheDocument();
    expect(lastReplacement()).toBeNull();
  });

  it("caps the shown matches and reveals more on request", async () => {
    const user = userEvent.setup();
    const count = SHOWN_MATCHES + 30;
    flush(() => resetDocumentState([{ id: "many00", title: "Many", text: "x\n".repeat(count) }]));
    mount("x");
    await settled(`${count} matches in 1 document`);
    expect(within(group("Many")).getAllByRole("checkbox")).toHaveLength(SHOWN_MATCHES);
    await user.click(screen.getByRole("button", { name: "Show more (30 not shown)" }));
    expect(within(group("Many")).getAllByRole("checkbox")).toHaveLength(count);
    expect(screen.queryByRole("button", { name: /Show more/ })).toBeNull();
  });

  it("reports no matches and an empty search", async () => {
    const user = userEvent.setup();
    mount("zebra");
    await settled("No matches");
    expect(replaceAll()).toBeDisabled();
    await user.clear(findBox());
    expect(status()).toHaveTextContent("");
  });
});
