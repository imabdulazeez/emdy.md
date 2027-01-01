import { createSignal, flush, For, onCleanup, onSettled, Show } from "solid-js";
import { formatDeleted } from "~/lib/recency";
import { TRASH_RETENTION_MS, type TrashItem } from "~/lib/storage/trash";
import { purgeTrash, restoreDocument, trashedDocuments } from "~/state/library";
import DocumentIcon from "./DocumentIcon";
import { Icon } from "./icons";

export const RETENTION_DAYS = Math.round(TRASH_RETENTION_MS / (24 * 60 * 60 * 1000));

const EMPTY_TRASH = "all";
const TICK_MS = 30_000;

interface ConfirmationProps {
  label: string;
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
}

function Confirmation(props: ConfirmationProps) {
  let confirm: HTMLButtonElement | undefined;
  onSettled(() => {
    confirm?.focus();
  });
  return (
    <div
      role="group"
      aria-label={props.label}
      data-owns-escape
      class="flex min-h-9 flex-1 items-center gap-1 rounded-[10px] bg-danger-soft py-1 pr-1 pl-3 text-[12px] text-text"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        props.onCancel();
      }}
    >
      <span class="min-w-0 flex-1 truncate">{props.message}</span>
      <button
        ref={(el) => (confirm = el)}
        type="button"
        class="shrink-0 rounded-md px-1.5 py-0.5 font-bold text-danger hover:bg-surface"
        onClick={() => props.onConfirm()}
      >
        Delete
      </button>
      <button
        type="button"
        class="flex size-6 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-surface hover:text-text"
        aria-label="Cancel"
        onClick={() => props.onCancel()}
      >
        <Icon name="close" size={13} />
      </button>
    </div>
  );
}

export default function TrashSettings() {
  const [confirming, setConfirming] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [now, setNow] = createSignal(Date.now());
  const timer = setInterval(() => setNow(Date.now()), TICK_MS);
  onCleanup(() => clearInterval(timer));
  let section: HTMLDivElement | undefined;

  const run = async (task: () => Promise<unknown>) => {
    if (busy()) return;
    setBusy(true);
    setConfirming(null);
    try {
      await task();
    } finally {
      setBusy(false);
      flush();
      const active = document.activeElement;
      if (!active || active === document.body)
        section?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    }
  };

  const settleFocus = (trigger: string) => {
    queueMicrotask(() =>
      section?.querySelector<HTMLElement>(`[data-trash-focus="${trigger}"]`)?.focus(),
    );
  };

  const cancel = (trigger: string) => {
    setConfirming(null);
    settleFocus(trigger);
  };

  const row = (item: () => TrashItem) => (
    <li class="flex min-h-11 items-center gap-3 py-1.5" data-trash-item={item().id}>
      <Show
        when={confirming() === item().id}
        fallback={
          <>
            <DocumentIcon icon={item().icon ?? null} title={item().title} />
            <div class="flex min-w-0 flex-1 flex-col">
              <span class="truncate text-text">{item().title}</span>
              <span class="truncate text-[12px] text-text-muted">
                {formatDeleted(item().deletedAt, Math.max(now(), item().deletedAt))}
              </span>
            </div>
            <button
              type="button"
              class="button-quiet h-7 px-2.5 text-[12px]"
              aria-label={`Restore ${item().title}`}
              disabled={busy()}
              onClick={() => void run(() => restoreDocument(item().id))}
            >
              Restore
            </button>
            <button
              type="button"
              class="icon-button"
              aria-label={`Delete ${item().title} permanently`}
              title="Delete permanently"
              data-trash-focus={item().id}
              disabled={busy()}
              onClick={() => setConfirming(item().id)}
            >
              <Icon name="trash" size={14} />
            </button>
          </>
        }
      >
        <Confirmation
          label={`Delete ${item().title} permanently?`}
          message={`Delete “${item().title}” permanently? This can’t be undone.`}
          onConfirm={() => void run(() => purgeTrash([item().id]))}
          onCancel={() => cancel(item().id)}
        />
      </Show>
    </li>
  );

  return (
    <div ref={(el) => (section = el)} class="flex flex-col gap-3" data-testid="trash-settings">
      <p class="text-text-muted">
        Deleted documents stay here for {RETENTION_DAYS} days, then are removed for good.
      </p>
      <Show
        when={trashedDocuments().length > 0}
        fallback={<p class="text-text-muted">The trash is empty.</p>}
      >
        <ul aria-label="Deleted documents" class="flex flex-col divide-y divide-border">
          <For each={trashedDocuments()} keyed={(item) => item.id}>
            {(item) => row(item)}
          </For>
        </ul>
        <div class="flex">
          <Show
            when={confirming() === EMPTY_TRASH}
            fallback={
              <button
                type="button"
                class="button-quiet gap-1.5 text-danger"
                data-trash-focus={EMPTY_TRASH}
                disabled={busy()}
                onClick={() => setConfirming(EMPTY_TRASH)}
              >
                <Icon name="trash" size={14} />
                Empty trash
              </button>
            }
          >
            <Confirmation
              label="Empty trash?"
              message={`Permanently delete ${trashedDocuments().length === 1 ? "1 document" : `all ${trashedDocuments().length} documents`}? This can’t be undone.`}
              onConfirm={() => void run(() => purgeTrash())}
              onCancel={() => cancel(EMPTY_TRASH)}
            />
          </Show>
        </div>
      </Show>
    </div>
  );
}
