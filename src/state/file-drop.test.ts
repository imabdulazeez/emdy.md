import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { DesktopBridge } from "~/lib/desktop/bridge";
import { carriesFiles, startFileDrop } from "./file-drop";

function dragEvent(type: string, files: File[] = [], types: string[] = ["Files"]): DragEvent {
  const event = new Event(type, { cancelable: true, bubbles: true }) as DragEvent;
  Object.defineProperty(event, "dataTransfer", {
    value: { files, types, dropEffect: "none" },
  });
  return event;
}

let cleanup: (() => void)[] = [];

afterEach(() => {
  for (const step of cleanup) step();
  cleanup = [];
});

function setup() {
  const target = document.createElement("div");
  document.body.append(target);
  const onActive = vi.fn();
  const onFiles = vi.fn();
  const stop = startFileDrop({ onActive, onFiles }, window, null);
  cleanup.push(stop, () => target.remove());
  return { target, onActive, onFiles, stop };
}

describe("carriesFiles", () => {
  it("is true only for drags that carry files", () => {
    expect(carriesFiles(dragEvent("dragover").dataTransfer)).toBe(true);
    expect(carriesFiles(dragEvent("dragover", [], ["text/plain"]).dataTransfer)).toBe(false);
    expect(carriesFiles(null)).toBe(false);
    expect(carriesFiles(undefined)).toBe(false);
  });
});

describe("startFileDrop", () => {
  it("shows while files are dragged over the window and hides once the drag leaves it", () => {
    const { target, onActive } = setup();
    const enter = dragEvent("dragenter");
    target.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(onActive).toHaveBeenLastCalledWith(true);
    target.dispatchEvent(dragEvent("dragenter"));
    target.dispatchEvent(dragEvent("dragleave"));
    expect(onActive).toHaveBeenCalledTimes(1);
    target.dispatchEvent(dragEvent("dragleave"));
    expect(onActive).toHaveBeenLastCalledWith(false);
    expect(onActive).toHaveBeenCalledTimes(2);
  });

  it("accepts a file drag as a copy and keeps it from the editor", () => {
    const { target, onActive } = setup();
    const over = dragEvent("dragover");
    const bubbled = vi.fn();
    target.addEventListener("dragover", bubbled);
    target.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(over.dataTransfer?.dropEffect).toBe("copy");
    expect(onActive).toHaveBeenLastCalledWith(true);
    expect(bubbled).not.toHaveBeenCalled();
  });

  it("hands dropped files to the importer and hides", () => {
    const { target, onActive, onFiles } = setup();
    const files = [new File(["# A"], "A.md"), new File(["x"], "photo.png")];
    target.dispatchEvent(dragEvent("dragenter", files));
    const drop = dragEvent("drop", files);
    const bubbled = vi.fn();
    target.addEventListener("drop", bubbled);
    target.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
    expect(bubbled).not.toHaveBeenCalled();
    expect(onFiles).toHaveBeenCalledWith(files);
    expect(onActive).toHaveBeenLastCalledWith(false);
  });

  it("leaves text drags, such as moving a selection in the editor, alone", () => {
    const { target, onActive, onFiles } = setup();
    for (const type of ["dragenter", "dragover", "drop"]) {
      const event = dragEvent(type, [], ["text/plain"]);
      target.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(onActive).not.toHaveBeenCalled();
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("ignores a file drag that arrives with no files", () => {
    const { target, onFiles } = setup();
    const drop = dragEvent("drop", []);
    target.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("stops listening and hides when stopped", () => {
    const { target, onActive, onFiles, stop } = setup();
    target.dispatchEvent(dragEvent("dragenter"));
    stop();
    expect(onActive).toHaveBeenLastCalledWith(false);
    const drop = dragEvent("drop", [new File([""], "A.md")]);
    target.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(false);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("registers nothing in the desktop app, where drops open files in place", () => {
    const target = new EventTarget();
    const add = vi.spyOn(target, "addEventListener");
    const onFiles = vi.fn();
    const stop = startFileDrop(
      { onActive: vi.fn(), onFiles },
      target as unknown as Window,
      {} as DesktopBridge,
    );
    expect(add).not.toHaveBeenCalled();
    const drop = dragEvent("drop", [new File([""], "A.md")]);
    target.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(false);
    expect(onFiles).not.toHaveBeenCalled();
    expect(stop()).toBeUndefined();
  });
});
