import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createRoot, flush } from "solid-js";
import { parseArchive, serializeArchive } from "~/lib/storage/archive";
import { CATALOG_DIRECTORY, CATALOG_FILE } from "~/lib/storage/catalog";
import { createMemoryDirectory, notFound, type MemoryDirectory } from "~/lib/storage/directory";
import { createMemoryHandleStore } from "~/lib/storage/handle-store";
import { seedDirectory } from "~/lib/storage/fixtures";
import { TEST_DOCUMENTS } from "~/test-documents";
import {
  activeDocumentId,
  clearDocumentState,
  createDocument,
  deleteDocument,
  documents,
  findDocument,
  saveDocumentText,
  setDocText,
  setDocumentIcon,
  setTitle,
} from "./document";
import { registerEditorApi, registerLiveEditor, resetEditorApiState } from "./editor-api";
import {
  blockedLibraryFolder,
  currentLibrary,
  defaultDirectorySource,
  dismissImportStatus,
  downloadLibrary,
  exportLibrary,
  exportLibraryZip,
  flushLibrary,
  importLibraryFile,
  importLibraryFiles,
  importLibraryText,
  importStatus,
  libraryFolderName,
  readImportFiles,
  resetImportStatus,
  libraryStatus,
  purgeTrash,
  restoreDocument,
  trashDocument,
  trashedDocuments,
  librarySaveError,
  retryLibrarySave,
  refreshLibrary,
  reopenLibrary,
  resetLibraryState,
  startLibrary,
  trackLibrary,
  useLibraryDirectory,
  UNREADABLE_ZIP_MESSAGE,
  UNSUPPORTED_FILES_MESSAGE,
  type TrackingWindow,
} from "./library";
import { resetTagState, setTagFilter, tagFilter } from "./tags";
import {
  documentPosition,
  isPinned,
  lastDocumentId,
  pinDocument,
  resetWorkspaceState,
  savePosition,
} from "./workspace";
import { TRASH_DIRECTORY, TRASH_FILE } from "~/lib/storage/trash";
import { hashText } from "~/lib/storage/hash";
import { clearJournal, readJournal, writeJournal } from "~/lib/storage/journal";

let restore: (() => void) | undefined;
let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  restore?.();
  restore = undefined;
  resetLibraryState();
  clearDocumentState();
  resetWorkspaceState();
  resetEditorApiState();
  resetTagState();
  clearJournal();
});

async function storage(): Promise<MemoryDirectory> {
  const directory = createMemoryDirectory();
  await seedDirectory(directory, TEST_DOCUMENTS);
  restore = useLibraryDirectory(async () => directory);
  return directory;
}

function track(win: TrackingWindow): void {
  dispose = createRoot((stop) => {
    trackLibrary(win);
    return stop;
  });
}

function trackingWindow(): TrackingWindow & {
  visibility: (state: DocumentVisibilityState) => void;
  focus: () => void;
} {
  const target = new EventTarget();
  let state: DocumentVisibilityState = "visible";
  return {
    document: {
      get visibilityState() {
        return state;
      },
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    visibility(next) {
      state = next;
      target.dispatchEvent(new Event("visibilitychange"));
    },
    focus() {
      target.dispatchEvent(new Event("focus"));
    },
  };
}

function folderHandle(name: string, permission: PermissionState = "granted") {
  return {
    kind: "directory",
    name,
    queryPermission: async () => permission,
  } as unknown as FileSystemDirectoryHandle;
}

const pickerHost = { showDirectoryPicker: async () => folderHandle("Picked") };

describe("folder library", () => {
  it("opens browser storage and names no folder by default", async () => {
    const browser = createMemoryDirectory({ "Browser.md": "# Browser" });
    restore = useLibraryDirectory(() =>
      defaultDirectorySource(pickerHost, {
        store: createMemoryHandleStore(),
        opfs: async () => browser,
      }),
    );
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "ready" });
    expect(libraryFolderName()).toBeNull();
    expect(documents().map((doc) => doc.title)).toEqual(["Browser"]);
  });

  it("opens the chosen folder and names it", async () => {
    const folder = createMemoryDirectory({ "Folder.md": "# Folder" });
    restore = useLibraryDirectory(() =>
      defaultDirectorySource(pickerHost, {
        store: createMemoryHandleStore({ handle: folderHandle("Notes"), active: true }),
        open: async () => folder,
      }),
    );
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "ready" });
    expect(libraryFolderName()).toBe("Notes");
    expect(documents().map((doc) => doc.title)).toEqual(["Folder"]);
  });

  it("waits for the user to reconnect when the folder needs permission again", async () => {
    const handle = folderHandle("Notes", "prompt");
    const opfs = vi.fn(async () => createMemoryDirectory());
    restore = useLibraryDirectory(() =>
      defaultDirectorySource(pickerHost, {
        store: createMemoryHandleStore({ handle, active: true }),
        opfs,
      }),
    );
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "reconnect", folder: "Notes" });
    expect(blockedLibraryFolder()).toBe(handle);
    expect(libraryFolderName()).toBe("Notes");
    expect(currentLibrary()).toBeNull();
    expect(documents()).toEqual([]);
    expect(opfs).not.toHaveBeenCalled();
  });

  it("blocks the workspace with the folder's failure when it is gone", async () => {
    restore = useLibraryDirectory(() =>
      defaultDirectorySource(pickerHost, {
        store: createMemoryHandleStore({ handle: folderHandle("Notes"), active: true }),
        open: async () => {
          throw notFound("Notes");
        },
      }),
    );
    await startLibrary();
    flush();
    expect(libraryStatus()).toMatchObject({
      kind: "error",
      folder: "Notes",
      message: expect.stringContaining("can’t be found"),
    });
    expect(currentLibrary()).toBeNull();
  });

  it("keeps the folder on the failure when the folder fails to load for another reason", async () => {
    const handle = folderHandle("Notes");
    const folder = createMemoryDirectory({ "Folder.md": "# Folder" });
    vi.spyOn(folder, "list").mockRejectedValue(new DOMException("Unreadable", "NotReadableError"));
    restore = useLibraryDirectory(() =>
      defaultDirectorySource(pickerHost, {
        store: createMemoryHandleStore({ handle, active: true }),
        open: async () => folder,
      }),
    );
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({
      kind: "error",
      message: expect.stringContaining("Unreadable"),
      folder: "Notes",
    });
    expect(blockedLibraryFolder()).toBe(handle);
    expect(libraryFolderName()).toBe("Notes");
    expect(currentLibrary()).toBeNull();
  });

  it("keeps the folder on the failure when opening the folder is refused", async () => {
    restore = useLibraryDirectory(() =>
      defaultDirectorySource(pickerHost, {
        store: createMemoryHandleStore({ handle: folderHandle("Notes"), active: true }),
        open: async () => {
          throw new DOMException("Refused", "NotAllowedError");
        },
      }),
    );
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({
      kind: "error",
      message: expect.stringContaining("Refused"),
      folder: "Notes",
    });
    expect(libraryFolderName()).toBe("Notes");
  });

  it("names no folder when browser storage fails to load", async () => {
    restore = useLibraryDirectory(() =>
      defaultDirectorySource(pickerHost, {
        store: createMemoryHandleStore({ handle: folderHandle("Notes"), active: false }),
        opfs: async () => {
          throw new Error("storage unavailable");
        },
      }),
    );
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "error", message: "storage unavailable" });
    expect(blockedLibraryFolder()).toBeNull();
    expect(libraryFolderName()).toBeNull();
  });

  it("forgets the blocked folder once a library opens", async () => {
    let permission: PermissionState = "prompt";
    const handle = {
      kind: "directory",
      name: "Notes",
      queryPermission: async () => permission,
    } as unknown as FileSystemDirectoryHandle;
    restore = useLibraryDirectory(() =>
      defaultDirectorySource(pickerHost, {
        store: createMemoryHandleStore({ handle, active: true }),
        open: async () => createMemoryDirectory(),
      }),
    );
    await startLibrary();
    expect(blockedLibraryFolder()).toBe(handle);
    permission = "granted";
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "ready" });
    expect(blockedLibraryFolder()).toBeNull();
  });

  it("re-reads a folder library when the window regains focus", async () => {
    const folder = createMemoryDirectory({ "Folder.md": "# Folder" });
    restore = useLibraryDirectory(() =>
      defaultDirectorySource(pickerHost, {
        store: createMemoryHandleStore({ handle: folderHandle("Notes"), active: true }),
        open: async () => folder,
      }),
    );
    await startLibrary();
    flush();
    const win = trackingWindow();
    track(win);
    folder.place("Outside.md", "# Outside");
    win.focus();
    await vi.waitFor(() =>
      expect(documents().map((doc) => doc.title)).toEqual(["Folder", "Outside"]),
    );
  });

  it("leaves browser storage alone when the window regains focus", async () => {
    const browser = createMemoryDirectory({ "Browser.md": "# Browser" });
    restore = useLibraryDirectory(async () => browser);
    await startLibrary();
    flush();
    const win = trackingWindow();
    track(win);
    const list = vi.spyOn(browser, "list");
    win.focus();
    await Promise.resolve();
    expect(list).not.toHaveBeenCalled();
  });
});

describe("library startup", () => {
  it("opens an empty origin private file system as an empty library without writing documents", async () => {
    const files = createMemoryDirectory();
    restore = useLibraryDirectory(async () => files);
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "ready" });
    expect(documents()).toEqual([]);
    expect(activeDocumentId()).toBe("");
    expect(lastDocumentId()).toBeNull();
    expect(files.files()).toEqual({});
    expect(files.childDirectory(CATALOG_DIRECTORY)?.files()[CATALOG_FILE]).toContain(
      '"documents": []',
    );
    expect(currentLibrary()).not.toBeNull();
  });

  it("opens stored documents with their catalog ids and remembers the opened document", async () => {
    const files = await storage();
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "ready" });
    expect(documents().map((doc) => doc.id)).toEqual(TEST_DOCUMENTS.map((doc) => doc.id));
    expect(Object.keys(files.files())).toContain("Welcome to emdy.md");
    expect(activeDocumentId()).toBe("welcom");
    expect(lastDocumentId()).toBe("welcom");
    expect(currentLibrary()).not.toBeNull();
  });

  it("reopens the documents already stored on disk", async () => {
    const directory = createMemoryDirectory({ "Mine.md": "# Mine" });
    restore = useLibraryDirectory(async () => directory);
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "ready" });
    expect(documents().map((doc) => [doc.title, doc.text])).toEqual([["Mine", "# Mine"]]);
  });

  it("gates the workspace when the storage cannot be opened, and recovers on retry", async () => {
    let attempts = 0;
    const directory = createMemoryDirectory();
    await seedDirectory(directory, TEST_DOCUMENTS);
    restore = useLibraryDirectory(async () => {
      attempts++;
      if (attempts === 1) throw new Error("storage unavailable");
      return directory;
    });
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "error", message: "storage unavailable" });
    expect(documents()).toEqual([]);
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "ready" });
    expect(documents().map((doc) => doc.title)).toEqual(TEST_DOCUMENTS.map((doc) => doc.title));
  });

  it("surfaces a failure to read the directory", async () => {
    restore = useLibraryDirectory(async () => ({
      ...createMemoryDirectory(),
      list: async () => {
        throw new Error("disk on fire");
      },
    }));
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "error", message: "disk on fire" });
  });

  it("clears the tag filter when the library is reopened", async () => {
    await storage();
    await startLibrary();
    flush(() => setTagFilter("work"));
    await reopenLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "ready" });
    expect(tagFilter()).toBeNull();
  });
});

describe("library tracking", () => {
  it("writes edits, renames, creations, and deletions to the directory", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    flush(() => setDocText("# Welcome to emdy\n\nchanged body"));
    await flushLibrary();
    expect(browser.files()["Welcome to emdy.md"]).toBe("# Welcome to emdy\n\nchanged body");
    flush(() => setTitle("Renamed"));
    await flushLibrary();
    expect(browser.files()["Renamed.md"]).toBe("# Welcome to emdy\n\nchanged body");
    expect(browser.files()["Welcome to emdy.md"]).toBeUndefined();
    flush(() => createDocument("Fresh", "fresh text"));
    await flushLibrary();
    expect(browser.files()["Fresh.md"]).toBe("fresh text");
    flush(() => deleteDocument(activeDocumentId()));
    await flushLibrary();
    expect(browser.files()["Fresh.md"]).toBeUndefined();
    expect(browser.childDirectory(CATALOG_DIRECTORY)?.files()[CATALOG_FILE]).not.toContain(
      "Fresh.md",
    );
  });

  it("points links at a renamed document's new file", async () => {
    const browser = createMemoryDirectory();
    await seedDirectory(browser, [
      { id: "readng", title: "Reading list", text: "# Reading list" },
      {
        id: "linker",
        title: "Linker",
        text: "[Reading list](Reading%20list.md) and [my books](Reading%20list.md#fiction)",
      },
    ]);
    restore = useLibraryDirectory(async () => browser);
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    expect(activeDocumentId()).toBe("readng");
    flush(() => setTitle("Books (2026)"));
    await flushLibrary();
    flush();
    await flushLibrary();
    expect(browser.files()["Books (2026).md"]).toBe("# Reading list");
    expect(browser.files()["Linker.md"]).toBe(
      "[Books (2026)](Books%20%282026%29.md) and [my books](Books%20%282026%29.md#fiction)",
    );
  });

  it("saves a chosen icon to the catalog without moving the document in time", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    const modified = currentLibrary()!.entry("readng")!.modified;
    const icon = { kind: "lucide", name: "book-open", color: "green" } as const;
    flush(() => setDocumentIcon("readng", icon));
    await flushLibrary();
    const catalog = JSON.parse(browser.childDirectory(CATALOG_DIRECTORY)!.files()[CATALOG_FILE]);
    expect(catalog.documents.find((entry: { id: string }) => entry.id === "readng")).toMatchObject({
      icon,
      modified,
    });
    expect(browser.files()["Reading list.md"]).toBe(TEST_DOCUMENTS[2].text);

    resetLibraryState();
    clearDocumentState();
    await startLibrary();
    flush();
    expect(findDocument("readng")?.icon).toEqual(icon);
  });

  it("flushes the editor snapshot and pending writes when the page hides", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    const win = trackingWindow();
    track(win);
    const editorFlush = vi.fn(() => setDocText("# Welcome to emdy\n\nfrom editor"));
    flush(() =>
      registerEditorApi({
        scrollToLine: vi.fn(),
        focus: vi.fn(),
        getText: () => "",
        flush: editorFlush,
        runCommand: vi.fn(),
        applyEdits: vi.fn(),
      }),
    );
    win.visibility("hidden");
    await vi.waitFor(() =>
      expect(browser.files()["Welcome to emdy.md"]).toBe("# Welcome to emdy\n\nfrom editor"),
    );
    expect(editorFlush).toHaveBeenCalled();
  });

  it("flushes the other split pane's snapshot as well as the focused one", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    const win = trackingWindow();
    track(win);
    const background = vi.fn(() =>
      saveDocumentText("readng", "# Reading list\n\nfrom the other pane"),
    );
    registerLiveEditor(
      {
        scrollToLine: vi.fn(),
        focus: vi.fn(),
        getText: () => "",
        flush: background,
        runCommand: vi.fn(),
        applyEdits: vi.fn(),
      },
      () => "readng",
    );
    win.visibility("hidden");
    await vi.waitFor(() =>
      expect(browser.files()["Reading list.md"]).toBe("# Reading list\n\nfrom the other pane"),
    );
    expect(background).toHaveBeenCalled();
  });

  it("publishes the editors' pending text before re-reading the folder", async () => {
    const browser = createMemoryDirectory();
    await seedDirectory(browser, TEST_DOCUMENTS);
    restore = useLibraryDirectory(async () => browser);
    await startLibrary();
    flush();
    track(trackingWindow());
    const pending = vi.fn(() => saveDocumentText("readng", "# Reading list\n\nstill typing"));
    registerLiveEditor(
      {
        scrollToLine: vi.fn(),
        focus: vi.fn(),
        getText: () => "",
        flush: pending,
        runCommand: vi.fn(),
        applyEdits: vi.fn(),
      },
      () => "readng",
    );
    browser.place("Reading list.md", "# Reading list\n\nfrom another device", 9_000);
    await refreshLibrary();
    flush();
    expect(pending).toHaveBeenCalled();
    expect(findDocument("readng")?.text).toBe("# Reading list\n\nstill typing");
    await vi.waitFor(() => {
      expect(browser.files()["Reading list (conflict).md"]).toBe(
        "# Reading list\n\nfrom another device",
      );
      expect(browser.files()["Reading list.md"]).toBe("# Reading list\n\nstill typing");
    });
  });

  it("keeps every document removed outside the app in one refresh gone", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    const win = trackingWindow();
    track(win);
    browser.drop("Reading list.md");
    browser.drop("Project ideas.md");
    win.visibility("visible");
    await vi.waitFor(() => expect(findDocument("readng")).toBeUndefined());
    flush();
    const titles = documents().map((doc) => doc.title);
    expect(titles).not.toContain("Reading list");
    expect(titles).not.toContain("Project ideas");
    await flushLibrary();
    expect(browser.files()["Reading list.md"]).toBeUndefined();
    expect(browser.files()["Project ideas.md"]).toBeUndefined();
  });

  it("picks up outside changes when the page becomes visible again", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    const win = trackingWindow();
    track(win);
    browser.place("Welcome to emdy.md", "edited in another app", 5_000);
    browser.place("Dropped in.md", "new arrival", 5_001);
    browser.drop("Reading list.md");
    win.visibility("visible");
    await vi.waitFor(() => expect(findDocument("welcom")?.text).toBe("edited in another app"));
    flush();
    expect(documents().map((doc) => doc.title)).toContain("Dropped in");
    expect(documents().some((doc) => doc.title === "Reading list")).toBe(false);
    await flushLibrary();
    expect(Object.keys(browser.files()).sort()).toEqual(
      [
        "Dropped in.md",
        "Project ideas.md",
        "Weekly sync — product.md",
        "Welcome to emdy.md",
      ].sort(),
    );
  });

  it("journals pending edits while flushing and clears the journal afterwards", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    flush(() => setDocText("# Welcome to emdy\n\nnearly lost"));
    const journal = flushLibrary();
    expect(readJournal()).toEqual([
      {
        id: "welcom",
        title: "Welcome to emdy",
        text: "# Welcome to emdy\n\nnearly lost",
        bases: [hashText(TEST_DOCUMENTS[0].text)],
      },
    ]);
    await journal;
    expect(readJournal()).toEqual([]);
    expect(browser.files()["Welcome to emdy.md"]).toBe("# Welcome to emdy\n\nnearly lost");
  });

  it("replays journaled edits after an interrupted flush", async () => {
    const browser = await storage();
    writeJournal([
      {
        id: "welcom",
        title: "Welcome, renamed",
        text: "journaled body",
        bases: [hashText(TEST_DOCUMENTS[0].text)],
      },
      { id: "new0d1", title: "Never written", text: "fresh body", bases: [] },
    ]);
    await startLibrary();
    flush();
    expect(findDocument("welcom")).toMatchObject({
      title: "Welcome, renamed",
      text: "journaled body",
    });
    expect(findDocument("new0d1")).toMatchObject({ title: "Never written", text: "fresh body" });
    expect(readJournal()).toEqual([]);
    await flushLibrary();
    expect(browser.files()["Welcome, renamed.md"]).toBe("journaled body");
    expect(browser.files()["Never written.md"]).toBe("fresh body");
    expect(browser.childDirectory(CATALOG_DIRECTORY)?.files()[CATALOG_FILE]).toContain("new0d1");
  });

  it("keeps the disk version and saves a conflict copy when the journal is stale", async () => {
    const browser = await storage();
    writeJournal([
      {
        id: "welcom",
        title: "Welcome to emdy",
        text: "journaled body",
        bases: ["stale0stale0stal"],
      },
      {
        id: "readng",
        title: "Reading list",
        text: TEST_DOCUMENTS[2].text,
        bases: ["stale0stale0stal"],
      },
    ]);
    await startLibrary();
    flush();
    expect(findDocument("welcom")?.text).toBe(TEST_DOCUMENTS[0].text);
    const copy = documents().find((doc) => doc.title === "Welcome to emdy (conflict)");
    expect(copy?.text).toBe("journaled body");
    expect(documents().filter((doc) => doc.title.startsWith("Reading list"))).toHaveLength(1);
    await flushLibrary();
    expect(browser.files()["Welcome to emdy (conflict).md"]).toBe("journaled body");
  });

  it("ignores refresh requests before the library is ready", async () => {
    await storage();
    await expect(refreshLibrary()).resolves.toBeUndefined();
    await expect(flushLibrary()).resolves.toBeUndefined();
  });
});

describe("durable journal recovery", () => {
  it("keeps the journal until replayed files have reached storage", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    resetLibraryState();
    writeJournal([
      {
        id: "welcom",
        title: "Recovered",
        text: "recovered text",
        bases: [hashText(TEST_DOCUMENTS[0].text)],
      },
    ]);
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const write = browser.write;
    browser.write = async (name, text) => {
      started.resolve();
      await release.promise;
      await write(name, text);
    };
    const opening = startLibrary();
    await started.promise;
    expect(readJournal()[0].text).toBe("recovered text");
    expect(browser.files()["Recovered.md"]).toBeUndefined();
    release.resolve();
    await opening;
    flush();
    expect(readJournal()).toEqual([]);
    expect(browser.files()["Recovered.md"]).toBe("recovered text");
    expect(findDocument("welcom")?.text).toBe("recovered text");
  });

  it("keeps recovery data when replay fails and completes it on retry", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    resetLibraryState();
    writeJournal([
      {
        id: "welcom",
        title: "Recovered",
        text: "recovered text",
        bases: [hashText(TEST_DOCUMENTS[0].text)],
      },
    ]);
    const write = browser.write;
    browser.write = async () => {
      throw new Error("replay failed");
    };
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "error", message: "replay failed" });
    expect(readJournal()[0].text).toBe("recovered text");
    browser.write = write;
    await startLibrary();
    flush();
    expect(libraryStatus()).toEqual({ kind: "ready" });
    expect(readJournal()).toEqual([]);
    expect(findDocument("welcom")).toMatchObject({ title: "Recovered", text: "recovered text" });
  });

  it("reports failed saves without discarding the open editor and retries them", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    const current = currentLibrary()!;
    const write = browser.write;
    browser.write = async () => {
      throw new Error("quota exceeded");
    };
    current.save({ id: "welcom", title: "Welcome to emdy", text: "unsaved edit" });
    await retryLibrarySave();
    flush();
    expect(libraryStatus()).toEqual({ kind: "ready" });
    expect(librarySaveError()).toBe("quota exceeded");
    expect(current.pending()).toBe(true);
    expect(readJournal()[0].text).toBe("unsaved edit");
    browser.write = write;
    await retryLibrarySave();
    flush();
    expect(librarySaveError()).toBeNull();
    expect(current.pending()).toBe(false);
    expect(readJournal()).toEqual([]);
    expect(browser.files()["Welcome to emdy.md"]).toBe("unsaved edit");
  });
});

describe("export and import", () => {
  const archiveFile = (text: string) => new File([text], "emdy.json", { type: "application/json" });

  it("exports every document with its catalog stamps after flushing pending edits", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    flush(() => setDocText("# Welcome to emdy\n\nexported body"));
    const stamp = new Date(2026, 8, 11, 10).getTime();
    const { name, text } = await exportLibrary(() => stamp);
    expect(name).toBe("emdy-2026-09-11.json");
    const archive = parseArchive(text)!;
    expect(archive.exportedAt).toBe(stamp);
    expect(archive.documents.map((doc) => [doc.id, doc.title])).toEqual(
      TEST_DOCUMENTS.map((doc) => [doc.id, doc.title]),
    );
    expect(archive.documents[0].text).toBe("# Welcome to emdy\n\nexported body");
    expect(browser.files()["Welcome to emdy.md"]).toBe("# Welcome to emdy\n\nexported body");
    const entry = currentLibrary()!.entry("welcom")!;
    expect(archive.documents[0]).toMatchObject({
      created: entry.created,
      modified: entry.modified,
    });
  });

  it("carries document icons through an export and a fresh import", async () => {
    await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    const icon = { kind: "emoji", emoji: "🌱" } as const;
    flush(() => setDocumentIcon("welcom", icon));
    const { text } = await exportLibrary();
    const archive = parseArchive(text)!;
    expect(archive.documents.find((doc) => doc.id === "welcom")?.icon).toEqual(icon);
    expect(archive.documents.find((doc) => doc.id === "readng")).not.toHaveProperty("icon");

    dispose?.();
    dispose = undefined;
    restore?.();
    resetLibraryState();
    clearDocumentState();
    restore = useLibraryDirectory(async () => createMemoryDirectory());
    await startLibrary();
    flush();
    await importLibraryText(text);
    flush();
    expect(findDocument("welcom")?.icon).toEqual(icon);
    expect(currentLibrary()!.entry("welcom")?.icon).toEqual(icon);
  });

  it("imports new documents, leaves existing ones untouched, and reports the counts", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    const summary = await importLibraryText(
      serializeArchive(
        [
          {
            id: "welcom",
            title: "Welcome to emdy",
            text: TEST_DOCUMENTS[0].text,
            created: 1,
            modified: 2,
          },
          {
            id: "readng",
            title: "Reading list",
            text: "a different reading list",
            created: 3,
            modified: 4,
          },
          { id: "fresh0", title: "  Fresh   arrival ", text: "new", created: 5, modified: 6 },
        ],
        7,
      ),
    );
    flush();
    expect(summary).toEqual({ imported: 2, skipped: 1 });
    expect(findDocument("readng")?.text).toBe(TEST_DOCUMENTS[2].text);
    expect(findDocument("fresh0")).toMatchObject({ title: "Fresh arrival", text: "new" });
    const copy = documents().find((doc) => doc.text === "a different reading list")!;
    expect(copy.id).not.toBe("readng");
    expect(copy.title).toBe("Reading list");
    expect(activeDocumentId()).toBe("welcom");
    expect(documents()).toHaveLength(TEST_DOCUMENTS.length + 2);
    expect(browser.files()["Reading list.md"]).toBe(TEST_DOCUMENTS[2].text);
    expect(browser.files()["Reading list 2.md"]).toBe("a different reading list");
    expect(browser.files()["Fresh arrival.md"]).toBe("new");
    expect(currentLibrary()!.entry("fresh0")).toMatchObject({ created: 5, modified: 6 });
    expect(findDocument("fresh0")?.modified).toBe(6);
    expect(copy.modified).toBe(4);
    await flushLibrary();
    expect(currentLibrary()!.pending()).toBe(false);
    expect(browser.files()["Fresh arrival.md"]).toBe("new");
  });

  it("records the outcome of a file import and rejects files that are not exports", async () => {
    await storage();
    await startLibrary();
    flush();
    await importLibraryFile(
      archiveFile(
        serializeArchive(
          [{ id: "fresh0", title: "Fresh", text: "new", created: 1, modified: 2 }],
          3,
        ),
      ),
    );
    flush();
    expect(importStatus()).toEqual({ kind: "imported", imported: 1, skipped: 0 });
    await importLibraryFile(archiveFile('{"documents":[]}'));
    flush();
    expect(importStatus()).toEqual({ kind: "error", message: "This file isn’t an emdy export." });
    flush(() => dismissImportStatus());
    expect(importStatus()).toBeNull();
  });

  it("drops the outcome of an import whose status surface went away before it finished", async () => {
    await storage();
    await startLibrary();
    flush();
    const pending = importLibraryFiles([new File(["# Moved on"], "Moved on.md")]);
    flush(() => resetImportStatus());
    await pending;
    flush();
    expect(importStatus()).toBeNull();
    expect(documents().some((doc) => doc.title === "Moved on")).toBe(true);
  });

  it("imports Markdown files as new documents titled after their file names", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    const lastModified = new Date(2026, 2, 4, 9).getTime();
    await importLibraryFiles([
      new File(["\uFEFF# Trip\n\nLisbon ☀️"], "Trip to Lisbon.md", {
        type: "text/markdown",
        lastModified,
      }),
      new File(["a\r\nb"], "Meeting notes.markdown", { lastModified }),
      new File([TEST_DOCUMENTS[2].text], "Reading list.md"),
      new File(["another reading list"], "Reading list.md"),
    ]);
    flush();
    expect(importStatus()).toEqual({ kind: "imported", imported: 3, skipped: 1 });
    const trip = documents().find((doc) => doc.title === "Trip to Lisbon")!;
    expect(trip.text).toBe("# Trip\n\nLisbon ☀️");
    expect(trip.modified).toBe(lastModified);
    expect(currentLibrary()!.entry(trip.id)).toMatchObject({
      created: lastModified,
      modified: lastModified,
    });
    expect(browser.files()["Trip to Lisbon.md"]).toBe("# Trip\n\nLisbon ☀️");
    expect(browser.files()["Meeting notes.md"]).toBe("a\r\nb");
    expect(browser.files()["Reading list.md"]).toBe(TEST_DOCUMENTS[2].text);
    expect(browser.files()["Reading list 2.md"]).toBe("another reading list");
    expect(documents()).toHaveLength(TEST_DOCUMENTS.length + 3);
    expect(activeDocumentId()).toBe("welcom");
  });

  it("imports a mix of exports and Markdown files and counts what it left out", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    await importLibraryFiles([
      archiveFile(
        serializeArchive(
          [{ id: "fresh0", title: "From export", text: "json", created: 1, modified: 2 }],
          3,
        ),
      ),
      new File(["# Loose"], "Loose.md"),
      new File(["pixels"], "photo.png", { type: "image/png" }),
    ]);
    flush();
    expect(importStatus()).toEqual({ kind: "imported", imported: 2, skipped: 0, ignored: 1 });
    expect(findDocument("fresh0")?.title).toBe("From export");
    expect(browser.files()["Loose.md"]).toBe("# Loose");
    expect(browser.files()).not.toHaveProperty("photo.png");
  });

  it("imports an emdy export saved without its .json extension", async () => {
    await storage();
    await startLibrary();
    flush();
    await importLibraryFiles([
      new File(
        [
          serializeArchive(
            [{ id: "fresh0", title: "Renamed export", text: "body", created: 1, modified: 2 }],
            3,
          ),
        ],
        "emdy-backup",
      ),
      new File(["not an export"], "notes", { type: "application/octet-stream" }),
    ]);
    flush();
    expect(importStatus()).toEqual({ kind: "imported", imported: 1, skipped: 0, ignored: 1 });
    expect(findDocument("fresh0")?.title).toBe("Renamed export");
  });

  it("rejects a drop with nothing it can import, and a broken export among several files", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    const before = { ...browser.files() };
    await importLibraryFiles([new File(["pixels"], "photo.png", { type: "image/png" })]);
    flush();
    expect(importStatus()).toEqual({ kind: "error", message: UNSUPPORTED_FILES_MESSAGE });
    await importLibraryFiles([new File(["# A"], "A.md"), archiveFile("[]")]);
    flush();
    expect(importStatus()).toEqual({ kind: "error", message: "“emdy.json” isn’t an emdy export." });
    expect(browser.files()).toEqual(before);
  });

  it("exports every library file into a zip named after the local day", async () => {
    await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    flush(() => setDocText("# Welcome to emdy\n\nzipped body"));
    await importLibraryFiles([
      new File(["first"], "Café ☕ notes.md"),
      new File(["second"], "Café ☕ notes.markdown"),
    ]);
    flush();
    const stamp = new Date(2026, 8, 11, 23, 30).getTime();
    const { name, bytes } = await exportLibraryZip(() => stamp);
    expect(name).toBe("emdy-2026-09-11.zip");
    const entries = unzipSync(bytes);
    const files = currentLibrary()!.files();
    expect(Object.keys(entries).sort()).toEqual([...files].sort());
    expect(Object.keys(entries)).toContain("Café ☕ notes.md");
    expect(Object.keys(entries)).toContain("Café ☕ notes 2.md");
    expect(strFromU8(entries["Welcome to emdy.md"])).toBe("# Welcome to emdy\n\nzipped body");
    expect(strFromU8(entries["Café ☕ notes 2.md"])).toBe("second");
    expect(Object.keys(entries).some((entry) => entry.startsWith(".emdy"))).toBe(false);
  });

  it("imports the Markdown files inside a zip and skips the ones already here", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    const bytes = zipSync({
      "Reading list.md": strToU8(TEST_DOCUMENTS[2].text),
      "folder/Zipped ünïcode.md": strToU8("\uFEFFfrom the zip"),
      "folder/photo.png": new Uint8Array([1, 2]),
      ".emdy/index.json": strToU8("{}"),
    });
    await importLibraryFiles([
      new File([bytes as BlobPart], "emdy-2026-09-11.zip", { type: "application/zip" }),
    ]);
    flush();
    expect(importStatus()).toEqual({ kind: "imported", imported: 1, skipped: 1 });
    expect(browser.files()["Zipped ünïcode.md"]).toBe("from the zip");
    expect(browser.files()).not.toHaveProperty("photo.png");
  });

  it("reports a zip it cannot read", async () => {
    await storage();
    await startLibrary();
    flush();
    await importLibraryFiles([new File(["not a zip"], "broken.zip")]);
    flush();
    expect(importStatus()).toEqual({ kind: "error", message: UNREADABLE_ZIP_MESSAGE });
    await importLibraryFiles([new File(["# A"], "A.md"), new File(["not a zip"], "broken.zip")]);
    flush();
    expect(importStatus()).toEqual({
      kind: "error",
      message: "“broken.zip” couldn’t be read as a zip file.",
    });
  });

  it("does nothing for an empty selection", async () => {
    await storage();
    await startLibrary();
    flush();
    await importLibraryFiles([]);
    flush();
    expect(importStatus()).toBeNull();
  });

  it("reads Markdown and export files into one batch without touching the library", async () => {
    const batch = await readImportFiles(
      [
        new File(["# One"], "notes/One.md"),
        new File(["two"], "Two.txt"),
        new Blob([serializeArchive([], 1)], { type: "application/json" }),
      ],
      99,
    );
    expect(batch.ignored).toBe(1);
    expect(batch.documents).toHaveLength(1);
    expect(batch.documents[0]).toMatchObject({ title: "One", text: "# One" });
  });

  it("refuses to import before the library is ready", async () => {
    await expect(importLibraryText(serializeArchive([], 1))).rejects.toThrow("aren’t ready yet");
  });

  it("downloads the export as a JSON file named after the day", async () => {
    await storage();
    await startLibrary();
    flush();
    const blobs: Blob[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return "blob:emdy";
    });
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      await downloadLibrary();
      expect(click).toHaveBeenCalledTimes(1);
      const anchor = click.mock.contexts[0] as HTMLAnchorElement;
      expect(anchor.download).toMatch(/^emdy-\d{4}-\d{2}-\d{2}\.json$/);
      expect(blobs[0].type).toBe("application/json");
      expect(parseArchive(await blobs[0].text())?.documents.map((doc) => doc.id)).toEqual(
        TEST_DOCUMENTS.map((doc) => doc.id),
      );
    } finally {
      click.mockRestore();
    }
  });
});

describe("automatic titles on disk", () => {
  const track = (win: TrackingWindow) => {
    dispose = createRoot((stop) => {
      trackLibrary(win);
      return stop;
    });
  };

  const restart = async () => {
    dispose?.();
    dispose = undefined;
    resetLibraryState();
    clearDocumentState();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
  };

  const markdownFiles = (directory: MemoryDirectory) =>
    Object.keys(directory.files())
      .filter((name) => name.endsWith(".md"))
      .sort();

  it("renames the file once when a heading is typed within one write window", async () => {
    vi.useFakeTimers();
    try {
      const browser = await storage();
      await startLibrary();
      flush();
      track(trackingWindow());
      flush(() => createDocument());
      await vi.advanceTimersByTimeAsync(1_000);
      await flushLibrary();
      expect(markdownFiles(browser)).toContain("Untitled.md");
      const directoryWrite = vi.spyOn(browser, "write");
      const directoryRemove = vi.spyOn(browser, "remove");
      let text = "";
      for (const character of "# Trip to Lisbon") {
        text += character;
        flush(() => setDocText(text));
        await vi.advanceTimersByTimeAsync(20);
      }
      await vi.advanceTimersByTimeAsync(1_000);
      await flushLibrary();
      const markdownWrites = directoryWrite.mock.calls.filter(([name]) => name.endsWith(".md"));
      expect(markdownWrites.map(([name]) => name)).toEqual(["Trip to Lisbon.md"]);
      expect(directoryRemove.mock.calls.map(([name]) => name)).toContain("Untitled.md");
      expect(browser.files()["Trip to Lisbon.md"]).toBe("# Trip to Lisbon");
      expect(markdownFiles(browser)).not.toContain("Untitled.md");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the derived title, id, and automatic behaviour across a restart", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush(() => createDocument());
    const id = activeDocumentId();
    flush(() => setDocText("# Garden plans\n\nTomatoes"));
    await flushLibrary();
    expect(browser.files()["Garden plans.md"]).toBe("# Garden plans\n\nTomatoes");

    await restart();
    expect(findDocument(id)).toMatchObject({ title: "Garden plans" });
    expect(activeDocumentId()).toBe(id);
    flush(() => setDocText("# Garden plans 2027\n\nTomatoes"));
    await flushLibrary();
    expect(findDocument(id)?.title).toBe("Garden plans 2027");
    expect(browser.files()["Garden plans 2027.md"]).toBe("# Garden plans 2027\n\nTomatoes");
    expect(browser.files()["Garden plans.md"]).toBeUndefined();
  });

  it("keeps a manual title across a restart even when the heading changes", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush(() => createDocument());
    const id = activeDocumentId();
    flush(() => setDocText("# Draft"));
    flush(() => setTitle("Keep this name"));
    await flushLibrary();

    await restart();
    expect(activeDocumentId()).toBe(id);
    flush(() => setDocText("# A different heading"));
    await flushLibrary();
    expect(findDocument(id)?.title).toBe("Keep this name");
    expect(browser.files()["Keep this name.md"]).toBe("# A different heading");
  });

  it("gives two documents with the same heading distinct files but the same title", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush(() => createDocument());
    const first = activeDocumentId();
    flush(() => setDocText("# Standup"));
    flush(() => createDocument());
    const second = activeDocumentId();
    flush(() => setDocText("# Standup"));
    await flushLibrary();
    expect(findDocument(first)?.title).toBe("Standup");
    expect(findDocument(second)?.title).toBe("Standup");
    expect(browser.files()["Standup.md"]).toBe("# Standup");
    expect(browser.files()["Standup 2.md"]).toBe("# Standup");

    await restart();
    expect(findDocument(second)?.title).toBe("Standup");
    flush(() => setDocText("# Standup notes"));
    await flushLibrary();
    expect(findDocument(second)?.title).toBe("Standup notes");
    expect(browser.files()["Standup notes.md"]).toBe("# Standup notes");
    expect(browser.files()["Standup 2.md"]).toBeUndefined();
    expect(browser.files()["Standup.md"]).toBe("# Standup");
  });

  it("sanitizes derived titles that contain characters files cannot hold", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush(() => createDocument());
    const id = activeDocumentId();
    flush(() => setDocText("# Q1/Q2: plan?"));
    await flushLibrary();
    expect(findDocument(id)?.title).toBe("Q1/Q2: plan?");
    expect(browser.files()["Q1Q2 plan.md"]).toBe("# Q1/Q2: plan?");
  });

  it("leaves files edited elsewhere under their own names", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    const win = trackingWindow();
    track(win);
    browser.place("Welcome to emdy.md", "# Rewritten in another tab", 5_000);
    win.visibility("visible");
    await vi.waitFor(() => expect(findDocument("welcom")?.text).toBe("# Rewritten in another tab"));
    await flushLibrary();
    expect(findDocument("welcom")?.title).toBe("Welcome to emdy");
    expect(browser.files()["Welcome to emdy.md"]).toBe("# Rewritten in another tab");
  });
});

describe("library trash", () => {
  const trashFiles = (directory: MemoryDirectory) =>
    directory.childDirectory(CATALOG_DIRECTORY)?.childDirectory(TRASH_DIRECTORY)?.files() ?? {};

  it("moves a deleted document to the trash and undoes it with the same id, content, pin, and cursor", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    flush(() => {
      pinDocument("weekly");
      savePosition("weekly", { anchor: 4, head: 4, line: 2 });
    });
    const text = findDocument("weekly")!.text;
    let removed: ReturnType<typeof trashDocument> = null;
    flush(() => (removed = trashDocument("weekly")));
    expect(removed).toMatchObject({ id: "weekly", title: "Weekly sync — product" });
    await flushLibrary();
    expect(findDocument("weekly")).toBeUndefined();
    expect(browser.files()["Weekly sync — product.md"]).toBeUndefined();
    expect(trashFiles(browser)["weekly.md"]).toBe(text);
    expect(trashedDocuments().map((item) => [item.id, item.pinned])).toEqual([["weekly", true]]);
    expect(isPinned("weekly")).toBe(true);
    expect(documentPosition("weekly")).toEqual({ anchor: 4, head: 4, line: 2 });

    expect(await restoreDocument("weekly")).toBe("weekly");
    expect(documents().map((doc) => doc.id)).toEqual(TEST_DOCUMENTS.map((doc) => doc.id));
    expect(findDocument("weekly")?.text).toBe(text);
    expect(browser.files()["Weekly sync — product.md"]).toBe(text);
    expect(trashedDocuments()).toEqual([]);
    expect(trashFiles(browser)["weekly.md"]).toBeUndefined();
    expect(isPinned("weekly")).toBe(true);
    expect(documentPosition("weekly")).toEqual({ anchor: 4, head: 4, line: 2 });
  });

  it("trashes the editor's unpublished text rather than the last saved copy", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    registerEditorApi({
      flush: () => saveDocumentText("welcom", "# Welcome to emdy\n\ntyped last"),
    } as never);
    flush(() => trashDocument("welcom"));
    await flushLibrary();
    expect(trashFiles(browser)["welcom.md"]).toBe("# Welcome to emdy\n\ntyped last");
    expect(browser.files()["Welcome to emdy.md"]).toBeUndefined();
  });

  it("keeps a trashed document's workspace state across a restart until it is purged", async () => {
    await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    flush(() => {
      pinDocument("readng");
      savePosition("readng", { anchor: 1, head: 1, line: 0 });
    });
    flush(() => trashDocument("readng"));
    await flushLibrary();
    await startLibrary();
    flush();
    expect(trashedDocuments().map((item) => item.id)).toEqual(["readng"]);
    expect(documentPosition("readng")).toBeDefined();
    expect(isPinned("readng")).toBe(true);

    expect(await purgeTrash(["readng"])).toEqual(["readng"]);
    expect(trashedDocuments()).toEqual([]);
    expect(documentPosition("readng")).toBeUndefined();
    expect(isPinned("readng")).toBe(false);
    expect(await restoreDocument("readng")).toBeNull();
  });

  it("empties the trash", async () => {
    const browser = await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    flush(() => {
      trashDocument("readng");
      trashDocument("ideas0");
    });
    await flushLibrary();
    expect(trashedDocuments()).toHaveLength(2);
    expect((await purgeTrash()).sort()).toEqual(["ideas0", "readng"]);
    expect(Object.keys(trashFiles(browser))).toEqual([TRASH_FILE]);
  });

  it("leaves the trash out of exports", async () => {
    await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    flush(() => trashDocument("ideas0"));
    await flushLibrary();
    const archive = parseArchive((await exportLibrary()).text)!;
    expect(archive.documents.map((doc) => doc.id)).not.toContain("ideas0");
    expect(trashDocument("absent")).toBeNull();
  });

  it("never gives a new document the id of a trashed one", async () => {
    await storage();
    await startLibrary();
    flush();
    track(trackingWindow());
    flush();
    flush(() => trashDocument("weekly"));
    await flushLibrary();
    const draws = [
      [22, 4, 4, 10, 11, 24],
      [5, 17, 4, 18, 7, 27],
    ];
    const random = vi.spyOn(crypto, "getRandomValues").mockImplementation(((array: Uint8Array) => {
      array.set(draws.shift() ?? [0, 0, 0, 0, 0, 0]);
      return array;
    }) as never);
    try {
      let id = "";
      flush(() => (id = createDocument("New").id));
      expect(id).toBe("fresh1");
    } finally {
      random.mockRestore();
    }
    expect(await restoreDocument("weekly")).toBe("weekly");
  });

  it("ignores trash actions before the library is ready", async () => {
    expect(await restoreDocument("welcom")).toBeNull();
    expect(await purgeTrash()).toEqual([]);
  });
});
