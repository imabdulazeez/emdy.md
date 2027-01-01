import { render, screen, waitFor } from "@solidjs/testing-library";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { TEST_DOCUMENTS } from "~/test-documents";
import { resetDocumentState } from "~/state/document";
import { closePalette, openPalette, paletteOpen, resetPaletteState } from "~/state/palette";
import CommandPalette, {
  loadCommandPaletteDialog,
  resetCommandPaletteLoader,
} from "./CommandPalette";
import * as dialogModule from "./CommandPaletteDialog";

beforeEach(() => {
  resetCommandPaletteLoader();
  resetDocumentState(TEST_DOCUMENTS);
  flush();
});

afterEach(() => {
  resetCommandPaletteLoader();
  resetPaletteState();
  resetDocumentState();
});

describe("CommandPalette", () => {
  it("loads nothing and renders nothing while closed", () => {
    const load = vi.fn(async () => dialogModule);
    render(() => <CommandPalette load={load} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it("loads the dialog on first open and keeps it for later opens", async () => {
    const load = vi.fn(async () => dialogModule);
    render(() => <CommandPalette load={load} />);
    flush(() => openPalette());
    expect(await screen.findByRole("dialog", { name: "Command palette" })).toBeInTheDocument();
    flush(() => closePalette());
    expect(screen.queryByRole("dialog")).toBeNull();
    flush(() => openPalette());
    expect(await screen.findByRole("dialog", { name: "Command palette" })).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("closes again when the dialog cannot be loaded, and retries next time", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("offline"));
    load.mockResolvedValue(dialogModule);
    render(() => <CommandPalette load={load} />);
    flush(() => openPalette());
    await waitFor(() => expect(paletteOpen()).toBe(false));
    flush(() => openPalette());
    expect(await screen.findByRole("dialog", { name: "Command palette" })).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("shares one loader between callers", async () => {
    const load = vi.fn(async () => dialogModule);
    const [a, b] = await Promise.all([
      loadCommandPaletteDialog(load),
      loadCommandPaletteDialog(load),
    ]);
    expect(a).toBe(b);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
