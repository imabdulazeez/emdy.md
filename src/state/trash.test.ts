import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createRoot, flush } from "solid-js";
import { CATALOG_DIRECTORY } from "~/lib/storage/catalog";
import { createMemoryDirectory, type MemoryDirectory } from "~/lib/storage/directory";
import { seedDirectory } from "~/lib/storage/fixtures";
import { createLibrary } from "~/lib/storage/library";
import { TRASH_DIRECTORY } from "~/lib/storage/trash";
import { TEST_DOCUMENTS } from "~/test-documents";
import { activeDocumentId, clearDocumentState, findDocument, resetDocumentState } from "./document";
import {
  flushLibrary,
  reopenLibrary,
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

async function ready(): Promise<MemoryDirectory> {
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
  return directory;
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

  it("keeps Undo available when the restore fails, and restores on the next try", async () => {
    const directory = await ready();
    flush(() => moveToTrash("weekly"));
    await flushLibrary();
    const bin = directory.childDirectory(CATALOG_DIRECTORY)!.childDirectory(TRASH_DIRECTORY)!;
    const removeFile = bin.remove;
    bin.remove = async () => {
      throw new Error("cannot remove");
    };
    expect(await undoDelete()).toBe(false);
    flush();
    expect(deletedNotice()).toEqual({ id: "weekly", title: "Weekly sync — product" });
    bin.remove = removeFile;
    expect(await undoDelete()).toBe(true);
    flush();
    expect(deletedNotice()).toBeNull();
    expect(activeDocumentId()).toBe("weekly");
  });

  it("restores once when Undo is pressed again while it is restoring", async () => {
    await ready();
    flush(() => moveToTrash("weekly"));
    await flushLibrary();
    const [first, second] = await Promise.all([undoDelete(), undoDelete()]);
    expect([first, second]).toEqual([true, false]);
    flush();
    expect(findDocument("weekly")).toBeDefined();
  });

  it("drops the notice when another folder opens instead of restoring a document there", async () => {
    await ready();
    flush(() => moveToTrash("weekly"));
    await flushLibrary();
    const other = createMemoryDirectory();
    await seedDirectory(other, TEST_DOCUMENTS);
    const elsewhere = createLibrary(other);
    await elsewhere.load();
    elsewhere.remove("weekly");
    await elsewhere.flush();
    const back = useLibraryDirectory(async () => other);
    try {
      await reopenLibrary();
      flush();
      expect(deletedNotice()).toBeNull();
      expect(await undoDelete()).toBe(false);
      expect(trashedDocuments().map((item) => item.id)).toEqual(["weekly"]);
      expect(findDocument("weekly")).toBeUndefined();
    } finally {
      back();
    }
  });

  it("does nothing without a notice", async () => {
    expect(await undoDelete()).toBe(false);
  });
});
