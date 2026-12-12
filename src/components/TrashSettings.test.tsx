import { render, screen, within } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { createMemoryDirectory, type MemoryDirectory } from "~/lib/storage/directory";
import { CATALOG_DIRECTORY } from "~/lib/storage/catalog";
import { seedDirectory } from "~/lib/storage/fixtures";
import { TRASH_DIRECTORY } from "~/lib/storage/trash";
import { TEST_DOCUMENTS } from "~/test-documents";
import { clearDocumentState, findDocument } from "~/state/document";
import {
  flushLibrary,
  resetLibraryState,
  startLibrary,
  trackLibrary,
  trashedDocuments,
  useLibraryDirectory,
} from "~/state/library";
import { moveToTrash, resetTrashState } from "~/state/trash";
import { resetWorkspaceState } from "~/state/workspace";
import TrashSettings, { RETENTION_DAYS } from "./TrashSettings";

let restore: (() => void) | undefined;
let directory: MemoryDirectory;

afterEach(() => {
  restore?.();
  restore = undefined;
  resetTrashState();
  resetLibraryState();
  clearDocumentState();
  resetWorkspaceState();
});

const trashFiles = () =>
  directory.childDirectory(CATALOG_DIRECTORY)?.childDirectory(TRASH_DIRECTORY)?.files() ?? {};

async function mountWithTrash(ids: readonly string[]) {
  directory = createMemoryDirectory();
  await seedDirectory(directory, TEST_DOCUMENTS);
  restore = useLibraryDirectory(async () => directory);
  await startLibrary();
  flush();
  render(() => {
    trackLibrary({
      document: {
        visibilityState: "visible",
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    return (
      <>
        <button type="button">Elsewhere</button>
        <TrashSettings />
      </>
    );
  });
  flush();
  for (const id of ids) flush(() => moveToTrash(id));
  await flushLibrary();
  flush();
}

const list = () => screen.getByRole("list", { name: "Deleted documents" });

describe("TrashSettings", () => {
  it("explains the retention period and says when the trash is empty", async () => {
    await mountWithTrash([]);
    expect(RETENTION_DAYS).toBe(30);
    expect(screen.getByText(/stay here for 30 days/)).toBeInTheDocument();
    expect(screen.getByText("The trash is empty.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Empty trash" })).toBeNull();
  });

  it("lists deleted documents with when they were deleted", async () => {
    await mountWithTrash(["weekly", "readng"]);
    const items = within(list()).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(list()).getByText("Reading list")).toBeInTheDocument();
    expect(within(list()).getByText("Weekly sync — product")).toBeInTheDocument();
    expect(within(list()).getAllByText("Deleted just now")).toHaveLength(2);
  });

  it("advances the deletion times while Settings stays open", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    try {
      await mountWithTrash(["weekly"]);
      expect(within(list()).getByText("Deleted just now")).toBeInTheDocument();
      vi.advanceTimersByTime(5 * 60_000);
      flush();
      expect(within(list()).getByText("Deleted 5m ago")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("restores a document into the library", async () => {
    const user = userEvent.setup();
    await mountWithTrash(["weekly"]);
    await user.click(screen.getByRole("button", { name: "Restore Weekly sync — product" }));
    await vi.waitFor(() => expect(findDocument("weekly")).toBeDefined());
    expect(directory.files()["Weekly sync — product.md"]).toBeDefined();
    expect(screen.getByText("The trash is empty.")).toBeInTheDocument();
  });

  it("keeps focus where the user moved it while a restore was pending", async () => {
    const user = userEvent.setup();
    await mountWithTrash(["weekly", "readng"]);
    const exclusive = directory.exclusive.bind(directory);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    directory.exclusive = (task) => gate.then(() => exclusive(task));
    await user.click(screen.getByRole("button", { name: "Restore Weekly sync — product" }));
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    elsewhere.focus();
    release();
    await vi.waitFor(() => expect(findDocument("weekly")).toBeDefined());
    flush();
    expect(within(list()).queryByText("Weekly sync — product")).toBeNull();
    expect(elsewhere).toHaveFocus();
  });

  it("deletes one document permanently after a confirmation that Escape cancels", async () => {
    const user = userEvent.setup();
    await mountWithTrash(["weekly", "readng"]);
    const remove = screen.getByRole("button", { name: "Delete Reading list permanently" });
    await user.click(remove);
    let prompt = screen.getByRole("group", { name: "Delete Reading list permanently?" });
    expect(prompt).toHaveTextContent("This can’t be undone.");
    await vi.waitFor(() =>
      expect(within(prompt).getByRole("button", { name: "Delete" })).toHaveFocus(),
    );
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Delete Reading list permanently?" })).toBeNull();
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "Delete Reading list permanently" })).toHaveFocus(),
    );
    await user.click(screen.getByRole("button", { name: "Delete Reading list permanently" }));
    prompt = screen.getByRole("group", { name: "Delete Reading list permanently?" });
    await user.click(within(prompt).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(trashedDocuments().map((item) => item.id)).toEqual(["weekly"]));
    expect(trashFiles()["readng.md"]).toBeUndefined();
    expect(within(list()).queryByText("Reading list")).toBeNull();
    expect(findDocument("readng")).toBeUndefined();
  });

  it("empties the whole trash after a confirmation", async () => {
    const user = userEvent.setup();
    await mountWithTrash(["weekly", "readng"]);
    await user.click(screen.getByRole("button", { name: "Empty trash" }));
    const prompt = screen.getByRole("group", { name: "Empty trash?" });
    expect(prompt).toHaveTextContent("Permanently delete all 2 documents?");
    await user.click(within(prompt).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(screen.getByText("The trash is empty.")).toBeInTheDocument());
    expect(Object.keys(trashFiles())).toEqual(["index.json"]);
  });

  it("cancels emptying the trash with the cancel button", async () => {
    const user = userEvent.setup();
    await mountWithTrash(["weekly"]);
    await user.click(screen.getByRole("button", { name: "Empty trash" }));
    expect(screen.getByRole("group", { name: "Empty trash?" })).toHaveTextContent(
      "Permanently delete 1 document?",
    );
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Empty trash?" })).toBeNull();
    expect(trashedDocuments()).toHaveLength(1);
  });
});
