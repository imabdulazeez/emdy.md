import { render, screen } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { createMemoryDirectory } from "~/lib/storage/directory";
import { seedDirectory } from "~/lib/storage/fixtures";
import { TEST_DOCUMENTS } from "~/test-documents";
import { activeDocumentId, clearDocumentState, findDocument } from "~/state/document";
import {
  flushLibrary,
  resetLibraryState,
  startLibrary,
  trackLibrary,
  useLibraryDirectory,
} from "~/state/library";
import { resetNavigationState } from "~/state/navigation";
import { deletedNotice, moveToTrash, resetTrashState, UNDO_DELETE_MS } from "~/state/trash";
import { editorFocusRequested, resetUiState } from "~/state/ui";
import { resetWorkspaceState } from "~/state/workspace";
import UndoDeleteToast from "./UndoDeleteToast";

let restore: (() => void) | undefined;

afterEach(() => {
  restore?.();
  restore = undefined;
  vi.useRealTimers();
  resetTrashState();
  resetLibraryState();
  resetNavigationState();
  resetUiState();
  clearDocumentState();
  resetWorkspaceState();
  window.history.replaceState(null, "", "/");
});

async function ready(): Promise<void> {
  const directory = createMemoryDirectory();
  await seedDirectory(directory, TEST_DOCUMENTS);
  restore = useLibraryDirectory(async () => directory);
  await startLibrary();
  flush();
}

function mount() {
  return render(() => {
    trackLibrary({
      document: {
        visibilityState: "visible",
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    return <UndoDeleteToast />;
  });
}

describe("UndoDeleteToast", () => {
  it("keeps an empty polite live region until a document is deleted", () => {
    mount();
    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toBeEmptyDOMElement();
  });

  it("names the deleted document and restores it with Undo from the keyboard", async () => {
    const user = userEvent.setup();
    await ready();
    mount();
    flush();
    const text = findDocument("weekly")!.text;
    flush(() => moveToTrash("weekly"));
    await flushLibrary();
    expect(screen.getByRole("status")).toHaveTextContent("Deleted “Weekly sync — product”");
    await user.tab();
    expect(screen.getByRole("button", { name: "Undo" })).toHaveFocus();
    await user.keyboard("{Enter}");
    await vi.waitFor(() => expect(findDocument("weekly")?.text).toBe(text));
    expect(activeDocumentId()).toBe("weekly");
    expect(deletedNotice()).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("dismisses with the close button or Escape and hands focus back to the editor", async () => {
    const user = userEvent.setup();
    await ready();
    mount();
    flush(() => moveToTrash("readng"));
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    flush(() => moveToTrash("ideas0"));
    screen.getByRole("button", { name: "Undo" }).focus();
    await user.keyboard("{Escape}");
    expect(deletedNotice()).toBeNull();
    expect(editorFocusRequested()).toBe(true);
    expect(findDocument("ideas0")).toBeUndefined();
  });

  it("stays while the pointer rests on it and leaves after the undo window", async () => {
    vi.useFakeTimers();
    resetTrashState();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await ready();
    mount();
    flush(() => moveToTrash("readng"));
    const undo = screen.getByRole("button", { name: "Undo" });
    await user.hover(undo);
    vi.advanceTimersByTime(UNDO_DELETE_MS * 2);
    flush();
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
    await user.unhover(undo);
    vi.advanceTimersByTime(UNDO_DELETE_MS);
    flush();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("stays while Undo keeps focus after the pointer leaves, and leaves once focus does", async () => {
    vi.useFakeTimers();
    resetTrashState();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await ready();
    mount();
    flush(() => moveToTrash("readng"));
    const undo = screen.getByRole("button", { name: "Undo" });
    await user.hover(undo);
    undo.focus();
    await user.unhover(undo);
    vi.advanceTimersByTime(UNDO_DELETE_MS * 2);
    flush();
    expect(screen.getByRole("button", { name: "Undo" })).toHaveFocus();
    await user.hover(undo);
    undo.blur();
    vi.advanceTimersByTime(UNDO_DELETE_MS * 2);
    flush();
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
    await user.unhover(undo);
    vi.advanceTimersByTime(UNDO_DELETE_MS);
    flush();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});
