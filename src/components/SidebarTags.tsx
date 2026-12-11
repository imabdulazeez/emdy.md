import { createEffect, createSignal, For, Show } from "solid-js";
import type { TagNode } from "~/lib/tags";
import { cn } from "~/lib/utils";
import { clearTagFilter, tagFilter, tagFilterLabel, tagTree, toggleTagFilter } from "~/state/tags";
import { setTagsCollapsed, tagsCollapsed } from "~/state/workspace";
import { Icon } from "./icons";
import { SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "./ui/sidebar";

export function documentCount(count: number): string {
  return count === 1 ? "1 document" : `${count} documents`;
}

export function TagFilterChip(props: { onClear?: () => void }) {
  return (
    <Show when={tagFilterLabel()}>
      {(label) => (
        <div role="group" aria-label="Tag filter" data-tag-filter="" class="flex pt-2">
          <span class="inline-flex h-6 max-w-full min-w-0 items-center gap-1 rounded-full bg-accent-soft pr-0.5 pl-2 text-[12px] text-accent">
            <Icon name="hash" size={12} class="shrink-0" />
            <span class="min-w-0 truncate">{label()}</span>
            <button
              type="button"
              class="flex size-5 shrink-0 items-center justify-center rounded-full outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent"
              aria-label={`Clear tag filter #${label()}`}
              title="Clear tag filter"
              onClick={() => {
                clearTagFilter();
                props.onClear?.();
              }}
            >
              <Icon name="close" size={11} />
            </button>
          </span>
        </div>
      )}
    </Show>
  );
}

interface TagRowProps {
  node: TagNode;
  depth: number;
  expanded: (key: string) => boolean;
  onToggle: (key: string) => void;
}

function TagRow(props: TagRowProps) {
  const hasChildren = () => props.node.children.length > 0;
  const selected = () => tagFilter() === props.node.key;
  const open = () => hasChildren() && props.expanded(props.node.key);
  const listId = () => `tag-children-${props.node.key.replace(/[^\p{L}\p{N}_-]/gu, "-")}`;

  return (
    <SidebarMenuItem data-tag-row="" data-tag-key={props.node.key}>
      <Show when={hasChildren()}>
        <button
          type="button"
          class="absolute top-0 z-10 flex h-7 w-5 items-center justify-center rounded-md text-text-faint outline-none hover:text-text focus-visible:ring-2 focus-visible:ring-accent"
          style={{ left: `${props.depth * 14 + 4}px` }}
          aria-label={`${open() ? "Collapse" : "Expand"} #${props.node.label}`}
          aria-expanded={open() ? "true" : "false"}
          aria-controls={listId()}
          onClick={() => props.onToggle(props.node.key)}
        >
          <Icon
            name="chevron-down"
            size={11}
            class={cn(
              "transition-transform duration-150 motion-reduce:transition-none",
              !open() && "-rotate-90",
            )}
          />
        </button>
      </Show>
      <SidebarMenuButton
        isActive={selected()}
        aria-pressed={selected() ? "true" : "false"}
        aria-label={`#${props.node.label}, ${documentCount(props.node.count)}`}
        title={`Show documents tagged #${props.node.label}`}
        class="h-7 gap-1.5 rounded-[10px] pr-2.5 text-[12.5px] data-[active=true]:shadow-none"
        style={{ "padding-left": `${props.depth * 14 + 24}px` }}
        onClick={() => toggleTagFilter(props.node.key)}
      >
        <Icon name="hash" size={12} class="text-text-faint" />
        <span class="min-w-0 flex-1">{props.node.name}</span>
        <span aria-hidden="true" class="shrink-0 text-[11.5px] text-text-muted tabular-nums">
          {props.node.count}
        </span>
      </SidebarMenuButton>
      <Show when={open()}>
        <SidebarMenu id={listId()} aria-label={`#${props.node.label}`} class="gap-px">
          <For each={props.node.children} keyed={(child) => child.key}>
            {(child) => (
              <TagRow
                node={child()}
                depth={props.depth + 1}
                expanded={props.expanded}
                onToggle={props.onToggle}
              />
            )}
          </For>
        </SidebarMenu>
      </Show>
    </SidebarMenuItem>
  );
}

export default function SidebarTags() {
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set());
  const isExpanded = (key: string) => expanded().has(key);
  const toggle = (key: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  createEffect(tagFilter, (key) => {
    if (key === null) return;
    const segments = key.split("/").slice(0, -1);
    const parents = segments.map((_, index) => segments.slice(0, index + 1).join("/"));
    if (parents.length === 0) return;
    setExpanded((current) =>
      parents.every((parent) => current.has(parent)) ? current : new Set([...current, ...parents]),
    );
  });

  return (
    <Show when={tagTree().length > 0}>
      <section
        data-tags=""
        aria-labelledby="sidebar-tags"
        class="flex max-h-[35%] min-h-0 shrink-0 flex-col px-2 pt-1"
      >
        <SidebarGroupLabel>
          <button
            id="sidebar-tags"
            type="button"
            class="-mx-1 flex h-6 items-center gap-1 rounded-md px-1 outline-none hover:bg-hover hover:text-text-muted focus-visible:ring-2 focus-visible:ring-accent"
            aria-expanded={tagsCollapsed() ? "false" : "true"}
            aria-controls="sidebar-tags-list"
            onClick={() => setTagsCollapsed(!tagsCollapsed())}
          >
            Tags
            <Show when={tagsCollapsed()}>
              <span aria-hidden="true" class="tabular-nums">
                ({tagTree().length})
              </span>
            </Show>
            <Icon
              name="chevron-down"
              size={11}
              class={cn(
                "transition-transform duration-150 motion-reduce:transition-none",
                tagsCollapsed() && "-rotate-90",
              )}
            />
          </button>
        </SidebarGroupLabel>
        <Show when={!tagsCollapsed()}>
          <SidebarMenu
            id="sidebar-tags-list"
            aria-labelledby="sidebar-tags"
            class="scrollbar-quiet min-h-0 gap-px overflow-y-auto overflow-x-hidden pb-1"
          >
            <For each={tagTree()} keyed={(node) => node.key}>
              {(node) => <TagRow node={node()} depth={0} expanded={isExpanded} onToggle={toggle} />}
            </For>
          </SidebarMenu>
        </Show>
      </section>
    </Show>
  );
}
