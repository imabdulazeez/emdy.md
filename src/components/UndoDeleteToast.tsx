import { Show } from "solid-js";
import {
  deletedNotice,
  dismissDeletedNotice,
  holdDeletedNotice,
  releaseDeletedNotice,
  undoDelete,
} from "~/state/trash";
import { requestPaneFocus } from "~/state/ui";
import { Icon } from "./icons";

export default function UndoDeleteToast() {
  const onFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget;
    if (next instanceof Node && (event.currentTarget as HTMLElement).contains(next)) return;
    releaseDeletedNotice("focus");
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    dismissDeletedNotice();
    requestPaneFocus();
  };

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-testid="undo-delete"
      class="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4"
    >
      <Show when={deletedNotice()}>
        {(notice) => (
          <div
            class="pointer-events-auto flex max-w-full min-w-0 items-center gap-1 rounded-[10px] border border-border bg-glass py-1 pr-1 pl-3 text-[12.5px] text-text shadow-pop backdrop-blur-sm"
            data-owns-escape
            onMouseEnter={() => holdDeletedNotice("pointer")}
            onMouseLeave={() => releaseDeletedNotice("pointer")}
            onFocusIn={() => holdDeletedNotice("focus")}
            onFocusOut={onFocusOut}
            onKeyDown={onKeyDown}
          >
            <span class="min-w-0 truncate">Deleted “{notice().title}”</span>
            <button
              type="button"
              class="shrink-0 rounded-md px-2 py-1 font-bold text-accent hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
              onClick={() => void undoDelete()}
            >
              Undo
            </button>
            <button
              type="button"
              class="icon-button size-6 min-w-6"
              aria-label="Dismiss"
              title="Dismiss"
              onClick={() => dismissDeletedNotice()}
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        )}
      </Show>
    </div>
  );
}
