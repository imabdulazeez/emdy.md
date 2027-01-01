import { render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createMemoryBridge } from "~/lib/desktop/memory-bridge";
import { createMemoryDirectory } from "~/lib/storage/directory";
import { createMemoryHandleStore } from "~/lib/storage/handle-store";
import {
  defaultDirectorySource,
  resetLibraryState,
  startLibrary,
  useLibraryDirectory,
} from "~/state/library";
import StorageSettings from "./StorageSettings";

let restore: (() => void) | undefined;

afterEach(() => {
  restore?.();
  restore = undefined;
  resetLibraryState();
});

describe("StorageSettings", () => {
  it("names the browser's storage and shows only how much it uses", async () => {
    render(() => (
      <StorageSettings bridge={null} usage={async () => ({ usage: 12_345, quota: 1e9 })} />
    ));
    expect(screen.getByTestId("storage-location")).toHaveTextContent("This browser");
    expect(screen.queryByText(/plain Markdown files/)).toBeNull();
    expect(await screen.findByTestId("storage-usage")).toHaveTextContent("12 KB used");
  });

  it("omits the usage line when the browser reports no estimate", async () => {
    render(() => <StorageSettings bridge={null} usage={async () => null} />);
    expect(await screen.findByTestId("storage-location")).toBeInTheDocument();
    expect(screen.queryByTestId("storage-usage")).toBeNull();
  });

  it("shows the documents folder instead of browser storage in the desktop app", () => {
    render(() => (
      <StorageSettings
        bridge={createMemoryBridge(null)}
        usage={async () => ({ usage: 1, quota: 1 })}
      />
    ));
    expect(screen.getByTestId("folder-settings")).toBeInTheDocument();
    expect(screen.queryByText("This browser")).toBeNull();
    expect(screen.queryByTestId("storage-usage")).toBeNull();
  });

  it("detects the browser when no bridge is given", () => {
    render(() => <StorageSettings usage={async () => null} />);
    expect(screen.getByTestId("storage-location")).toHaveTextContent("This browser");
  });

  it("offers a folder on this computer where the browser can pick one", () => {
    render(() => <StorageSettings bridge={null} picker usage={async () => null} />);
    expect(screen.getByTestId("storage-location")).toHaveTextContent("This browser");
    expect(screen.getByTestId("local-folder-settings")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Use a folder on this computer…" }),
    ).toBeInTheDocument();
  });

  it("hides folder mode where the browser has no folder picker", () => {
    render(() => <StorageSettings bridge={null} picker={false} usage={async () => null} />);
    expect(screen.queryByTestId("local-folder-settings")).toBeNull();
    expect(screen.queryByRole("button", { name: "Use a folder on this computer…" })).toBeNull();
  });

  it("hides folder mode in the desktop app", () => {
    render(() => (
      <StorageSettings bridge={createMemoryBridge(null)} picker usage={async () => null} />
    ));
    expect(screen.queryByTestId("local-folder-settings")).toBeNull();
  });

  it("shows the open folder instead of browser storage in folder mode", async () => {
    const handle = {
      kind: "directory",
      name: "Notes",
      queryPermission: async () => "granted",
    } as unknown as FileSystemDirectoryHandle;
    restore = useLibraryDirectory(() =>
      defaultDirectorySource(
        { showDirectoryPicker: async () => handle },
        {
          store: createMemoryHandleStore({ handle, active: true }),
          open: async () => createMemoryDirectory(),
        },
      ),
    );
    await startLibrary();
    render(() => <StorageSettings bridge={null} picker usage={async () => null} />);
    expect(screen.getByTestId("storage-location")).toHaveTextContent("Notes");
    expect(screen.queryByText("This browser")).toBeNull();
    expect(screen.getByRole("button", { name: "Use browser storage" })).toBeInTheDocument();
  });
});
