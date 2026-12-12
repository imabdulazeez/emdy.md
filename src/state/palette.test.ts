import { afterEach, describe, expect, it } from "vite-plus/test";
import { flush } from "solid-js";
import {
  closePalette,
  openPalette,
  paletteOpen,
  paletteSeed,
  resetPaletteState,
  togglePalette,
} from "./palette";
import { resetUiState, setShortcutsOpen, shortcutsOpen } from "./ui";

afterEach(() => {
  resetPaletteState();
  resetUiState();
});

describe("palette visibility", () => {
  it("opens with a seed query, closes, and toggles", () => {
    setShortcutsOpen(true);
    openPalette(">");
    flush();
    expect(paletteOpen()).toBe(true);
    expect(paletteSeed()).toBe(">");
    expect(shortcutsOpen()).toBe(false);
    closePalette();
    flush();
    expect(paletteOpen()).toBe(false);
    togglePalette();
    flush();
    expect(paletteOpen()).toBe(true);
    expect(paletteSeed()).toBe("");
    togglePalette();
    flush();
    expect(paletteOpen()).toBe(false);
  });

  it("resets to closed with no seed", () => {
    openPalette("#");
    resetPaletteState();
    flush();
    expect(paletteOpen()).toBe(false);
    expect(paletteSeed()).toBe("");
  });
});
