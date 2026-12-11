import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import {
  dismissUndoNotice,
  holdUndoNotice,
  releaseUndoNotice,
  resetUndoNoticeState,
  runUndoNotice,
  showUndoNotice,
  UNDO_NOTICE_MS,
  undoNotice,
} from "./undo-notice";

afterEach(() => {
  resetUndoNoticeState();
  flush();
  vi.useRealTimers();
});

describe("undo notice", () => {
  it("shows a notice and dismisses it after the undo window", () => {
    vi.useFakeTimers();
    flush(() => showUndoNotice({ message: "Done", undo: () => true }));
    expect(undoNotice()?.message).toBe("Done");
    vi.advanceTimersByTime(UNDO_NOTICE_MS - 1);
    flush();
    expect(undoNotice()).not.toBeNull();
    vi.advanceTimersByTime(1);
    flush();
    expect(undoNotice()).toBeNull();
  });

  it("holds while the reader is on it and restarts the window on release", () => {
    vi.useFakeTimers();
    flush(() => showUndoNotice({ message: "Done", undo: () => true }));
    holdUndoNotice();
    vi.advanceTimersByTime(UNDO_NOTICE_MS * 3);
    flush();
    expect(undoNotice()).not.toBeNull();
    releaseUndoNotice();
    vi.advanceTimersByTime(UNDO_NOTICE_MS);
    flush();
    expect(undoNotice()).toBeNull();
  });

  it("replaces an earlier notice with a newer one", () => {
    const first = vi.fn(() => true);
    const second = vi.fn(() => true);
    flush(() => showUndoNotice({ message: "First", undo: first }));
    flush(() => showUndoNotice({ message: "Second", undo: second }));
    expect(undoNotice()?.message).toBe("Second");
  });

  it("runs the undo once and clears the notice", async () => {
    const undo = vi.fn(async () => true);
    flush(() => showUndoNotice({ message: "Done", undo }));
    const run = runUndoNotice();
    flush();
    expect(await run).toBe(true);
    expect(undoNotice()).toBeNull();
    expect(await runUndoNotice()).toBe(false);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("dismisses without undoing", async () => {
    const undo = vi.fn(() => true);
    flush(() => showUndoNotice({ message: "Done", undo }));
    flush(() => dismissUndoNotice());
    expect(undoNotice()).toBeNull();
    expect(await runUndoNotice()).toBe(false);
    expect(undo).not.toHaveBeenCalled();
  });

  it("shows a notice without an undo as information only", async () => {
    flush(() => showUndoNotice({ message: "Kept 1 edit" }));
    expect(await runUndoNotice()).toBe(false);
    flush();
    expect(undoNotice()?.message).toBe("Kept 1 edit");
  });
});
