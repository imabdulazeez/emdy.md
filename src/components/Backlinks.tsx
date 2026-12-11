import { createMemo, createSignal, For, Show } from "solid-js";
import type { BacklinkGroup, BacklinkReport } from "~/lib/backlinks";
import { isMacPlatform, isSplitClick } from "~/lib/shortcuts";
import { cn } from "~/lib/utils";
import {
  linkMention,
  openBacklink,
  trackBacklinks,
  type BacklinkKind,
  type FrameScheduler,
} from "~/state/backlinks";
import { activeDocumentId, documents, type DocumentRecord } from "~/state/document";
import DocumentIcon from "./DocumentIcon";
import { Icon } from "./icons";

export interface BacklinksProps {
  report?: () => BacklinkReport | null;
  frame?: FrameScheduler;
}

const HEADER_CLASS =
  "-mx-1 flex h-6 items-center gap-1 rounded-md px-1 text-[11.5px] text-text-muted outline-none hover:bg-hover hover:text-text focus-visible:ring-2 focus-visible:ring-accent";

const EMPTY_CLASS = "px-2 py-1 text-[12px] leading-relaxed text-text-muted";

function Chevron(props: { collapsed: boolean }) {
  return (
    <Icon
      name="chevron-down"
      size={11}
      class={cn(
        "transition-transform duration-150 motion-reduce:transition-none",
        props.collapsed && "-rotate-90",
      )}
    />
  );
}

interface EntryProps {
  group: BacklinkGroup;
  kind: BacklinkKind;
  doc: DocumentRecord | undefined;
  onOpen: (event: MouseEvent) => void;
  onLink?: () => void;
}

function BacklinkEntry(props: EntryProps) {
  const name = () => props.doc?.title ?? "";
  const snippetId = () => `backlink-${props.kind}-${props.group.id}`;
  return (
    <li class="group/backlink relative">
      <button
        type="button"
        class={cn(
          "flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-[12.5px] leading-[1.4] text-text-muted outline-none hover:bg-hover hover:text-text focus-visible:ring-2 focus-visible:ring-accent",
          props.onLink && "pr-14",
        )}
        aria-label={name()}
        aria-describedby={snippetId()}
        onClick={(event) => props.onOpen(event)}
      >
        <span class="flex min-w-0 items-center gap-2">
          <DocumentIcon icon={props.doc?.icon ?? null} title={name()} />
          <span class="min-w-0 flex-1 truncate">{name()}</span>
          <Show when={props.group.count > 1}>
            <span
              class="shrink-0 text-[11.5px] text-text-muted tabular-nums"
              aria-label={`${props.group.count} ${props.kind === "link" ? "links" : "mentions"}`}
            >
              {props.group.count}
            </span>
          </Show>
        </span>
        <span id={snippetId()} class="line-clamp-2 pl-6 text-[12px] text-text-muted">
          {props.group.first.snippet.before}
          <span class="text-text">{props.group.first.snippet.match}</span>
          {props.group.first.snippet.after}
        </span>
      </button>
      <Show when={props.onLink}>
        {(onLink) => (
          <button
            type="button"
            class="icon-button absolute top-1 right-1 h-6 px-2 text-[12px]"
            aria-label={`Link mention in ${name()}`}
            title="Turn this mention into a link"
            onClick={() => onLink()()}
          >
            Link
          </button>
        )}
      </Show>
    </li>
  );
}

export default function Backlinks(props: BacklinksProps) {
  const mac = isMacPlatform();
  const report = props.report ?? trackBacklinks();
  const [expanded, setExpanded] = createSignal(true);
  const [mentionsExpanded, setMentionsExpanded] = createSignal(false);
  const byId = createMemo(() => new Map(documents().map((doc) => [doc.id, doc])));
  const current = () => {
    const value = report();
    return value && value.target === activeDocumentId() ? value : null;
  };
  const links = () => current()?.links ?? [];
  const mentions = () => current()?.mentions ?? [];

  const open = (group: BacklinkGroup, kind: BacklinkKind, event: MouseEvent) => {
    const target = current()?.target;
    if (!target) return;
    openBacklink(group.id, target, kind, isSplitClick(event, mac), props.frame);
  };

  const link = (group: BacklinkGroup) => {
    const target = current()?.target;
    if (target) linkMention(group.id, target);
  };

  return (
    <section aria-labelledby="backlinks-heading" class="flex max-h-[45%] min-h-0 shrink-0 flex-col">
      <h2 class="px-5 pt-2 pb-1">
        <button
          id="backlinks-heading"
          type="button"
          class={HEADER_CLASS}
          aria-expanded={expanded() ? "true" : "false"}
          aria-controls="backlinks-body"
          onClick={() => setExpanded(!expanded())}
        >
          Linked from
          <Show when={links().length > 0}>
            <span aria-hidden="true" class="tabular-nums">
              ({links().length})
            </span>
          </Show>
          <Chevron collapsed={!expanded()} />
        </button>
      </h2>
      <Show when={expanded()}>
        <div id="backlinks-body" class="scrollbar-quiet min-h-0 overflow-y-auto px-4 pb-6">
          <Show when={current()}>
            <Show
              when={links().length > 0}
              fallback={<p class={EMPTY_CLASS}>No other documents link here yet.</p>}
            >
              <ul aria-label="Linked from" class="flex flex-col gap-0.5">
                <For each={links()} keyed={(group) => group.id}>
                  {(group) => (
                    <BacklinkEntry
                      group={group()}
                      kind="link"
                      doc={byId().get(group().id)}
                      onOpen={(event) => open(group(), "link", event)}
                    />
                  )}
                </For>
              </ul>
            </Show>
            <div class="mt-2 px-1">
              <button
                id="unlinked-mentions-heading"
                type="button"
                class={HEADER_CLASS}
                aria-expanded={mentionsExpanded() ? "true" : "false"}
                aria-controls="unlinked-mentions-body"
                onClick={() => setMentionsExpanded(!mentionsExpanded())}
              >
                Unlinked mentions
                <Show when={mentions().length > 0}>
                  <span aria-hidden="true" class="tabular-nums">
                    ({mentions().length})
                  </span>
                </Show>
                <Chevron collapsed={!mentionsExpanded()} />
              </button>
            </div>
            <Show when={mentionsExpanded()}>
              <div id="unlinked-mentions-body">
                <Show
                  when={mentions().length > 0}
                  fallback={<p class={EMPTY_CLASS}>No unlinked mentions.</p>}
                >
                  <ul aria-label="Unlinked mentions" class="flex flex-col gap-0.5">
                    <For each={mentions()} keyed={(group) => group.id}>
                      {(group) => (
                        <BacklinkEntry
                          group={group()}
                          kind="mention"
                          doc={byId().get(group().id)}
                          onOpen={(event) => open(group(), "mention", event)}
                          onLink={() => link(group())}
                        />
                      )}
                    </For>
                  </ul>
                </Show>
              </div>
            </Show>
          </Show>
        </div>
      </Show>
    </section>
  );
}
