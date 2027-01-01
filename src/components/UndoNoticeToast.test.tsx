import { render, screen } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { editorFocusRequested, resetUiState } from "~/state/ui";
import {
  resetUndoNoticeState,
  showUndoNotice,
  UNDO_NOTICE_MS,
  undoNotice,
} from "~/state/undo-notice";
import UndoNoticeToast from "./UndoNoticeToast";

afterEach(() => {
  vi.useRealTimers();
  resetUndoNoticeState();
  resetUiState();
});

describe("UndoNoticeToast", () => {
  it("shows any undoable notice and runs its undo", async () => {
    const user = userEvent.setup();
    const undo = vi.fn(() => true);
    render(() => <UndoNoticeToast />);
    flush(() => showUndoNotice({ message: "Replaced 4 matches in 2 documents", undo }));
    expect(screen.getByRole("status")).toHaveTextContent("Replaced 4 matches in 2 documents");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(undoNotice()).toBeNull();
  });

  it("leaves out Undo for an informational notice", () => {
    render(() => <UndoNoticeToast />);
    flush(() => showUndoNotice({ message: "Kept 2 edits made since" }));
    expect(screen.getByRole("status")).toHaveTextContent("Kept 2 edits made since");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument();
  });

  it("dismisses on its own after a while", () => {
    vi.useFakeTimers();
    render(() => <UndoNoticeToast />);
    flush(() => showUndoNotice({ message: "Replaced 1 match", undo: () => true }));
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
    vi.advanceTimersByTime(UNDO_NOTICE_MS);
    flush();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("dismisses on Escape and hands focus back to the pane", async () => {
    const user = userEvent.setup();
    render(() => <UndoNoticeToast />);
    flush(() => showUndoNotice({ message: "Replaced 1 match", undo: () => true }));
    screen.getByRole("button", { name: "Undo" }).focus();
    await user.keyboard("{Escape}");
    expect(undoNotice()).toBeNull();
    expect(editorFocusRequested()).toBe(true);
  });
});
