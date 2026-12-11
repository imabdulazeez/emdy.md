import { render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import type { DesktopBridge } from "~/lib/desktop/bridge";
import { createMemoryDirectory, type MemoryDirectory } from "~/lib/storage/directory";
import { clearDocumentState, documents } from "~/state/document";
import {
  importStatus,
  resetLibraryState,
  startLibrary,
  useLibraryDirectory,
} from "~/state/library";
import FileDrop from "./FileDrop";

let restore: (() => void) | undefined;

afterEach(() => {
  restore?.();
  restore = undefined;
  resetLibraryState();
  clearDocumentState();
});

function transferOf(files: File[], types: string[] = ["Files"]): DataTransfer {
  return { files, types, dropEffect: "none" } as unknown as DataTransfer;
}

function drag(type: string, transfer: DataTransfer, target: EventTarget = document.body): Event {
  const event = new Event(type, { cancelable: true, bubbles: true });
  Object.defineProperty(event, "dataTransfer", { value: transfer });
  target.dispatchEvent(event);
  flush();
  return event;
}

describe("FileDrop", () => {
  it("shows the overlay only while files are dragged over the window", () => {
    render(() => <FileDrop bridge={null} onFiles={vi.fn()} />);
    flush();
    const files = transferOf([new File(["# A"], "A.md")]);
    expect(screen.queryByTestId("file-drop-overlay")).toBeNull();
    drag("dragenter", files);
    expect(screen.getByTestId("file-drop-overlay")).toHaveTextContent("Drop to import");
    drag("dragenter", files);
    drag("dragleave", files);
    expect(screen.getByTestId("file-drop-overlay")).toBeInTheDocument();
    drag("dragleave", files);
    expect(screen.queryByTestId("file-drop-overlay")).toBeNull();
  });

  it("stays hidden for text drags", () => {
    render(() => <FileDrop bridge={null} onFiles={vi.fn()} />);
    flush();
    drag("dragenter", transferOf([], ["text/plain"]));
    expect(screen.queryByTestId("file-drop-overlay")).toBeNull();
  });

  it("hands dropped files over and hides the overlay", () => {
    const onFiles = vi.fn();
    render(() => <FileDrop bridge={null} onFiles={onFiles} />);
    flush();
    const file = new File(["# A"], "A.md");
    drag("dragenter", transferOf([file]));
    const event = drag("drop", transferOf([file]));
    expect(event.defaultPrevented).toBe(true);
    expect(onFiles).toHaveBeenCalledWith([file]);
    expect(screen.queryByTestId("file-drop-overlay")).toBeNull();
  });

  it("imports dropped Markdown files into the library by default", async () => {
    const directory: MemoryDirectory = createMemoryDirectory();
    restore = useLibraryDirectory(async () => directory);
    await startLibrary();
    flush();
    render(() => <FileDrop bridge={null} />);
    flush();
    drag(
      "drop",
      transferOf([
        new File(["# Dropped\n\nhello"], "Dropped note.md", { type: "text/markdown" }),
        new File(["x"], "photo.png", { type: "image/png" }),
      ]),
    );
    await vi.waitFor(() =>
      expect(importStatus()).toEqual({ kind: "imported", imported: 1, skipped: 0, ignored: 1 }),
    );
    expect(documents().map((doc) => doc.title)).toEqual(["Dropped note"]);
    expect(directory.files()).toEqual({ "Dropped note.md": "# Dropped\n\nhello" });
  });

  it("leaves drops to the desktop app, which opens files in place", () => {
    const onFiles = vi.fn();
    render(() => <FileDrop bridge={{} as DesktopBridge} onFiles={onFiles} />);
    flush();
    const file = new File(["# A"], "A.md");
    drag("dragenter", transferOf([file]));
    expect(screen.queryByTestId("file-drop-overlay")).toBeNull();
    const event = drag("drop", transferOf([file]));
    expect(event.defaultPrevented).toBe(false);
    expect(onFiles).not.toHaveBeenCalled();
  });
});
