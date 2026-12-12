import { describe, expect, it, vi } from "vite-plus/test";
import { createMemoryDirectory, notFound } from "./directory";
import { createMemoryHandleStore, type HandleStore } from "./handle-store";
import {
  FolderAccessError,
  folderPickerSupported,
  folderProblemMessage,
  openBrowserLibrary,
} from "./library-source";

function folder(name: string, permission: PermissionState | (() => never) = "granted") {
  return {
    kind: "directory",
    name,
    queryPermission: vi.fn(async () =>
      typeof permission === "function" ? permission() : permission,
    ),
  } as unknown as FileSystemDirectoryHandle;
}

function setup(store: HandleStore, pickerSupported = true) {
  const browser = createMemoryDirectory({ "Browser.md": "# Browser" });
  const picked = createMemoryDirectory({ "Folder.md": "# Folder" });
  const opfs = vi.fn(async () => browser);
  const open = vi.fn(async () => picked);
  return { browser, picked, opfs, open, options: { pickerSupported, store, opfs, open } };
}

describe("folderPickerSupported", () => {
  it("detects the folder picker", () => {
    expect(folderPickerSupported({ showDirectoryPicker: async () => folder("x") })).toBe(true);
    expect(folderPickerSupported({})).toBe(false);
    expect(folderPickerSupported(undefined)).toBe(false);
  });
});

describe("openBrowserLibrary", () => {
  it("opens the origin private file system by default", async () => {
    const { browser, opfs, open, options } = setup(createMemoryHandleStore());
    expect(await openBrowserLibrary(options)).toEqual({
      directory: browser,
      folder: null,
      identity: "opfs",
    });
    expect(opfs).toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("never reads the handle store in a browser without the folder picker", async () => {
    const store = createMemoryHandleStore({ handle: folder("Notes"), active: true });
    const read = vi.spyOn(store, "read");
    const { browser, options } = setup(store, false);
    expect(await openBrowserLibrary(options)).toEqual({
      directory: browser,
      folder: null,
      identity: "opfs",
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("opens browser storage when the remembered folder is not active", async () => {
    const { browser, options } = setup(
      createMemoryHandleStore({ handle: folder("Notes"), active: false }),
    );
    expect(await openBrowserLibrary(options)).toEqual({
      directory: browser,
      folder: null,
      identity: "opfs",
    });
  });

  it("opens the chosen folder when permission is granted", async () => {
    const handle = folder("Notes");
    const { picked, opfs, open, options } = setup(
      createMemoryHandleStore({ handle, active: true }),
    );
    expect(await openBrowserLibrary(options)).toEqual({
      directory: picked,
      folder: "Notes",
      identity: expect.stringMatching(/^folder:.+/),
    });
    expect(open).toHaveBeenCalledWith(handle);
    expect(opfs).not.toHaveBeenCalled();
  });

  it("names a folder library by the id stored with its handle", async () => {
    const store = createMemoryHandleStore({ handle: folder("Notes"), active: true, id: "f1" });
    const write = vi.spyOn(store, "write");
    const { options } = setup(store);
    expect((await openBrowserLibrary(options)).identity).toBe("folder:f1");
    expect(write).not.toHaveBeenCalled();
  });

  it("gives a folder remembered before ids existed a lasting id", async () => {
    const handle = folder("Notes");
    const store = createMemoryHandleStore({ handle, active: true });
    const { options } = setup(store);
    const { identity } = await openBrowserLibrary(options);
    const stored = await store.read();
    expect(stored).toEqual({ handle, active: true, id: expect.any(String) });
    expect(identity).toBe(`folder:${stored?.id}`);
    expect((await openBrowserLibrary(options)).identity).toBe(identity);
  });

  it("fails rather than opening a folder whose id cannot be remembered", async () => {
    const store = createMemoryHandleStore({ handle: folder("Notes"), active: true });
    store.write = async () => {
      throw new Error("quota");
    };
    const { options } = setup(store);
    await expect(openBrowserLibrary(options)).rejects.toThrow(
      "Couldn’t remember which folder holds your documents. quota",
    );
  });

  it("asks to reconnect instead of opening anything when permission must be requested", async () => {
    const handle = folder("Notes", "prompt");
    const { opfs, open, options } = setup(createMemoryHandleStore({ handle, active: true }));
    const error = await openBrowserLibrary(options).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FolderAccessError);
    expect(error).toMatchObject({ folder: "Notes", problem: "prompt", handle });
    expect(opfs).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("reports a denied folder without falling back to browser storage", async () => {
    const { opfs, options } = setup(
      createMemoryHandleStore({ handle: folder("Notes", "denied"), active: true }),
    );
    await expect(openBrowserLibrary(options)).rejects.toMatchObject({
      problem: "denied",
      message: folderProblemMessage("Notes", "denied"),
    });
    expect(opfs).not.toHaveBeenCalled();
  });

  it("reports a folder that is gone", async () => {
    const { opfs, open, options } = setup(
      createMemoryHandleStore({ handle: folder("Notes"), active: true }),
    );
    open.mockRejectedValueOnce(notFound("Notes"));
    await expect(openBrowserLibrary(options)).rejects.toMatchObject({
      problem: "missing",
      folder: "Notes",
    });
    expect(opfs).not.toHaveBeenCalled();
  });

  it("reports a folder whose permission check finds it gone", async () => {
    const { options } = setup(
      createMemoryHandleStore({
        handle: folder("Notes", () => {
          throw notFound("Notes");
        }),
        active: true,
      }),
    );
    await expect(openBrowserLibrary(options)).rejects.toMatchObject({ problem: "missing" });
  });

  it("passes other folder failures through", async () => {
    const { open, options } = setup(
      createMemoryHandleStore({ handle: folder("Notes"), active: true }),
    );
    open.mockRejectedValueOnce(new Error("disk on fire"));
    await expect(openBrowserLibrary(options)).rejects.toThrow("disk on fire");
  });

  it("fails rather than guessing when the handle store cannot be read", async () => {
    const store = createMemoryHandleStore();
    store.read = async () => {
      throw new Error("blocked");
    };
    const { opfs, options } = setup(store);
    await expect(openBrowserLibrary(options)).rejects.toThrow(
      "Couldn’t check which folder holds your documents. blocked",
    );
    expect(opfs).not.toHaveBeenCalled();
  });
});

describe("folderProblemMessage", () => {
  it("names the folder for every problem", () => {
    expect(folderProblemMessage("Notes", "prompt")).toContain("“Notes”");
    expect(folderProblemMessage("Notes", "denied")).toContain("blocked");
    expect(folderProblemMessage("Notes", "missing")).toContain("can’t be found");
  });
});
