import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createRoot, flush } from "solid-js";
import { createMemoryDirectory } from "~/lib/storage/directory";
import { seedDirectory } from "~/lib/storage/fixtures";
import { TEST_DOCUMENTS } from "~/test-documents";
import { activeDocumentId, clearDocumentState, findDocument, resetDocumentState } from "./document";
import {
  flushLibrary,
  resetLibraryState,
  startLibrary,
  trackLibrary,
  trashedDocuments,
  useLibraryDirectory,
} from "./library";
import { openSettings, resetNavigationState, view } from "./navigation";
import { applyOpenedFiles, isOpenedFile } from "./opened-files";
import {
  deletedNotice,
  dismissDeletedNotice,
  holdDeletedNotice,
  moveToTrash,
  releaseDeletedNotice,
  resetTrashState,
  UNDO_DELETE_MS,
  undoDelete,
} from "./trash";
import { editorFocusRequested, resetUiState } from "./ui";
import { resetWorkspaceState } from "./workspace";

let restore: (() => void) | undefined;
let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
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
  dispose = createRoot((stop) => {
    trackLibrary({
      document: {
        visibilityState: "visible",
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    return stop;
  });
  flush();
}

describe("deleted notice", () => {
  it("announces a document moved to the trash and hides itself after the undo window", () => {
    vi.useFakeTimers();
    resetDocumentState(TEST_DOCUMENTS);
    expect(flush(() => moveToTrash("weekly"))).toBe(true);
    expect(deletedNotice()).toEqual({ id: "weekly", title: "Weekly sync — product" });
    vi.advanceTimersByTime(UNDO_DELETE_MS - 1);
    expect(deletedNotice()).not.toBeNull();
    vi.advanceTimersByTime(1);
    flush();
    expect(deletedNotice()).toBeNull();
  });

  it("stays while held and restarts the full window when released", () => {
    vi.useFakeTimers();
    resetDocumentState(TEST_DOCUMENTS);
    flush(() => moveToTrash("weekly"));
    holdDeletedNotice();
    vi.advanceTimersByTime(UNDO_DELETE_MS * 2);
    flush();
    expect(deletedNotice()).not.toBeNull();
    releaseDeletedNotice();
    vi.advanceTimersByTime(UNDO_DELETE_MS - 1);
    flush();
    expect(deletedNotice()).not.toBeNull();
    vi.advanceTimersByTime(1);
    flush();
    expect(deletedNotice()).toBeNull();
    releaseDeletedNotice();
    vi.advanceTimersByTime(UNDO_DELETE_MS);
    flush();
    expect(deletedNotice()).toBeNull();
  });

  it("keeps the window stopped until both the pointer and focus have left", () => {
    vi.useFakeTimers();
    resetDocumentState(TEST_DOCUMENTS);
    flush(() => moveToTrash("weekly"));
    holdDeletedNotice("pointer");
    holdDeletedNotice("focus");
    releaseDeletedNotice("pointer");
    vi.advanceTimersByTime(UNDO_DELETE_MS * 2);
    flush();
    expect(deletedNotice()).not.toBeNull();
    holdDeletedNotice("pointer");
    releaseDeletedNotice("focus");
    vi.advanceTimersByTime(UNDO_DELETE_MS * 2);
    flush();
    expect(deletedNotice()).not.toBeNull();
    releaseDeletedNotice("pointer");
    vi.advanceTimersByTime(UNDO_DELETE_MS);
    flush();
    expect(deletedNotice()).toBeNull();
  });

  it("can be dismissed, and reports nothing for a document that is not there", () => {
    resetDocumentState(TEST_DOCUMENTS);
    expect(flush(() => moveToTrash("absent"))).toBe(false);
    expect(deletedNotice()).toBeNull();
    flush(() => moveToTrash("readng"));
    flush(() => dismissDeletedNotice());
    expect(deletedNotice()).toBeNull();
  });

  it("closes a file opened from another folder without a notice", () => {
    resetDocumentState(TEST_DOCUMENTS);
    flush(() =>
      applyOpenedFiles({
        added: [
          {
            id: "out001",
            title: "Outside",
            text: "# Outside",
            icon: null,
            modified: 1,
            fixedTitle: true,
          },
        ],
        updated: [],
        removed: [],
      }),
    );
    expect(isOpenedFile("out001")).toBe(true);
    expect(flush(() => moveToTrash("out001"))).toBe(false);
    expect(findDocument("out001")).toBeUndefined();
    expect(deletedNotice()).toBeNull();
  });
});

describe("undo delete", () => {
  it("restores the same document, opens it, and leaves settings", async () => {
    await ready();
    const text = findDocument("weekly")!.text;
    flush(() => moveToTrash("weekly"));
    await flushLibrary();
    expect(trashedDocuments().map((item) => item.id)).toEqual(["weekly"]);
    flush(() => openSettings());
    expect(await undoDelete()).toBe(true);
    flush();
    expect(deletedNotice()).toBeNull();
    expect(findDocument("weekly")?.text).toBe(text);
    expect(activeDocumentId()).toBe("weekly");
    expect(view()).toBe("document");
    expect(editorFocusRequested()).toBe(true);
    expect(trashedDocuments()).toEqual([]);
  });

  it("does nothing without a notice", async () => {
    expect(await undoDelete()).toBe(false);
  });
});
