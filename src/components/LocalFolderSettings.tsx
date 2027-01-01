import { createSignal, createUniqueId, onSettled, Show } from "solid-js";
import { libraryFolderName } from "~/state/library";
import {
  chooseBrowserFolder,
  folderError,
  loadRememberedFolder,
  rememberedFolder,
  reopenRememberedFolder,
  switchToBrowserStorage,
} from "~/state/library-folder";
import { Icon } from "./icons";

export default function LocalFolderSettings() {
  const copyId = createUniqueId();
  const [copy, setCopy] = createSignal(false);
  const [busy, setBusy] = createSignal(false);

  onSettled(() => {
    void loadRememberedFolder();
  });

  const run = async (task: () => Promise<unknown>) => {
    if (busy()) return;
    setBusy(true);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  };

  const otherFolder = () => {
    const record = rememberedFolder();
    return record && !record.active ? record.handle.name : null;
  };

  return (
    <div class="flex flex-col gap-3" data-testid="local-folder-settings">
      <Show
        when={libraryFolderName()}
        fallback={
          <>
            <p class="text-text-muted">
              Or keep your documents as .md files in a folder on this computer. Your browser will
              ask for permission to edit the folder. Switching back to browser storage keeps both
              sets of documents; nothing is copied or deleted unless you ask.
            </p>
            <label for={copyId} class="flex items-center gap-2 text-text-muted">
              <input
                id={copyId}
                type="checkbox"
                class="size-3.5 accent-accent"
                checked={copy()}
                onChange={(event) => setCopy(event.currentTarget.checked)}
              />
              Copy my documents into the folder
            </label>
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="button-quiet gap-1.5"
                disabled={busy()}
                onClick={() => run(() => chooseBrowserFolder({ copy: copy() }))}
              >
                <Icon name="folder" size={14} />
                Use a folder on this computer…
              </button>
              <Show when={otherFolder()}>
                {(name) => (
                  <button
                    type="button"
                    class="button-quiet gap-1.5"
                    disabled={busy()}
                    onClick={() => run(() => reopenRememberedFolder())}
                  >
                    <Icon name="folder" size={14} />
                    Switch to {name()}
                  </button>
                )}
              </Show>
            </div>
          </>
        }
      >
        {(name) => (
          <>
            <div class="flex items-start gap-3">
              <span
                aria-hidden="true"
                class="grid size-8 shrink-0 place-items-center rounded-[9px] bg-surface-raised text-text-muted"
              >
                <Icon name="folder" size={16} />
              </span>
              <div class="flex min-w-0 flex-col gap-1">
                <p class="truncate font-bold text-text" data-testid="storage-location">
                  {name()}
                </p>
                <p class="text-text-muted" data-testid="storage-path">
                  Markdown files in a folder on this computer
                </p>
              </div>
            </div>
            <p class="text-text-muted">
              Browser storage keeps its own documents. Nothing is copied or deleted when you switch.
            </p>
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="button-quiet gap-1.5"
                disabled={busy()}
                onClick={() => run(() => chooseBrowserFolder())}
              >
                <Icon name="folder" size={14} />
                Change folder…
              </button>
              <button
                type="button"
                class="button-quiet gap-1.5"
                disabled={busy()}
                onClick={() => run(() => switchToBrowserStorage())}
              >
                <Icon name="monitor" size={14} />
                Use browser storage
              </button>
            </div>
          </>
        )}
      </Show>
      <Show when={folderError()}>
        {(message) => (
          <p role="alert" class="text-text-muted">
            {message()}
          </p>
        )}
      </Show>
    </div>
  );
}
