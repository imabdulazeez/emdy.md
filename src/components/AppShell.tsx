import { createEffect, Match, onSettled, Show, Switch } from "solid-js";
import { runWhenIdle } from "~/lib/debounce";
import { desktopBridge } from "~/lib/desktop/bridge";
import { hasOpenComposerMenu } from "~/lib/editor/composer";
import { matchesMediaQuery, MOBILE_MEDIA_QUERY } from "~/lib/media";
import { startPersistenceSync } from "~/lib/storage/persisted";
import {
  handleGlobalShortcut,
  isGlobalShortcutId,
  isMacPlatform,
  runGlobalShortcut,
  type GlobalShortcutHandlers,
} from "~/lib/shortcuts";
import { pageTitle } from "~/lib/title";
import { holdTransitions } from "~/lib/transitions";
import { globalCommands, registerCommands } from "~/state/commands";
import { startDesktopSync } from "~/state/desktop";
import { createDocument, docText, documents, hasDocuments, title } from "~/state/document";
import { layoutMode, setLayoutMode } from "~/state/layout";
import {
  currentLibrary,
  libraryStatus,
  retryLibrarySave,
  startLibrary,
  trackLibrary,
} from "~/state/library";
import { closeSettings, startHistorySync, toggleSettings, view } from "~/state/navigation";
import { paletteOpen, togglePalette } from "~/state/palette";
import { updateStatsFromText } from "~/state/stats";
import { clearTagFilter, indexTags } from "~/state/tags";
import { cn } from "~/lib/utils";
import { closeSplit, isSplit, switchPane } from "~/state/split";
import { peekSidebarCollapsed, setSidebarCollapsed, sidebarCollapsed } from "~/state/workspace";
import { applyTheme, watchSystemTheme } from "~/state/theme";
import { displayedAppearance, displayedColors } from "~/state/theme-draft";
import {
  applyFontAttribute,
  applyReadingAttributes,
  documentFont,
  readingWidth,
  textSize,
} from "~/state/typography";
import {
  focusMode,
  requestEditorFocus,
  requestPaneFocus,
  requestSearch,
  setFocusMode,
  setShortcutsOpen,
  setSidebarOpen,
  shortcutsOpen,
  sidebarOpen,
  toggleFocusMode,
  toggleShortcuts,
  toggleSidebar,
} from "~/state/ui";
import AppSidebar from "./AppSidebar";
import CommandPalette from "./CommandPalette";
import DocumentStatus from "./DocumentStatus";
import EditorPanes from "./EditorPanes";
import EmptyLibrary from "./EmptyLibrary";
import ExitFocusButton from "./ExitFocusButton";
import FileDrop from "./FileDrop";
import ImportStatus from "./ImportStatus";
import LibraryGate from "./LibraryGate";
import Outline from "./Outline";
import SettingsPage from "./SettingsPage";
import ShortcutsPanel from "./ShortcutsPanel";
import TitleBar from "./TitleBar";
import UndoNoticeToast from "./UndoNoticeToast";
import StorageError from "./StorageError";
import UndoDeleteToast from "./UndoDeleteToast";
import { SIDEBAR_ID, SidebarInset, SidebarProvider } from "./ui/sidebar";

function Workspace() {
  return (
    <>
      <Show when={!focusMode()}>
        <TitleBar />
      </Show>
      <main
        class="@container relative flex min-h-0 min-w-0 flex-1"
        aria-label="Document"
        data-layout={layoutMode()}
        data-split={isSplit() ? "true" : undefined}
      >
        <Show when={!focusMode()}>
          <Outline />
        </Show>
        <div class="min-h-0 min-w-0 flex-1" data-testid="editor-pane">
          <EditorPanes mode={layoutMode()} />
        </div>
        <Show when={!focusMode()}>
          <DocumentStatus />
        </Show>
        <Show when={focusMode()}>
          <ExitFocusButton class={cn("absolute top-3 right-3 size-8", isSplit() && "md:hidden")} />
        </Show>
        <ImportStatus class="absolute bottom-12 left-1/2 z-20 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 shadow-pop" />
      </main>
    </>
  );
}

function collapseSidebar(collapsed: boolean): void {
  const panel = document.getElementById(SIDEBAR_ID);
  const focusInside = collapsed && panel !== null && panel.contains(document.activeElement);
  setSidebarCollapsed(collapsed);
  if (!focusInside) return;
  if (view() === "document" && hasDocuments()) {
    requestPaneFocus();
    return;
  }
  document.querySelector<HTMLElement>('[data-sidebar="trigger"]')?.focus();
}

function Session() {
  startHistorySync(window);
  return (
    <Show
      when={view() === "settings"}
      fallback={
        <Show when={hasDocuments()} fallback={<EmptyLibrary />}>
          <Workspace />
        </Show>
      }
    >
      <SettingsPage />
    </Show>
  );
}

export default function AppShell() {
  trackLibrary(window);
  const releaseStartupTransitions = holdTransitions();

  onSettled(() => {
    if (!currentLibrary()) void startLibrary();
    const stopPersistence = startPersistenceSync(window);
    const stopDesktopSync = startDesktopSync();
    const stopThemeWatch = watchSystemTheme(window);
    const mac = isMacPlatform();

    const handlers: GlobalShortcutHandlers = {
      setLayout: setLayoutMode,
      toggleSidebar: () => {
        if (matchesMediaQuery(MOBILE_MEDIA_QUERY)) toggleSidebar();
        else collapseSidebar(!peekSidebarCollapsed());
      },
      toggleFocusMode,
      toggleShortcuts,
      toggleSettings: () => toggleSettings(),
      focusSearch: () => {
        setShortcutsOpen(false);
        setFocusMode(false);
        if (matchesMediaQuery(MOBILE_MEDIA_QUERY)) setSidebarOpen(true);
        else setSidebarCollapsed(false);
        requestSearch();
      },
      openCommandPalette: () => {
        if (libraryStatus().kind === "ready") togglePalette();
      },
      createDocument: () => {
        if (libraryStatus().kind !== "ready") return;
        setShortcutsOpen(false);
        closeSettings();
        clearTagFilter();
        createDocument();
        requestEditorFocus();
      },
      save: () => void retryLibrarySave(),
      switchPane: () => {
        if (view() !== "document" || !hasDocuments()) return;
        if (switchPane()) requestPaneFocus();
      },
      closeSplit: () => {
        if (view() !== "document") return;
        if (closeSplit()) requestPaneFocus();
      },
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (paletteOpen()) return;
        if (shortcutsOpen()) {
          event.preventDefault();
          setShortcutsOpen(false);
          return;
        }
        if (event.target instanceof Element && event.target.closest("[data-owns-escape]")) return;
        if (view() === "settings") {
          event.preventDefault();
          closeSettings();
          return;
        }
        if (hasOpenComposerMenu(event.target)) return;
        if (focusMode()) setFocusMode(false);
        return;
      }
      const handled = handleGlobalShortcut(event, handlers, mac);
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    const stopPaletteCommands = registerCommands(() => globalCommands(handlers));
    const stopCommands = desktopBridge()?.window.onCommand((command) => {
      if (isGlobalShortcutId(command)) runGlobalShortcut(command, handlers);
    });

    return () => {
      stopPersistence();
      stopDesktopSync();
      stopThemeWatch();
      window.removeEventListener("keydown", onKeyDown, true);
      stopCommands?.();
      stopPaletteCommands();
    };
  });

  createEffect(
    () => ({ appearance: displayedAppearance(), colors: displayedColors() }),
    ({ appearance, colors }) => applyTheme(appearance, colors),
  );

  createEffect(
    () => libraryStatus().kind,
    (kind) => {
      if (kind !== "loading") releaseStartupTransitions();
    },
  );

  createEffect(documentFont, (font) => applyFontAttribute(font));

  createEffect(
    () => ({ width: readingWidth(), size: textSize() }),
    ({ width, size }) => applyReadingAttributes(width, size),
  );

  createEffect(
    () => {
      if (libraryStatus().kind !== "ready") return pageTitle(null);
      if (view() === "settings") return pageTitle("Settings");
      return pageTitle(hasDocuments() ? title() : null);
    },
    (value) => {
      document.title = value;
    },
  );

  createEffect(docText, (text) => {
    const cancel = runWhenIdle(() => updateStatsFromText(text));
    return cancel;
  });

  createEffect(documents, (list) => runWhenIdle(() => indexTags(list)));

  return (
    <SidebarProvider
      open={sidebarOpen()}
      onOpenChange={setSidebarOpen}
      collapsed={sidebarCollapsed()}
      onCollapsedChange={collapseSidebar}
      class="bg-canvas text-text"
      data-focus-mode={focusMode() ? "true" : undefined}
    >
      <Show when={!focusMode()}>
        <AppSidebar />
      </Show>
      <SidebarInset
        class={cn(
          "p-2 transition-[padding-left] duration-180 ease-out-quick max-md:p-0 in-data-focus-mode:p-0 in-data-focus-mode:transition-none",
          !sidebarCollapsed() && "pl-0",
        )}
        data-testid="document-inset"
      >
        <div
          class="sheet flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden max-md:rounded-none max-md:border-0 max-md:shadow-none in-data-focus-mode:rounded-none in-data-focus-mode:border-0 in-data-focus-mode:shadow-none"
          data-testid="document-sheet"
        >
          <StorageError />
          <Switch fallback={<LibraryGate />}>
            <Match when={libraryStatus().kind === "ready"}>
              <Session />
            </Match>
          </Switch>
        </div>
      </SidebarInset>
      <ShortcutsPanel />
      <CommandPalette />
      <FileDrop />
      <div class="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col">
        <UndoNoticeToast />
        <UndoDeleteToast />
      </div>
    </SidebarProvider>
  );
}
