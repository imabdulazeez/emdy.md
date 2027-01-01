import { createSignal, untrack } from "solid-js";
import { setShortcutsOpen } from "./ui";

const [paletteOpen, setPaletteOpenSignal] = createSignal(false);
const [paletteSeed, setPaletteSeed] = createSignal("");

export { paletteOpen, paletteSeed };

export function openPalette(seed = ""): void {
  setShortcutsOpen(false);
  setPaletteSeed(seed);
  setPaletteOpenSignal(true);
}

export function closePalette(): void {
  setPaletteOpenSignal(false);
}

export function togglePalette(): void {
  if (untrack(paletteOpen)) closePalette();
  else openPalette();
}

export function resetPaletteState(): void {
  setPaletteOpenSignal(false);
  setPaletteSeed("");
}
