import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { DESKTOP_BRIDGE_KEY } from "~/lib/desktop/bridge";
import { createMemoryBridge } from "~/lib/desktop/memory-bridge";
import { createMemoryDirectory, type MemoryDirectory } from "~/lib/storage/directory";
import { createMemoryHandleStore, type HandleStore } from "~/lib/storage/handle-store";
import { JOURNAL_PREFIX, clearJournal, readJournals, writeJournal } from "~/lib/storage/journal";
import { clearDocumentState, documents } from "./document";
import {
  defaultDirectorySource,
  importStatus,
  libraryFolderName,
  libraryStatus,
  resetLibraryState,
  startLibrary,
  useLibraryDirectory,
} from "./library";
import {
  chooseBrowserFolder,
  folderError,
  folderModeAvailable,
  loadRememberedFolder,
  reconnectBrowserFolder,
  rememberedFolder,
  reopenRememberedFolder,
  resetLibraryFolderState,
  switchToBrowserStorage,
} from "./library-folder";
import { resetWorkspaceState } from "./workspace";

let restore: (() => void) | undefined;

afterEach(() => {
  restore?.();
  restore = undefined;
  resetLibraryState();
  resetLibraryFolderState();
  clearDocumentState();
  resetWorkspaceState();
});

interface FakeFolder {
  handle: FileSystemDirectoryHandle;
  directory: MemoryDirectory;
  permission: { query: PermissionState; request: PermissionState };
  requestPermission: ReturnType<typeof vi.fn>;
}

function fakeFolder(name: string, files: Record<string, string> = {}): FakeFolder {
  const permission = { query: "granted" as PermissionState, request: "granted" as PermissionState };
  const requestPermission = vi.fn(async () => {
    permission.query = permission.request;
    return permission.request;
  });
  const handle = {
    kind: "directory",
    name,
    queryPermission: async () => permission.query,
    requestPermission,
  } as unknown as FileSystemDirectoryHandle;
  return { handle, directory: createMemoryDirectory(files), permission, requestPermission };
}

async function boot(store: HandleStore, folders: FakeFolder[], browser: MemoryDirectory) {
  const host = { showDirectoryPicker: async () => folders[0].handle };
  restore = useLibraryDirectory(() =>
    defaultDirectorySource(host, {
      store,
      opfs: async () => browser,
      open: async (handle) => {
        const match = folders.find((folder) => folder.handle === handle);
        if (!match) throw new Error("unknown folder");
        return match.directory;
      },
    }),
  );
  await startLibrary();
  flush();
}

const titles = () =>
  documents()
    .map((doc) => doc.title)
    .sort();

describe("folderModeAvailable", () => {
  it("is offered only on the web where the folder picker exists", () => {
    const showDirectoryPicker = async () => fakeFolder("x").handle;
    expect(folderModeAvailable({ showDirectoryPicker })).toBe(true);
    expect(folderModeAvailable({})).toBe(false);
    expect(
      folderModeAvailable({
        showDirectoryPicker,
        [DESKTOP_BRIDGE_KEY]: createMemoryBridge(createMemoryDirectory()),
      }),
    ).toBe(false);
  });
});

describe("chooseBrowserFolder", () => {
  it("switches the library to the picked folder and remembers it", async () => {
    const browser = createMemoryDirectory({ "Browser.md": "# Browser" });
    const notes = fakeFolder("Notes", { "Folder.md": "# Folder" });
    const store = createMemoryHandleStore();
    await boot(store, [notes], browser);
    expect(titles()).toEqual(["Browser"]);

    const picker = vi.fn(async () => notes.handle);
    expect(await chooseBrowserFolder({ host: { showDirectoryPicker: picker }, store })).toBe(true);
    flush();
    expect(picker).toHaveBeenCalledWith({ id: "emdy-library", mode: "readwrite" });
    expect(await store.read()).toEqual({
      handle: notes.handle,
      active: true,
      id: expect.any(String),
    });
    expect(rememberedFolder()).toEqual({
      handle: notes.handle,
      active: true,
      id: expect.any(String),
    });
    expect(libraryStatus()).toEqual({ kind: "ready" });
    expect(libraryFolderName()).toBe("Notes");
    expect(titles()).toEqual(["Folder"]);
    expect(browser.files()).toEqual({ "Browser.md": "# Browser" });
  });

  it("keeps a folder's library id when the same folder is picked again", async () => {
    const notes = fakeFolder("Notes");
    const other = fakeFolder("Other");
    const store = createMemoryHandleStore({ handle: notes.handle, active: false, id: "f1" });
    await boot(store, [notes, other], createMemoryDirectory());
    expect(
      await chooseBrowserFolder({ host: { showDirectoryPicker: async () => notes.handle }, store }),
    ).toBe(true);
    expect(await store.read()).toEqual({ handle: notes.handle, active: true, id: "f1" });
    expect(
      await chooseBrowserFolder({ host: { showDirectoryPicker: async () => other.handle }, store }),
    ).toBe(true);
    const next = await store.read();
    expect(next?.handle).toBe(other.handle);
    expect(next?.id).toEqual(expect.any(String));
    expect(next?.id).not.toBe("f1");
  });

  it("copies the browser library into the folder when asked", async () => {
    const browser = createMemoryDirectory({ "Browser.md": "# Browser" });
    const notes = fakeFolder("Notes", { "Folder.md": "# Folder" });
    const store = createMemoryHandleStore();
    await boot(store, [notes], browser);
    const host = { showDirectoryPicker: async () => notes.handle };
    expect(await chooseBrowserFolder({ copy: true, host, store })).toBe(true);
    flush();
    expect(titles()).toEqual(["Browser", "Folder"]);
    expect(importStatus()).toMatchObject({ kind: "imported", imported: 1, skipped: 0 });
    await vi.waitFor(() => expect(notes.directory.files()["Browser.md"]).toBe("# Browser"));
    expect(browser.files()).toEqual({ "Browser.md": "# Browser" });
  });

  it("does nothing when the picker is dismissed", async () => {
    const browser = createMemoryDirectory({ "Browser.md": "# Browser" });
    const store = createMemoryHandleStore();
    await boot(store, [fakeFolder("Notes")], browser);
    const host = {
      showDirectoryPicker: async () => {
        throw new DOMException("The user aborted a request.", "AbortError");
      },
    };
    expect(await chooseBrowserFolder({ host, store })).toBe(false);
    expect(folderError()).toBeNull();
    expect(await store.read()).toBeNull();
    expect(titles()).toEqual(["Browser"]);
  });

  it("reports a picker failure", async () => {
    await boot(createMemoryHandleStore(), [fakeFolder("Notes")], createMemoryDirectory());
    const host = {
      showDirectoryPicker: async () => {
        throw new DOMException("That folder contains system files.", "SecurityError");
      },
    };
    expect(await chooseBrowserFolder({ host })).toBe(false);
    expect(folderError()).toBe("That folder contains system files.");
  });

  it("keeps the current library when write access is refused", async () => {
    const notes = fakeFolder("Notes");
    notes.permission.query = "prompt";
    notes.permission.request = "denied";
    const store = createMemoryHandleStore();
    await boot(store, [notes], createMemoryDirectory({ "Browser.md": "# Browser" }));
    const host = { showDirectoryPicker: async () => notes.handle };
    expect(await chooseBrowserFolder({ host, store })).toBe(false);
    expect(folderError()).toBe("Your browser didn’t allow emdy to open “Notes”.");
    expect(await store.read()).toBeNull();
    expect(titles()).toEqual(["Browser"]);
  });

  it("returns false without a folder picker", async () => {
    expect(await chooseBrowserFolder({ host: {} })).toBe(false);
  });

  it("keeps the current library when the folder cannot be remembered", async () => {
    const notes = fakeFolder("Notes");
    const store = createMemoryHandleStore();
    await boot(store, [notes], createMemoryDirectory({ "Browser.md": "# Browser" }));
    store.write = async () => {
      throw new Error("quota");
    };
    const host = { showDirectoryPicker: async () => notes.handle };
    expect(await chooseBrowserFolder({ host, store })).toBe(false);
    expect(folderError()).toBe("Couldn’t remember the folder. quota");
    expect(libraryFolderName()).toBeNull();
  });
});

describe("switchToBrowserStorage", () => {
  it("reopens browser storage and keeps the folder for later without touching either library", async () => {
    const browser = createMemoryDirectory({ "Browser.md": "# Browser" });
    const notes = fakeFolder("Notes", { "Folder.md": "# Folder" });
    const store = createMemoryHandleStore({ handle: notes.handle, active: true });
    await boot(store, [notes], browser);
    expect(titles()).toEqual(["Folder"]);

    expect(await switchToBrowserStorage(store)).toBe(true);
    flush();
    expect(libraryFolderName()).toBeNull();
    expect(titles()).toEqual(["Browser"]);
    expect(await store.read()).toEqual({
      handle: notes.handle,
      active: false,
      id: expect.any(String),
    });
    expect(rememberedFolder()).toEqual({
      handle: notes.handle,
      active: false,
      id: expect.any(String),
    });
    expect(notes.directory.files()).toEqual({ "Folder.md": "# Folder" });
    expect(browser.files()).toEqual({ "Browser.md": "# Browser" });
  });

  it("leaves the gate when the folder needs permission", async () => {
    const notes = fakeFolder("Notes");
    notes.permission.query = "prompt";
    const store = createMemoryHandleStore({ handle: notes.handle, active: true });
    await boot(store, [notes], createMemoryDirectory({ "Browser.md": "# Browser" }));
    expect(libraryStatus()).toEqual({ kind: "reconnect", folder: "Notes" });
    expect(await switchToBrowserStorage(store)).toBe(true);
    flush();
    expect(libraryStatus()).toEqual({ kind: "ready" });
    expect(titles()).toEqual(["Browser"]);
  });

  it("leaves a folder's journal for the folder instead of replaying it into browser storage", async () => {
    const key = `${JOURNAL_PREFIX}closed-folder-tab`;
    const browser = createMemoryDirectory({ "Browser.md": "# Browser" });
    const notes = fakeFolder("Notes", { "Folder.md": "# Folder" });
    notes.permission.query = "prompt";
    const store = createMemoryHandleStore({ handle: notes.handle, active: true, id: "f1" });
    writeJournal(
      [{ id: "jrnl01", title: "Journaled", text: "# Journaled", bases: [] }],
      "folder:f1",
      key,
    );
    try {
      await boot(store, [notes], browser);
      expect(libraryStatus()).toEqual({ kind: "reconnect", folder: "Notes" });
      expect(await switchToBrowserStorage(store)).toBe(true);
      flush();
      expect(titles()).toEqual(["Browser"]);
      expect(Object.keys(browser.files())).toEqual(["Browser.md"]);
      expect(readJournals().map((snapshot) => snapshot.key)).toContain(key);

      expect(await reopenRememberedFolder(store)).toBe(true);
      flush();
      expect(titles()).toEqual(["Folder", "Journaled"]);
      await vi.waitFor(() => expect(notes.directory.files()["Journaled.md"]).toBe("# Journaled"));
      expect(readJournals().map((snapshot) => snapshot.key)).not.toContain(key);
    } finally {
      clearJournal(key);
    }
  });

  it("stays put when the choice cannot be stored", async () => {
    const notes = fakeFolder("Notes", { "Folder.md": "# Folder" });
    const store = createMemoryHandleStore({ handle: notes.handle, active: true });
    await boot(store, [notes], createMemoryDirectory());
    store.write = async () => {
      throw new Error("blocked");
    };
    expect(await switchToBrowserStorage(store)).toBe(false);
    expect(folderError()).toBe("Couldn’t switch to browser storage. blocked");
    expect(libraryFolderName()).toBe("Notes");
  });
});

describe("reconnectBrowserFolder", () => {
  it("asks for permission and opens the folder", async () => {
    const notes = fakeFolder("Notes", { "Folder.md": "# Folder" });
    notes.permission.query = "prompt";
    const store = createMemoryHandleStore({ handle: notes.handle, active: true });
    await boot(store, [notes], createMemoryDirectory());
    expect(await reconnectBrowserFolder()).toBe(true);
    flush();
    expect(notes.requestPermission).toHaveBeenCalledWith({ mode: "readwrite" });
    expect(libraryStatus()).toEqual({ kind: "ready" });
    expect(titles()).toEqual(["Folder"]);
  });

  it("stays on the gate when permission is refused", async () => {
    const notes = fakeFolder("Notes");
    notes.permission.query = "prompt";
    notes.permission.request = "prompt";
    const store = createMemoryHandleStore({ handle: notes.handle, active: true });
    await boot(store, [notes], createMemoryDirectory());
    expect(await reconnectBrowserFolder()).toBe(false);
    expect(folderError()).toBe("Your browser didn’t allow emdy to open “Notes”.");
    expect(libraryStatus()).toEqual({ kind: "reconnect", folder: "Notes" });
  });

  it("does nothing without a blocked folder", async () => {
    expect(await reconnectBrowserFolder()).toBe(false);
  });
});

describe("reopenRememberedFolder", () => {
  it("switches back to the folder used before", async () => {
    const notes = fakeFolder("Notes", { "Folder.md": "# Folder" });
    const store = createMemoryHandleStore({ handle: notes.handle, active: false });
    await boot(store, [notes], createMemoryDirectory({ "Browser.md": "# Browser" }));
    await loadRememberedFolder(store);
    expect(rememberedFolder()).toEqual({ handle: notes.handle, active: false });
    expect(await reopenRememberedFolder(store)).toBe(true);
    flush();
    expect(libraryFolderName()).toBe("Notes");
    expect(titles()).toEqual(["Folder"]);
    expect(await store.read()).toEqual({
      handle: notes.handle,
      active: true,
      id: expect.any(String),
    });
  });

  it("asks again and stays on browser storage when permission is refused", async () => {
    const notes = fakeFolder("Notes");
    notes.permission.query = "prompt";
    notes.permission.request = "denied";
    const store = createMemoryHandleStore({ handle: notes.handle, active: false });
    await boot(store, [notes], createMemoryDirectory({ "Browser.md": "# Browser" }));
    await loadRememberedFolder(store);
    expect(await reopenRememberedFolder(store)).toBe(false);
    expect(notes.requestPermission).toHaveBeenCalled();
    expect(folderError()).toBe("Your browser didn’t allow emdy to open “Notes”.");
    expect(titles()).toEqual(["Browser"]);
  });

  it("does nothing when no folder was used before", async () => {
    expect(await reopenRememberedFolder(createMemoryHandleStore())).toBe(false);
  });
});

describe("loadRememberedFolder", () => {
  it("treats an unreadable store as no folder", async () => {
    const store = createMemoryHandleStore();
    store.read = async () => {
      throw new Error("blocked");
    };
    await loadRememberedFolder(store);
    expect(rememberedFolder()).toBeNull();
  });
});
