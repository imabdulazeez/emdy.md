import { createSignal, onSettled, Show } from "solid-js";
import type { DesktopBridge } from "~/lib/desktop/bridge";
import { desktopBridge } from "~/lib/desktop/bridge";
import { startFileDrop } from "~/state/file-drop";
import { importLibraryFiles } from "~/state/library";
import { Icon } from "./icons";

export interface FileDropProps {
  bridge?: DesktopBridge | null;
  onFiles?: (files: File[]) => void;
}

export default function FileDrop(props: FileDropProps) {
  const [active, setActive] = createSignal(false);

  onSettled(() =>
    startFileDrop(
      {
        onActive: setActive,
        onFiles: (files) => (props.onFiles ?? ((next) => void importLibraryFiles(next)))(files),
      },
      window,
      props.bridge === undefined ? desktopBridge() : props.bridge,
    ),
  );

  return (
    <Show when={active()}>
      <div
        class="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4 backdrop-blur-sm"
        data-testid="file-drop-overlay"
      >
        <div class="flex flex-col items-center gap-1.5 rounded-[12px] border-2 border-dashed border-accent bg-glass px-8 py-6 text-center text-[13px] text-text shadow-pop">
          <Icon name="upload" size={18} class="mb-1 text-accent" />
          <span class="font-bold">Drop to import</span>
          <span class="text-text-muted">Markdown files and emdy exports become new documents.</span>
        </div>
      </div>
    </Show>
  );
}
