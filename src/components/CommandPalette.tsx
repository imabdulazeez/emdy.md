import { Dynamic } from "@solidjs/web";
import { createEffect, createSignal, Show, untrack, type Component } from "solid-js";
import { closePalette, paletteOpen } from "~/state/palette";

type DialogModule = typeof import("./CommandPaletteDialog");

let dialogModule: Promise<DialogModule> | null = null;

export function loadCommandPaletteDialog(
  load: () => Promise<DialogModule> = () => import("./CommandPaletteDialog"),
): Promise<DialogModule> {
  dialogModule ??= load().catch((error: unknown) => {
    dialogModule = null;
    throw error;
  });
  return dialogModule;
}

export function resetCommandPaletteLoader(): void {
  dialogModule = null;
}

export interface CommandPaletteProps {
  load?: () => Promise<DialogModule>;
}

export default function CommandPalette(props: CommandPaletteProps) {
  const [dialog, setDialog] = createSignal<Component | null>(null);

  createEffect(paletteOpen, (open) => {
    if (!open || untrack(dialog)) return;
    loadCommandPaletteDialog(props.load).then(
      (module) => setDialog(() => module.default),
      () => closePalette(),
    );
  });

  return (
    <Show when={paletteOpen() && dialog()}>
      {(component) => <Dynamic component={component()} />}
    </Show>
  );
}
