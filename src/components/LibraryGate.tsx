import { createSignal, Match, Show, Switch } from "solid-js";
import { desktopBridge, type DesktopBridge } from "~/lib/desktop/bridge";
import { chooseLibraryFolder } from "~/state/desktop";
import { libraryStatus, startLibrary, type LibraryStatus } from "~/state/library";
import {
  chooseBrowserFolder,
  folderError,
  folderModeAvailable,
  reconnectBrowserFolder,
  switchToBrowserStorage,
} from "~/state/library-folder";
import { Icon } from "./icons";

export interface LibraryGateProps {
  bridge?: DesktopBridge | null;
  picker?: boolean;
}

type ErrorStatus = Extract<LibraryStatus, { kind: "error" }>;
type ReconnectStatus = Extract<LibraryStatus, { kind: "reconnect" }>;

export default function LibraryGate(props: LibraryGateProps) {
  const bridge = props.bridge === undefined ? desktopBridge() : props.bridge;
  const picker = props.picker ?? folderModeAvailable();
  const [busy, setBusy] = createSignal(false);
  const run = async (task: () => Promise<unknown>) => {
    if (busy()) return;
    setBusy(true);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  };
  const retry = () => run(startLibrary);
  const choose = () => run(() => (bridge ? chooseLibraryFolder(bridge) : chooseBrowserFolder()));
  const reconnect = () => run(reconnectBrowserFolder);
  const browserStorage = () => run(() => switchToBrowserStorage());
  const status = libraryStatus;

  const FolderProblem = () => (
    <Show when={folderError()}>
      {(message) => (
        <p role="alert" class="text-text-muted">
          {message()}
        </p>
      )}
    </Show>
  );

  return (
    <div
      class="flex min-h-0 flex-1 items-center justify-center py-12"
      data-testid="library-gate"
      data-status={status().kind}
      aria-busy={status().kind === "loading" ? "true" : undefined}
    >
      <Switch>
        <Match when={status().kind === "reconnect" && (status() as ReconnectStatus)}>
          {(state) => (
            <section
              aria-labelledby="library-gate-title"
              class="mx-auto flex w-full max-w-sm flex-col gap-4 px-6 text-[13px] text-text"
            >
              <span
                aria-hidden="true"
                class="grid size-9 place-items-center rounded-[10px] bg-surface-raised text-text-muted"
              >
                <Icon name="folder" size={18} />
              </span>
              <div class="flex flex-col gap-1.5">
                <h2 id="library-gate-title" class="text-[15px] font-bold">
                  Reconnect to your folder
                </h2>
                <p class="text-text-muted">
                  Your documents are in “{state().folder}” on this computer. Your browser needs your
                  permission to open it again.
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" class="button-primary" disabled={busy()} onClick={reconnect}>
                  Reconnect to {state().folder}
                </button>
                <button
                  type="button"
                  class="button-quiet"
                  disabled={busy()}
                  onClick={browserStorage}
                >
                  Use browser storage instead
                </button>
              </div>
              <FolderProblem />
            </section>
          )}
        </Match>
        <Match when={status().kind === "error" && (status() as ErrorStatus)}>
          {(state) => (
            <section
              aria-labelledby="library-gate-title"
              class="mx-auto flex w-full max-w-sm flex-col gap-4 px-6 text-[13px] text-text"
            >
              <span
                aria-hidden="true"
                class="grid size-9 place-items-center rounded-[10px] bg-surface-raised text-text-muted"
              >
                <Icon name="folder" size={18} />
              </span>
              <div class="flex flex-col gap-1.5">
                <h2 id="library-gate-title" class="text-[15px] font-bold">
                  Couldn’t open your documents
                </h2>
                <p class="text-text-muted">{state().message}</p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" class="button-primary" disabled={busy()} onClick={retry}>
                  Try again
                </button>
                <Show when={bridge || (picker && state().folder !== undefined)}>
                  <button
                    type="button"
                    class="button-quiet gap-1.5"
                    disabled={busy()}
                    onClick={choose}
                  >
                    <Icon name="folder" size={14} />
                    Choose another folder…
                  </button>
                </Show>
                <Show when={!bridge && state().folder !== undefined}>
                  <button
                    type="button"
                    class="button-quiet"
                    disabled={busy()}
                    onClick={browserStorage}
                  >
                    Use browser storage instead
                  </button>
                </Show>
              </div>
              <FolderProblem />
            </section>
          )}
        </Match>
      </Switch>
    </div>
  );
}
