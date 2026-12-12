import { render, screen } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { createMemoryBridge } from "~/lib/desktop/memory-bridge";
import { createMemoryDirectory, notFound, type Directory } from "~/lib/storage/directory";
import {
  createMemoryHandleStore,
  useHandleStore,
  type HandleStore,
} from "~/lib/storage/handle-store";
import { clearDocumentState, documents } from "~/state/document";
import {
  defaultDirectorySource,
  libraryFolderName,
  libraryStatus,
  resetLibraryState,
  startLibrary,
  useLibraryDirectory,
  type DirectorySource,
} from "~/state/library";
import { resetLibraryFolderState } from "~/state/library-folder";
import { resetWorkspaceState } from "~/state/workspace";
import LibraryGate from "./LibraryGate";

let restore: (() => void) | undefined;
let restoreStore: (() => void) | undefined;

afterEach(() => {
  restore?.();
  restore = undefined;
  restoreStore?.();
  restoreStore = undefined;
  vi.unstubAllGlobals();
  resetLibraryState();
  resetLibraryFolderState();
  clearDocumentState();
  resetWorkspaceState();
});

async function boot(source: DirectorySource) {
  restore = useLibraryDirectory(source);
  await startLibrary();
  flush();
}

describe("LibraryGate", () => {
  it("renders an empty busy region while loading", () => {
    render(() => <LibraryGate />);
    const gate = screen.getByTestId("library-gate");
    expect(gate).toHaveAttribute("data-status", "loading");
    expect(gate).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders nothing over a ready library", async () => {
    await boot(async () => createMemoryDirectory());
    render(() => <LibraryGate />);
    expect(screen.getByTestId("library-gate")).toHaveAttribute("data-status", "ready");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows the failure message with a retry", async () => {
    const user = userEvent.setup();
    const directory: Directory = createMemoryDirectory({ "Mine.md": "# Mine" });
    let attempts = 0;
    await boot(async () => {
      attempts++;
      if (attempts === 1) throw new Error("storage unavailable");
      return directory;
    });
    render(() => <LibraryGate />);
    expect(screen.getByTestId("library-gate")).toHaveAttribute("data-status", "error");
    expect(
      screen.getByRole("heading", { name: "Couldn’t open your documents" }),
    ).toBeInTheDocument();
    expect(screen.getByText("storage unavailable")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await vi.waitFor(() => expect(libraryStatus()).toEqual({ kind: "ready" }));
    expect(documents().map((doc) => doc.title)).toEqual(["Mine"]);
  });

  it("offers a retry only in the browser", async () => {
    await boot(async () => {
      throw new Error("storage unavailable");
    });
    render(() => <LibraryGate bridge={null} />);
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose another folder…" })).toBeNull();
  });

  it("lets the desktop app open another folder when the current one is missing", async () => {
    const user = userEvent.setup();
    const bridge = createMemoryBridge(null);
    const next = createMemoryDirectory({ "Found.md": "# Found" });
    await boot(async () => {
      throw new Error("The folder can’t be found.");
    });
    restore?.();
    restore = useLibraryDirectory(async () => next);
    bridge.setChoice({ path: "/Volumes/Notes", name: "Notes" });
    render(() => <LibraryGate bridge={bridge} />);
    await user.click(screen.getByRole("button", { name: "Choose another folder…" }));
    await vi.waitFor(() => expect(libraryStatus()).toEqual({ kind: "ready" }));
    expect(documents().map((doc) => doc.title)).toEqual(["Found"]);
  });

  describe("folder on this computer", () => {
    function folder(
      name: string,
      permission: { query: PermissionState; request: PermissionState },
    ) {
      const request = vi.fn(async () => {
        permission.query = permission.request;
        return permission.request;
      });
      return {
        kind: "directory",
        name,
        request,
        queryPermission: async () => permission.query,
        requestPermission: request,
      } as unknown as FileSystemDirectoryHandle & { request: typeof request };
    }

    async function bootFolder(
      store: HandleStore,
      folderDirectory: (handle: FileSystemDirectoryHandle) => Promise<Directory>,
      browser: Directory = createMemoryDirectory({ "Browser.md": "# Browser" }),
    ) {
      restoreStore = useHandleStore(store);
      await boot(() =>
        defaultDirectorySource(
          {
            showDirectoryPicker: async () =>
              folder("Other", { query: "granted", request: "granted" }),
          },
          { store, opfs: async () => browser, open: folderDirectory },
        ),
      );
    }

    it("asks to reconnect to a folder that needs permission again", async () => {
      const user = userEvent.setup();
      const handle = folder("Notes", { query: "prompt", request: "granted" });
      await bootFolder(createMemoryHandleStore({ handle, active: true }), async () =>
        createMemoryDirectory({ "Folder.md": "# Folder" }),
      );
      render(() => <LibraryGate bridge={null} picker />);
      expect(screen.getByTestId("library-gate")).toHaveAttribute("data-status", "reconnect");
      expect(screen.getByRole("heading", { name: "Reconnect to your folder" })).toBeInTheDocument();
      expect(screen.getByText(/Your documents are in “Notes”/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Reconnect to Notes" }));
      await vi.waitFor(() => expect(libraryStatus()).toEqual({ kind: "ready" }));
      expect(handle.request).toHaveBeenCalledWith({ mode: "readwrite" });
      expect(documents().map((doc) => doc.title)).toEqual(["Folder"]);
    });

    it("explains a refused reconnection and stays on the gate", async () => {
      const user = userEvent.setup();
      const handle = folder("Notes", { query: "prompt", request: "denied" });
      await bootFolder(createMemoryHandleStore({ handle, active: true }), async () =>
        createMemoryDirectory(),
      );
      render(() => <LibraryGate bridge={null} picker />);
      await user.click(screen.getByRole("button", { name: "Reconnect to Notes" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Your browser didn’t allow emdy to open “Notes”.",
      );
      expect(libraryStatus()).toEqual({ kind: "reconnect", folder: "Notes" });
    });

    it("switches to browser storage from the reconnect prompt", async () => {
      const user = userEvent.setup();
      const handle = folder("Notes", { query: "prompt", request: "granted" });
      const store = createMemoryHandleStore({ handle, active: true });
      await bootFolder(store, async () => createMemoryDirectory());
      render(() => <LibraryGate bridge={null} picker />);
      await user.click(screen.getByRole("button", { name: "Use browser storage instead" }));
      await vi.waitFor(() => expect(libraryStatus()).toEqual({ kind: "ready" }));
      expect(documents().map((doc) => doc.title)).toEqual(["Browser"]);
      expect(await store.read()).toEqual({ handle, active: false });
      expect(libraryFolderName()).toBeNull();
    });

    it("offers another folder or browser storage when the folder is gone", async () => {
      const user = userEvent.setup();
      const handle = folder("Notes", { query: "granted", request: "granted" });
      await bootFolder(createMemoryHandleStore({ handle, active: true }), async () => {
        throw notFound("Notes");
      });
      render(() => <LibraryGate bridge={null} picker />);
      expect(screen.getByTestId("library-gate")).toHaveAttribute("data-status", "error");
      expect(screen.getByText(/The folder “Notes” can’t be found/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Choose another folder…" })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Use browser storage instead" }));
      await vi.waitFor(() => expect(libraryStatus()).toEqual({ kind: "ready" }));
      expect(documents().map((doc) => doc.title)).toEqual(["Browser"]);
    });

    it("offers another folder or browser storage when the folder fails to load", async () => {
      const user = userEvent.setup();
      const handle = folder("Notes", { query: "granted", request: "granted" });
      const store = createMemoryHandleStore({ handle, active: true });
      await bootFolder(store, async () => {
        const unreadable = createMemoryDirectory({ "Folder.md": "# Folder" });
        vi.spyOn(unreadable, "list").mockRejectedValue(
          new DOMException("Unreadable", "NotReadableError"),
        );
        return unreadable;
      });
      render(() => <LibraryGate bridge={null} picker />);
      expect(screen.getByTestId("library-gate")).toHaveAttribute("data-status", "error");
      expect(screen.getByText(/Unreadable/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Choose another folder…" })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Use browser storage instead" }));
      await vi.waitFor(() => expect(libraryStatus()).toEqual({ kind: "ready" }));
      expect(documents().map((doc) => doc.title)).toEqual(["Browser"]);
      expect(await store.read()).toMatchObject({ handle, active: false });
      expect(libraryFolderName()).toBeNull();
    });

    it("opens another picked folder from the gate", async () => {
      const user = userEvent.setup();
      const gone = folder("Notes", { query: "granted", request: "granted" });
      const picked = folder("Elsewhere", { query: "granted", request: "granted" });
      const store = createMemoryHandleStore({ handle: gone, active: true });
      await bootFolder(store, async (handle) => {
        if (handle === gone) throw notFound("Notes");
        return createMemoryDirectory({ "Elsewhere.md": "# Elsewhere" });
      });
      vi.stubGlobal("showDirectoryPicker", async () => picked);
      render(() => <LibraryGate bridge={null} picker />);
      await user.click(screen.getByRole("button", { name: "Choose another folder…" }));
      await vi.waitFor(() => expect(libraryStatus()).toEqual({ kind: "ready" }));
      expect(libraryFolderName()).toBe("Elsewhere");
      expect(documents().map((doc) => doc.title)).toEqual(["Elsewhere"]);
    });

    it("hides the folder choices without a folder picker", async () => {
      await bootFolder(
        createMemoryHandleStore({
          handle: folder("Notes", { query: "granted", request: "granted" }),
          active: true,
        }),
        async () => {
          throw notFound("Notes");
        },
      );
      render(() => <LibraryGate bridge={null} picker={false} />);
      expect(screen.queryByRole("button", { name: "Choose another folder…" })).toBeNull();
      expect(
        screen.getByRole("button", { name: "Use browser storage instead" }),
      ).toBeInTheDocument();
    });

    it("offers no folder choices for a failure unrelated to a folder", async () => {
      await boot(async () => {
        throw new Error("storage unavailable");
      });
      render(() => <LibraryGate bridge={null} picker />);
      expect(screen.queryByRole("button", { name: "Choose another folder…" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Use browser storage instead" })).toBeNull();
    });
  });
});
