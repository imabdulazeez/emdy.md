import { createMemo, createSignal, For, onCleanup, onSettled, Show, untrack } from "solid-js";
import { trapTabKey } from "~/lib/focus-trap";
import { highlightSegments } from "~/lib/fuzzy";
import { paletteSections, type PaletteResult } from "~/lib/palette";
import { formatShortcut, isMacPlatform } from "~/lib/shortcuts";
import { availableCommands, type Command } from "~/state/commands";
import { activeDocumentId, documents, type DocumentRecord } from "~/state/document";
import { closePalette, paletteSeed } from "~/state/palette";
import {
  documentHeadings,
  openPaletteDocument,
  openPaletteHeading,
  warmHeadingIndex,
} from "~/state/palette-actions";
import DocumentIcon from "./DocumentIcon";
import { Icon } from "./icons";

type Result = PaletteResult<DocumentRecord, Command>;

const LIST_ID = "command-palette-list";

const optionId = (index: number) => `command-palette-option-${index}`;

function Highlighted(props: { text: string; positions: readonly number[] }) {
  return (
    <For each={highlightSegments(props.text, props.positions)}>
      {(segment) =>
        segment.match ? (
          <mark class="rounded-xs bg-selection text-text">{segment.text}</mark>
        ) : (
          segment.text
        )
      }
    </For>
  );
}

function ResultRow(props: {
  result: Result;
  index: number;
  active: boolean;
  mac: boolean;
  onHover: (index: number) => void;
  onChoose: (result: Result, split: boolean) => void;
}) {
  return (
    <div
      id={optionId(props.index)}
      role="option"
      aria-selected={props.active ? "true" : "false"}
      data-kind={props.result.kind}
      class="menu-item cursor-default text-[13px] aria-selected:bg-surface-raised aria-selected:text-text"
      onPointerMove={() => {
        if (!props.active) props.onHover(props.index);
      }}
      onClick={(event) => props.onChoose(props.result, props.mac ? event.metaKey : event.ctrlKey)}
    >
      <Show when={props.result.kind === "document" && props.result}>
        {(result) => (
          <>
            <DocumentIcon icon={result().doc.icon} title={result().doc.title} class="size-4" />
            <span class="min-w-0 flex-1 truncate">
              <Highlighted text={result().doc.title} positions={result().positions} />
            </span>
          </>
        )}
      </Show>
      <Show when={props.result.kind === "heading" && props.result}>
        {(result) => (
          <>
            <Icon name="hash" size={14} class="shrink-0 text-text-muted" />
            <span class="min-w-0 flex-1 truncate">
              <Highlighted text={result().heading.text} positions={result().positions} />
            </span>
            <span class="max-w-[40%] shrink-0 truncate text-[12px] text-text-muted">
              {result().doc.title}
            </span>
          </>
        )}
      </Show>
      <Show when={props.result.kind === "command" && props.result}>
        {(result) => (
          <>
            <span class="min-w-0 flex-1 truncate">
              <Highlighted text={result().command.label} positions={result().positions} />
            </span>
            <span class="shrink-0 text-[12px] text-text-muted">{result().command.group}</span>
            <Show when={result().command.keys}>
              {(keys) => <kbd class="shrink-0">{formatShortcut(keys(), props.mac)}</kbd>}
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}

export default function CommandPaletteDialog() {
  const mac = isMacPlatform();
  const previouslyFocused =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let dialog: HTMLDivElement | undefined;
  let input: HTMLInputElement | undefined;
  let list: HTMLDivElement | undefined;
  let settled = false;

  const [query, setQuery] = createSignal(untrack(paletteSeed));
  const [active, setActive] = createSignal(0);
  const commands = createMemo(() => availableCommands());
  const sections = createMemo(() =>
    paletteSections(query(), {
      documents: documents(),
      activeId: activeDocumentId(),
      headings: documentHeadings,
      commands: commands(),
    }),
  );
  const options = createMemo(() => sections().flatMap((section) => section.results));
  const offsets = createMemo(() => {
    const starts: number[] = [];
    let total = 0;
    for (const section of sections()) {
      starts.push(total);
      total += section.results.length;
    }
    return starts;
  });
  const activeIndex = () => Math.min(active(), Math.max(options().length - 1, 0));

  const restoreFocus = () => {
    if (previouslyFocused?.isConnected) previouslyFocused.focus();
  };

  const dismiss = () => {
    settled = true;
    closePalette();
    restoreFocus();
  };

  const choose = (result: Result, split: boolean) => {
    settled = true;
    closePalette();
    if (result.kind === "command") {
      restoreFocus();
      void result.command.run();
    } else if (result.kind === "document") {
      openPaletteDocument(result.doc.id, split);
    } else {
      openPaletteHeading(result.doc.id, result.heading.slug, split);
    }
  };

  const move = (step: number) => {
    const count = options().length;
    if (count === 0) return;
    const next = (activeIndex() + step + count) % count;
    setActive(next);
    queueMicrotask(() =>
      list?.querySelector(`#${optionId(next)}`)?.scrollIntoView?.({ block: "nearest" }),
    );
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(1);
        return;
      case "ArrowUp":
        event.preventDefault();
        move(-1);
        return;
      case "Enter": {
        event.preventDefault();
        const result = options()[activeIndex()];
        if (result) choose(result, mac ? event.metaKey : event.ctrlKey);
        return;
      }
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        dismiss();
        return;
      default:
        if (dialog) trapTabKey(event, dialog);
    }
  };

  onSettled(() => {
    input?.focus();
    input?.select();
    return warmHeadingIndex();
  });

  onCleanup(() => {
    if (settled) return;
    queueMicrotask(() => {
      const current = document.activeElement;
      if (!current || current === document.body || !current.isConnected) restoreFocus();
    });
  });

  return (
    <div
      class="fixed inset-0 z-50 flex items-start justify-center bg-scrim p-4 pt-[12vh] backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div
        ref={(el) => (dialog = el)}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        class="popover flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-[14px] text-text"
        onKeyDown={onKeyDown}
        onFocusOut={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && !dialog?.contains(next)) {
            settled = true;
            closePalette();
          }
        }}
      >
        <div class="flex items-center gap-2 border-b border-border px-3.5">
          <Icon name="search" size={15} class="shrink-0 text-text-muted" />
          <input
            ref={(el) => (input = el)}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={LIST_ID}
            aria-activedescendant={options().length > 0 ? optionId(activeIndex()) : undefined}
            aria-label="Search documents, headings, and commands"
            placeholder="Search documents, # headings, > commands"
            autocomplete="off"
            spellcheck={false}
            class="h-11 min-w-0 flex-1 bg-transparent text-[14px] text-text outline-none placeholder:text-text-faint"
            value={query()}
            onInput={(event) => {
              setQuery(event.currentTarget.value);
              setActive(0);
              if (list) list.scrollTop = 0;
            }}
          />
        </div>
        <div
          ref={(el) => (list = el)}
          id={LIST_ID}
          role="listbox"
          aria-label="Results"
          class="scrollbar-quiet max-h-[min(60vh,28rem)] overflow-y-auto p-1.5"
          onMouseDown={(event) => event.preventDefault()}
        >
          <Show
            when={options().length > 0}
            fallback={<p class="px-2.5 py-6 text-center text-[13px] text-text-muted">No results</p>}
          >
            <For each={sections()}>
              {(section, sectionIndex) => (
                <div role="group" aria-labelledby={`${LIST_ID}-${section.id}`}>
                  <div
                    id={`${LIST_ID}-${section.id}`}
                    role="presentation"
                    class="px-2 pt-2 pb-1 text-[11.5px] text-text-muted"
                  >
                    {section.label}
                  </div>
                  <For each={section.results}>
                    {(result, index) => {
                      const position = () => offsets()[sectionIndex()] + index();
                      return (
                        <ResultRow
                          result={result}
                          index={position()}
                          active={position() === activeIndex()}
                          mac={mac}
                          onHover={setActive}
                          onChoose={choose}
                        />
                      );
                    }}
                  </For>
                </div>
              )}
            </For>
          </Show>
        </div>
      </div>
    </div>
  );
}
