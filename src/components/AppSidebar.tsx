import { Portal } from "@solidjs/web";
import { createEffect, createMemo, createSignal, flush, For, onCleanup, Show } from "solid-js";
import { desktopBridge, revealFileLabel } from "~/lib/desktop/bridge";
import { getFocusable } from "~/lib/focus-trap";
import { collapseElement } from "~/lib/motion";
import { groupByRecency, sameSections } from "~/lib/recency";
import { matchCountLabel, normalizeQuery, searchDocuments, type SearchExcerpt } from "~/lib/search";
import {
  ariaKeyShortcuts,
  isMacPlatform,
  isSplitClick,
  shortcutKeys,
  shortcutTitle,
} from "~/lib/shortcuts";
import {
  activeDocumentId,
  createDocument,
  currentDocumentId,
  documents,
  openDocument,
  openInSplit,
  sameListing,
  setDocumentIcon,
  toListing,
  type DocumentListing,
} from "~/state/document";
import { revealDocument } from "~/state/desktop";
import { editorApi } from "~/state/editor-api";
import { cancelReveal, requestReveal } from "~/state/jump";
import { libraryFolderName, libraryStatus } from "~/state/library";
import { closeSettings, openSettings, view } from "~/state/navigation";
import { isOpenedFile, openedFileIds } from "~/state/opened-files";
import { showsInOtherPane } from "~/state/split";
import { clearTagFilter, tagFilter, tagFilterLabel, taggedDocumentIds } from "~/state/tags";
import { moveToTrash } from "~/state/trash";
import {
  isPinned,
  otherFoldersCollapsed,
  pinDocument,
  pinnedDocumentIds,
  setOtherFoldersCollapsed,
  unpinDocument,
} from "~/state/workspace";
import {
  requestEditorFocus,
  requestPaneFocus,
  searchRequested,
  takeSearchRequest,
  toggleShortcuts,
} from "~/state/ui";
import { cn } from "~/lib/utils";
import DocumentIcon from "./DocumentIcon";
import DocumentIconPicker from "./DocumentIconPicker";
import Logo from "./Logo";
import ReplacePanel from "./ReplacePanel";
import SidebarTags, { TagFilterChip } from "./SidebarTags";
import { Icon } from "./icons";
import ThemeToggle from "./ThemeToggle";
import {
  ContextMenu,
  isContextMenuKey,
  menuPoint,
  type ContextMenuItem,
  type ContextMenuState,
} from "./ui/context-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "./ui/sidebar";

interface DocumentItemProps {
  doc: DocumentListing;
  excerpt?: SearchExcerpt;
  matchCount?: number;
  confirming: boolean;
  pinned: boolean;
  /** Opened from another folder: closing it leaves the file where it is. */
  opened: boolean;
  /** Deletion is confirmed and the row is collapsing out of the list. */
  removing: boolean;
  onOpen(id: string, split: boolean): void;
  onRequestDelete(id: string): void;
  onTogglePin(id: string, pin: boolean): void;
  onConfirmDelete(id: string, row: HTMLElement | undefined): void;
  onCancelDelete(): void;
  onContextMenu(event: MouseEvent | KeyboardEvent, doc: DocumentListing): void;
}

function DocumentItem(props: DocumentItemProps) {
  const mac = isMacPlatform();
  let confirmButton: HTMLButtonElement | undefined;
  let row: HTMLLIElement | undefined;
  const active = () => view() === "document" && activeDocumentId() === props.doc.id;

  createEffect(
    () => props.confirming,
    (confirming) => {
      if (confirming) queueMicrotask(() => confirmButton?.focus());
    },
  );

  return (
    <SidebarMenuItem
      ref={(el) => (row = el)}
      data-document-row=""
      data-document-id={props.doc.id}
      data-removing={props.removing ? "" : undefined}
      inert={props.removing}
    >
      <Show
        when={props.confirming || props.removing}
        fallback={
          <>
            <SidebarMenuButton
              isActive={active()}
              aria-current={active() ? "page" : undefined}
              aria-label={props.doc.title}
              class={cn(
                "h-9 rounded-[10px] px-3 data-[active=true]:shadow-none group-has-data-[sidebar=menu-action]/menu-item:pr-14",
                props.excerpt && "h-auto min-h-9 py-1.5",
              )}
              onClick={(event) => props.onOpen(props.doc.id, isSplitClick(event, mac))}
              onContextMenu={(event) => props.onContextMenu(event, props.doc)}
              onKeyDown={(event) => {
                if (isContextMenuKey(event)) props.onContextMenu(event, props.doc);
              }}
            >
              <DocumentIcon icon={props.doc.icon} title={props.doc.title} />
              <Show
                when={props.excerpt}
                fallback={<span class="min-w-0 flex-1">{props.doc.title}</span>}
              >
                {(excerpt) => (
                  <span class="flex min-w-0 flex-1 flex-col">
                    <span class="flex min-w-0 items-baseline gap-2">
                      <span class="min-w-0 flex-1 truncate">{props.doc.title}</span>
                      <Show when={(props.matchCount ?? 0) > 1}>
                        <span
                          data-match-count=""
                          class="shrink-0 text-[11px] text-text-muted tabular-nums"
                          title={`${matchCountLabel(props.matchCount ?? 0)} matches`}
                        >
                          {matchCountLabel(props.matchCount ?? 0)}
                        </span>
                      </Show>
                    </span>
                    <span data-excerpt class="truncate text-[11.5px] text-text-muted">
                      {excerpt().before}
                      <mark class="rounded-[3px] bg-selection text-text">{excerpt().match}</mark>
                      {excerpt().after}
                    </span>
                  </span>
                )}
              </Show>
            </SidebarMenuButton>
            <SidebarMenuAction
              data-pin-action=""
              aria-label={`${props.pinned ? "Unpin" : "Pin"} ${props.doc.title}`}
              title={props.pinned ? "Unpin" : "Pin"}
              class="right-7.5"
              onClick={() => props.onTogglePin(props.doc.id, !props.pinned)}
            >
              <Icon name={props.pinned ? "pin-off" : "pin"} />
            </SidebarMenuAction>
            <Show
              when={props.opened}
              fallback={
                <SidebarMenuAction
                  aria-label={`Delete ${props.doc.title}`}
                  title="Delete"
                  onClick={() => props.onRequestDelete(props.doc.id)}
                >
                  <Icon name="trash" />
                </SidebarMenuAction>
              }
            >
              <SidebarMenuAction
                aria-label={`Close ${props.doc.title}`}
                title="Close"
                onClick={() => props.onConfirmDelete(props.doc.id, row)}
              >
                <Icon name="close" />
              </SidebarMenuAction>
            </Show>
          </>
        }
      >
        <div
          role="group"
          aria-label={`Delete ${props.doc.title}?`}
          class="flex min-h-9 items-center gap-1 rounded-[10px] bg-danger-soft py-1 pr-1 pl-3 text-[12px] text-text"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              props.onCancelDelete();
            }
          }}
        >
          <span class="min-w-0 flex-1 truncate">Delete “{props.doc.title}”?</span>
          <button
            ref={(el) => (confirmButton = el)}
            type="button"
            class="shrink-0 rounded-md px-1.5 py-0.5 font-bold text-danger hover:bg-surface"
            onClick={() => props.onConfirmDelete(props.doc.id, row)}
          >
            Delete
          </button>
          <button
            type="button"
            class="flex size-6 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-surface hover:text-text"
            aria-label="Cancel"
            onClick={() => props.onCancelDelete()}
          >
            <Icon name="close" size={13} />
          </button>
        </div>
      </Show>
    </SidebarMenuItem>
  );
}

export default function AppSidebar() {
  const sidebar = useSidebar();
  const mac = isMacPlatform();
  const bridge = desktopBridge();
  const [pendingDelete, setPendingDelete] = createSignal<string | null>(null);
  const [query, setQuery] = createSignal("");
  const [menu, setMenu] = createSignal<ContextMenuState | null>(null);
  const [replacing, setReplacing] = createSignal(false);
  const [iconTarget, setIconTarget] = createSignal<{
    id: string;
    anchor: HTMLElement | null;
  } | null>(null);
  let newDocumentButton: HTMLButtonElement | undefined;
  let searchInput: HTMLInputElement | undefined;
  let replaceButton: HTMLButtonElement | undefined;
  let nav: HTMLElement | undefined;
  const listed = createMemo(() => {
    const ids = taggedDocumentIds();
    return ids ? documents().filter((doc) => ids.has(doc.id)) : documents();
  });
  const pinned = createMemo(
    () => {
      const byId = new Map(listed().map((doc) => [doc.id, doc]));
      return pinnedDocumentIds().flatMap((id) => {
        const doc = byId.get(id);
        return doc ? [toListing(doc)] : [];
      });
    },
    {
      equals: (a, b) =>
        a.length === b.length && a.every((doc, index) => sameListing(doc, b[index])),
    },
  );
  const opened = createMemo(
    () => {
      const pins = new Set(pinnedDocumentIds());
      const ids = openedFileIds();
      return listed()
        .filter((doc) => ids.has(doc.id) && !pins.has(doc.id))
        .sort((a, b) => b.modified - a.modified)
        .map(toListing);
    },
    {
      equals: (a, b) =>
        a.length === b.length && a.every((doc, index) => sameListing(doc, b[index])),
    },
  );
  const shelfItems = createMemo(() => {
    const items = opened();
    if (!otherFoldersCollapsed()) return items;
    const id = activeDocumentId();
    return items.filter((doc) => doc.id === id);
  });
  const sections = createMemo(
    () => {
      const pins = new Set(pinnedDocumentIds());
      const ids = openedFileIds();
      const unpinned = listed().filter((doc) => !pins.has(doc.id) && !ids.has(doc.id));
      return groupByRecency(unpinned, (doc) => doc.modified, Date.now()).map((section) => ({
        ...section,
        items: section.items.map(toListing),
      }));
    },
    { equals: (a, b) => sameSections(a, b, sameListing) },
  );
  const searching = () => normalizeQuery(query()) !== "";
  const results = createMemo(() => searchDocuments(listed(), query()));
  const filteredEmpty = () => tagFilter() !== null && listed().length === 0;
  const hasResults = () => results().titles.length > 0 || results().contents.length > 0;

  createEffect(
    () => {
      pinned();
      sections();
      shelfItems();
      const control = document.activeElement;
      const row = control?.closest<HTMLElement>("[data-document-row]");
      return row ? { control: control as HTMLElement, id: row.dataset.documentId } : null;
    },
    (focused) => {
      if (!focused) return;
      if (document.activeElement && document.activeElement !== document.body) return;
      const control = focused.control.isConnected
        ? focused.control
        : Array.from(document.querySelectorAll<HTMLElement>("[data-document-row]"))
            .find((row) => row.dataset.documentId === focused.id)
            ?.querySelector<HTMLElement>("[data-sidebar=menu-button]");
      control?.focus();
    },
  );

  createEffect(
    () => searchRequested() && sidebar.expanded(),
    (ready) => {
      if (!ready || !takeSearchRequest()) return;
      setMenu(null);
      setIconTarget(null);
      queueMicrotask(() => {
        searchInput?.focus();
        searchInput?.select();
      });
    },
  );

  const closeOnMobile = () => {
    if (sidebar.isMobile()) sidebar.setOpen(false);
  };

  const open = (id: string, split = false): boolean => {
    setPendingDelete(null);
    closeSettings();
    let opened = false;
    if (split && !sidebar.isMobile() && openInSplit(id)) {
      requestPaneFocus();
      opened = true;
    } else {
      const otherPane = showsInOtherPane(id);
      if (openDocument(id)) {
        opened = true;
        if (otherPane) requestPaneFocus();
        else editorApi()?.focus();
      }
    }
    closeOnMobile();
    return opened;
  };

  const openMatch = (id: string, split = false) => {
    requestReveal({ documentId: id, query: query(), occurrence: 0 });
    if (!open(id, split)) cancelReveal(id);
  };

  const libraryReady = () => libraryStatus().kind === "ready";

  const create = () => {
    if (!libraryReady()) return;
    setPendingDelete(null);
    setQuery("");
    clearTagFilter();
    closeSettings();
    createDocument();
    requestEditorFocus();
    closeOnMobile();
  };

  // Confirmed deletions whose rows are still collapsing. The plain set guards
  // against a second confirmation synchronously; the signal drives the rows.
  const deleting = new Set<string>();
  const [removing, setRemoving] = createSignal<ReadonlySet<string>>(new Set());

  // Flushed so the row is gone from the DOM before the caller checks whether its
  // section survived.
  const commitDelete = (id: string) => {
    if (!deleting.delete(id)) return;
    flush(() => {
      setRemoving((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      moveToTrash(id);
    });
  };

  // A confirmed deletion is never dropped, even if the sidebar goes away
  // mid-collapse. Disposal can run inside a flush, so commit just after it.
  onCleanup(() => {
    const ids = [...deleting];
    deleting.clear();
    if (ids.length > 0)
      queueMicrotask(() => {
        for (const id of ids) flush(() => moveToTrash(id));
      });
  });

  /** Moves focus out of a row that is going away: to the next row, else the previous one. */
  const focusNeighbour = (row: HTMLElement) => {
    const rows = Array.from(
      row.closest("nav")?.querySelectorAll<HTMLElement>("[data-document-row]") ?? [],
    ).filter((candidate) => candidate === row || !candidate.hasAttribute("data-removing"));
    const index = rows.indexOf(row);
    const order = [...rows.slice(index + 1), ...rows.slice(0, Math.max(index, 0)).reverse()];
    const target = order.map((candidate) => getFocusable(candidate)[0]).find(Boolean);
    (target ?? newDocumentButton)?.focus();
  };

  /** A row that is the last one left in its section takes the section heading with it. */
  const collapseTarget = (row: HTMLElement): HTMLElement => {
    const list = row.parentElement;
    const section = list?.parentElement;
    const siblings = Array.from(list?.children ?? []).filter(
      (item) => item !== row && !item.hasAttribute("data-removing"),
    );
    const removable = section instanceof HTMLLIElement || section?.hasAttribute("data-shelf");
    return siblings.length === 0 && section && removable ? section : row;
  };

  const confirmDelete = (id: string, row: HTMLElement | undefined) => {
    if (deleting.has(id)) return;
    deleting.add(id);
    setPendingDelete(null);
    if (row?.contains(document.activeElement)) focusNeighbour(row);
    const target = row && collapseTarget(row);
    const collapse = target && collapseElement(target);
    if (!collapse) {
      commitDelete(id);
      return;
    }
    setRemoving((current) => new Set(current).add(id));
    void collapse.finished.then(() => {
      commitDelete(id);
      // A section that gained a document mid-collapse outlives the deletion.
      if (target.isConnected) collapse.revert();
    });
  };

  const setPinned = (id: string, pin: boolean, focus = "[data-sidebar=menu-button]") => {
    flush(() => (pin ? pinDocument(id) : unpinDocument(id)));
    Array.from(nav?.querySelectorAll<HTMLElement>("[data-document-row]") ?? [])
      .find((row) => row.dataset.documentId === id)
      ?.querySelector<HTMLElement>(focus)
      ?.focus();
  };

  const openFirstResult = () => {
    const title = results().titles[0];
    if (title) {
      open(title.id);
      return;
    }
    const content = results().contents[0];
    if (content) openMatch(content.item.id);
  };

  const onSearchKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      openFirstResult();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (query()) setQuery("");
      else if (tagFilter() !== null) clearTagFilter();
      else (event.currentTarget as HTMLInputElement).blur();
    }
  };

  const clearFilterOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || tagFilter() === null) return;
    event.preventDefault();
    event.stopPropagation();
    clearTagFilter();
  };

  const renderItem = (
    doc: () => DocumentListing,
    excerpt?: () => SearchExcerpt,
    matchCount?: () => number,
  ) => (
    <DocumentItem
      doc={doc()}
      excerpt={excerpt?.()}
      matchCount={matchCount?.()}
      confirming={pendingDelete() === doc().id}
      pinned={pinnedDocumentIds().includes(doc().id)}
      opened={isOpenedFile(doc().id)}
      removing={removing().has(doc().id)}
      onOpen={excerpt ? openMatch : open}
      onRequestDelete={setPendingDelete}
      onTogglePin={(id, pin) => setPinned(id, pin, "[data-pin-action]")}
      onConfirmDelete={confirmDelete}
      onCancelDelete={() => setPendingDelete(null)}
      onContextMenu={documentMenu}
    />
  );

  const settings = () => {
    setPendingDelete(null);
    openSettings();
    closeOnMobile();
  };

  const showMenu = (
    event: MouseEvent | KeyboardEvent,
    label: string,
    items: readonly ContextMenuItem[],
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const anchor = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    setMenu({ ...menuPoint(event, anchor), label, items, anchor });
  };

  const documentMenu = (event: MouseEvent | KeyboardEvent, doc: DocumentListing) => {
    const anchor = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    const items: ContextMenuItem[] = [];
    if (doc.id !== currentDocumentId() && !sidebar.isMobile())
      items.push({
        id: "split",
        label: "Open in split view",
        icon: "split",
        onSelect: () => open(doc.id, true),
      });
    items.push({
      id: "icon",
      label: "Change icon…",
      icon: "image",
      onSelect: () => {
        setPendingDelete(null);
        setIconTarget({ id: doc.id, anchor });
      },
    });
    if (doc.icon)
      items.push({
        id: "reset-icon",
        label: "Use automatic icon",
        icon: "type",
        onSelect: () => setDocumentIcon(doc.id, null),
      });
    const pinnedNow = isPinned(doc.id);
    items.push({
      id: pinnedNow ? "unpin" : "pin",
      label: pinnedNow ? "Unpin" : "Pin",
      icon: pinnedNow ? "pin-off" : "pin",
      onSelect: () => setPinned(doc.id, !pinnedNow),
    });
    if (bridge)
      items.push({
        id: "reveal",
        label: revealFileLabel(bridge.platform),
        icon: "folder",
        onSelect: () => void revealDocument(doc.id, bridge),
      });
    if (isOpenedFile(doc.id)) {
      const row = anchor?.closest<HTMLElement>("[data-document-row]") ?? undefined;
      items.push({
        id: "close",
        label: "Close",
        icon: "close",
        separated: true,
        onSelect: () => confirmDelete(doc.id, row),
      });
    } else
      items.push({
        id: "delete",
        label: "Delete…",
        icon: "trash",
        danger: true,
        separated: true,
        onSelect: () => setPendingDelete(doc.id),
      });
    showMenu(event, doc.title, items);
  };

  const libraryMenu = (event: MouseEvent) =>
    showMenu(event, "Library", [
      { id: "new", label: "New document", icon: "plus", onSelect: create },
    ]);

  return (
    <Sidebar aria-label="Sidebar">
      <SidebarHeader
        class="relative h-15 shrink-0 flex-row items-center gap-2 pr-3 pl-5 desktop-mac:pl-(--traffic-light-inset,6rem)"
        data-window-drag
      >
        <Logo class="size-6" />
        <span
          class="min-w-0 flex-1 truncate text-[13px] font-bold tracking-tight text-text"
          title={libraryFolderName() ?? undefined}
          data-testid="library-name"
        >
          {libraryFolderName() ?? "emdy"}
        </span>
        <button
          type="button"
          class="icon-button size-7 min-w-7 text-text-faint"
          aria-label="Settings"
          title={shortcutTitle("Settings", shortcutKeys("settings"), mac)}
          aria-keyshortcuts={ariaKeyShortcuts(shortcutKeys("settings"), mac)}
          aria-current={view() === "settings" ? "page" : undefined}
          data-active={view() === "settings" ? "true" : undefined}
          onClick={settings}
        >
          <Icon name="settings" size={15} />
        </button>
        <button
          ref={(el) => (newDocumentButton = el)}
          type="button"
          class="icon-button size-7 min-w-7 text-text-faint"
          aria-label="New document"
          title={shortcutTitle("New document", shortcutKeys("new-document"), mac)}
          aria-keyshortcuts={ariaKeyShortcuts(shortcutKeys("new-document"), mac)}
          disabled={!libraryReady()}
          onClick={create}
        >
          <Icon name="plus" size={15} />
        </button>
      </SidebarHeader>
      <div role="search" class="shrink-0 px-3 pb-2" onKeyDown={clearFilterOnEscape}>
        <div class="flex items-center gap-1">
          <div class="relative min-w-0 flex-1">
            <Icon
              name="search"
              size={14}
              class="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-text-faint"
            />
            <input
              ref={(el) => (searchInput = el)}
              type="search"
              aria-label="Search documents"
              aria-keyshortcuts={ariaKeyShortcuts(shortcutKeys("search"), mac)}
              title={shortcutTitle("Search documents", shortcutKeys("search"), mac)}
              placeholder="Search"
              autocomplete="off"
              spellcheck={false}
              class="h-8 w-full rounded-[10px] bg-surface-raised pr-8 pl-8 text-[12.5px] text-text outline-none placeholder:text-text-faint focus-visible:ring-2 focus-visible:ring-accent [&::-webkit-search-cancel-button]:appearance-none"
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={onSearchKeyDown}
            />
            <Show when={query()}>
              <button
                type="button"
                class="icon-button absolute top-1/2 right-1 size-6 min-w-6 -translate-y-1/2 text-text-faint"
                aria-label="Clear search"
                title="Clear search"
                onClick={() => setQuery("")}
              >
                <Icon name="close" size={13} />
              </button>
            </Show>
          </div>
          <button
            ref={(el) => (replaceButton = el)}
            type="button"
            class="icon-button size-8 min-w-8 text-text-faint"
            aria-label="Replace in library"
            title="Replace in library"
            aria-haspopup="dialog"
            aria-expanded={replacing() ? "true" : "false"}
            disabled={!libraryReady()}
            onClick={() => {
              setMenu(null);
              setReplacing((open) => !open);
            }}
          >
            <Icon name="replace" size={15} />
          </button>
        </div>
        <TagFilterChip onClear={() => searchInput?.focus()} />
      </div>
      <nav
        ref={(el) => (nav = el)}
        aria-label="Main"
        class="flex min-h-0 flex-1 flex-col"
        onKeyDown={clearFilterOnEscape}
      >
        <SidebarContent onContextMenu={libraryMenu}>
          <Show when={searching()}>
            <SidebarGroup class="px-2 py-0">
              <Show
                when={hasResults()}
                fallback={
                  <p role="status" class="px-3 py-2 text-[12px] text-text-muted">
                    <Show
                      when={tagFilterLabel()}
                      fallback={<>No documents match “{normalizeQuery(query())}”.</>}
                    >
                      {(label) => (
                        <>
                          No documents tagged #{label()} match “{normalizeQuery(query())}”.
                        </>
                      )}
                    </Show>
                  </p>
                }
              >
                <SidebarMenu aria-label="Search results" class="gap-px">
                  <Show when={results().titles.length > 0}>
                    <li>
                      <SidebarGroupLabel id="search-titles">Titles</SidebarGroupLabel>
                      <SidebarMenu aria-labelledby="search-titles" class="gap-px">
                        <For each={results().titles} keyed={(doc) => doc.id}>
                          {(doc) => renderItem(doc)}
                        </For>
                      </SidebarMenu>
                    </li>
                  </Show>
                  <Show when={results().contents.length > 0}>
                    <li>
                      <SidebarGroupLabel id="search-contents">Contents</SidebarGroupLabel>
                      <SidebarMenu aria-labelledby="search-contents" class="gap-px">
                        <For each={results().contents} keyed={(match) => match.item.id}>
                          {(match) =>
                            renderItem(
                              () => match().item,
                              () => match().excerpt,
                              () => match().count,
                            )
                          }
                        </For>
                      </SidebarMenu>
                    </li>
                  </Show>
                </SidebarMenu>
              </Show>
            </SidebarGroup>
          </Show>
          <Show when={!searching()}>
            <Show when={filteredEmpty()}>
              <p role="status" class="px-5 py-2 text-[12px] text-text-muted">
                No documents tagged #{tagFilterLabel()}.
              </p>
            </Show>
            <SidebarGroup class="px-2 py-0">
              <SidebarMenu aria-label="Documents" class="gap-px">
                <Show when={pinned().length > 0}>
                  <li>
                    <SidebarGroupLabel id="documents-pinned">Pinned</SidebarGroupLabel>
                    <SidebarMenu aria-labelledby="documents-pinned" class="gap-px">
                      <For each={pinned()} keyed={(doc) => doc.id}>
                        {(doc) => renderItem(doc)}
                      </For>
                    </SidebarMenu>
                  </li>
                </Show>
                <For each={sections()} keyed={(section) => section.group}>
                  {(section) => (
                    <li>
                      <SidebarGroupLabel id={`documents-${section().group}`}>
                        {section().label}
                      </SidebarGroupLabel>
                      <SidebarMenu aria-labelledby={`documents-${section().group}`} class="gap-px">
                        <For each={section().items} keyed={(doc) => doc.id}>
                          {(doc) => renderItem(doc)}
                        </For>
                      </SidebarMenu>
                    </li>
                  )}
                </For>
              </SidebarMenu>
            </SidebarGroup>
          </Show>
        </SidebarContent>
        <Show when={!searching() && opened().length > 0}>
          <section
            data-shelf=""
            aria-labelledby="documents-opened"
            class="flex max-h-[40%] min-h-0 shrink-0 flex-col px-2 pt-1"
          >
            <SidebarGroupLabel>
              <button
                id="documents-opened"
                type="button"
                class="-mx-1 flex h-6 items-center gap-1 rounded-md px-1 outline-none hover:bg-hover hover:text-text-muted focus-visible:ring-2 focus-visible:ring-accent"
                aria-expanded={otherFoldersCollapsed() ? "false" : "true"}
                aria-controls="documents-opened-list"
                onClick={() => setOtherFoldersCollapsed(!otherFoldersCollapsed())}
              >
                Other folders
                <Show when={otherFoldersCollapsed()}>
                  <span aria-hidden="true" class="tabular-nums">
                    ({opened().length})
                  </span>
                </Show>
                <Icon
                  name="chevron-down"
                  size={11}
                  class={cn(
                    "transition-transform duration-150 motion-reduce:transition-none",
                    otherFoldersCollapsed() && "-rotate-90",
                  )}
                />
              </button>
            </SidebarGroupLabel>
            <Show when={shelfItems().length > 0}>
              <SidebarMenu
                id="documents-opened-list"
                aria-labelledby="documents-opened"
                class="scrollbar-quiet min-h-0 gap-px overflow-y-auto overflow-x-hidden"
              >
                <For each={shelfItems()} keyed={(doc) => doc.id}>
                  {(doc) => renderItem(doc)}
                </For>
              </SidebarMenu>
            </Show>
          </section>
        </Show>
        <SidebarTags />
      </nav>
      <SidebarFooter class="px-3 py-2">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-0.5">
            <button
              type="button"
              class="icon-button gap-2 px-2 text-[12px]"
              aria-label="Keyboard shortcuts"
              title={shortcutTitle("Keyboard shortcuts", shortcutKeys("shortcuts"), mac)}
              aria-keyshortcuts={ariaKeyShortcuts(shortcutKeys("shortcuts"), mac)}
              onClick={toggleShortcuts}
            >
              <Icon name="keyboard" size={15} />
              <span>Shortcuts</span>
            </button>
          </div>
          <ThemeToggle />
        </div>
      </SidebarFooter>
      <ContextMenu state={menu()} onClose={() => setMenu(null)} />
      <Show when={replacing()}>
        <Portal>
          <ReplacePanel
            initialFind={normalizeQuery(query())}
            returnFocus={replaceButton}
            onClose={() => setReplacing(false)}
          />
        </Portal>
      </Show>
      <Show when={iconTarget()} keyed>
        {(target) => (
          <Show when={documents().find((doc) => doc.id === target.id)}>
            {(doc) => (
              <Portal>
                <DocumentIconPicker
                  title={doc().title}
                  icon={doc().icon}
                  returnFocus={target.anchor}
                  onSave={(icon) => setDocumentIcon(target.id, icon)}
                  onClose={() => setIconTarget(null)}
                />
              </Portal>
            )}
          </Show>
        )}
      </Show>
    </Sidebar>
  );
}
