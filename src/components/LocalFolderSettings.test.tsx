import { render, screen } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { createMemoryDirectory, type MemoryDirectory } from "~/lib/storage/directory";
import {
  createMemoryHandleStore,
  useHandleStore,
  type HandleStore,
} from "~/lib/storage/handle-store";
import { clearDocumentState, documents } from "~/state/document";
import {
  defaultDirectorySource,
  libraryFolderName,
  resetLibraryState,
  startLibrary,
  useLibraryDirectory,
} from "~/state/library";
import { resetLibraryFolderState } from "~/state/library-folder";
import { resetWorkspaceState } from "~/state/workspace";
import LocalFolderSettings from "./LocalFolderSettings";

let restore: (() => void)[] = [];

afterEach(() => {
  for (const undo of restore) undo();
  restore = [];
  vi.unstubAllGlobals();
  resetLibraryState();
  resetLibraryFolderState();
  clearDocumentState();
  resetWorkspaceState();
});

function folder(name: string): FileSystemDirectoryHandle {
  return {
    kind: "directory",
    name,
    queryPermission: async () => "granted",
    requestPermission: async () => "granted",
  } as unknown as FileSystemDirectoryHandle;
}

async function boot(
  store: HandleStore,
  folders: Map<FileSystemDirectoryHandle, MemoryDirectory>,
  browser: MemoryDirectory,
) {
  restore.push(useHandleStore(store));
  restore.push(
    useLibraryDirectory(() =>
      defaultDirectorySource(
        { showDirectoryPicker: async () => folder("x") },
        {
          store,
          opfs: async () => browser,
          open: async (handle) => folders.get(handle) ?? createMemoryDirectory(),
        },
      ),
    ),
  );
  await startLibrary();
  flush();
}

const titles = () =>
  documents()
    .map((doc) => doc.title)
    .sort();

describe("LocalFolderSettings", () => {
  it("explains folder mode and offers to pick a folder from browser storage", async () => {
    await boot(createMemoryHandleStore(), new Map(), createMemoryDirectory());
    render(() => <LocalFolderSettings />);
    expect(screen.getByText(/keep your documents as \.md files in a folder/)).toBeInTheDocument();
    expect(screen.getByText(/Your browser will ask for permission/)).toBeInTheDocument();
    expect(screen.getByText(/nothing is copied or deleted unless you ask/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Use a folder on this computer…" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Copy my documents into the folder" }),
    ).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Use browser storage" })).toBeNull();
  });

  it("switches to the picked folder", async () => {
    const user = userEvent.setup();
    const notes = folder("Notes");
    const store = createMemoryHandleStore();
    await boot(
      store,
      new Map([[notes, createMemoryDirectory({ "Folder.md": "# Folder" })]]),
      createMemoryDirectory({ "Browser.md": "# Browser" }),
    );
    vi.stubGlobal("showDirectoryPicker", async () => notes);
    render(() => <LocalFolderSettings />);
    await user.click(screen.getByRole("button", { name: "Use a folder on this computer…" }));
    await vi.waitFor(() => expect(libraryFolderName()).toBe("Notes"));
    expect(titles()).toEqual(["Folder"]);
    expect(await screen.findByTestId("storage-location")).toHaveTextContent("Notes");
    expect(screen.getByTestId("storage-path")).toHaveTextContent(
      "Markdown files in a folder on this computer",
    );
  });

  it("copies browser documents into the picked folder when the box is checked", async () => {
    const user = userEvent.setup();
    const notes = folder("Notes");
    const target = createMemoryDirectory();
    await boot(
      createMemoryHandleStore(),
      new Map([[notes, target]]),
      createMemoryDirectory({ "Browser.md": "# Browser" }),
    );
    vi.stubGlobal("showDirectoryPicker", async () => notes);
    render(() => <LocalFolderSettings />);
    await user.click(screen.getByRole("checkbox", { name: "Copy my documents into the folder" }));
    await user.click(screen.getByRole("button", { name: "Use a folder on this computer…" }));
    await vi.waitFor(() => expect(titles()).toEqual(["Browser"]));
    expect(libraryFolderName()).toBe("Notes");
    await vi.waitFor(() => expect(target.files()["Browser.md"]).toBe("# Browser"));
  });

  it("switches a folder library back to browser storage", async () => {
    const user = userEvent.setup();
    const notes = folder("Notes");
    const store = createMemoryHandleStore({ handle: notes, active: true });
    await boot(
      store,
      new Map([[notes, createMemoryDirectory({ "Folder.md": "# Folder" })]]),
      createMemoryDirectory({ "Browser.md": "# Browser" }),
    );
    render(() => <LocalFolderSettings />);
    expect(screen.getByTestId("storage-location")).toHaveTextContent("Notes");
    expect(screen.getByText(/Browser storage keeps its own documents/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change folder…" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Use browser storage" }));
    await vi.waitFor(() => expect(libraryFolderName()).toBeNull());
    expect(titles()).toEqual(["Browser"]);
    expect(await store.read()).toEqual({ handle: notes, active: false, id: expect.any(String) });
    expect(await screen.findByRole("button", { name: "Switch to Notes" })).toBeInTheDocument();
  });

  it("switches back to the folder used before", async () => {
    const user = userEvent.setup();
    const notes = folder("Notes");
    await boot(
      createMemoryHandleStore({ handle: notes, active: false }),
      new Map([[notes, createMemoryDirectory({ "Folder.md": "# Folder" })]]),
      createMemoryDirectory({ "Browser.md": "# Browser" }),
    );
    render(() => <LocalFolderSettings />);
    await user.click(await screen.findByRole("button", { name: "Switch to Notes" }));
    await vi.waitFor(() => expect(libraryFolderName()).toBe("Notes"));
    expect(titles()).toEqual(["Folder"]);
  });

  it("shows why a folder could not be used", async () => {
    const user = userEvent.setup();
    await boot(createMemoryHandleStore(), new Map(), createMemoryDirectory());
    vi.stubGlobal("showDirectoryPicker", async () => {
      throw new DOMException("That folder contains system files.", "SecurityError");
    });
    render(() => <LocalFolderSettings />);
    await user.click(screen.getByRole("button", { name: "Use a folder on this computer…" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That folder contains system files.",
    );
  });
});
