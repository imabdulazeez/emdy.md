import { createEffect, Match, onSettled, Show, Switch } from "solid-js";
import { runWhenIdle } from "~/lib/debounce";
import { desktopBridge } from "~/lib/desktop/bridge";
import { hasOpenComposerMenu } from "~/lib/editor/composer";
import { matchesMediaQuery, MOBILE_MEDIA_QUERY } from "~/lib/media";
import { getRenderClient } from "~/lib/preview/render-client";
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
import { startDesktopSync } from "~/state/desktop";
import { createDocument, docText, hasDocuments, title } from "~/state/document";
import { layoutMode, setLayoutMode } from "~/state/layout";
import {
  currentLibrary,
  libraryStatus,
  retryLibrarySave,
  startLibrary,
  trackLibrary,
} from "~/state/library";
import { closeSettings, startHistorySync, toggleSettings, view } from "~/state/navigation";
import { updateStatsFromText } from "~/state/stats";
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
import DocumentStatus from "./DocumentStatus";
import EditorPanes from "./EditorPanes";
import EmptyLibrary from "./EmptyLibrary";
import ExitFocusButton from "./ExitFocusButton";
import LibraryGate from "./LibraryGate";
import Outline from "./Outline";
import SettingsPage from "./SettingsPage";
import ShortcutsPanel from "./ShortcutsPanel";
import TitleBar from "./TitleBar";
import StorageError from "./StorageError";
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
    const cancelRenderWarmup = runWhenIdle(() => void getRenderClient());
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
      createDocument: () => {
        if (libraryStatus().kind !== "ready") return;
        setShortcutsOpen(false);
        closeSettings();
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
        if (shortcutsOpen()) {
          event.preventDefault();
          setShortcutsOpen(false);
          return;
        }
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
    const stopCommands = desktopBridge()?.window.onCommand((command) => {
      if (isGlobalShortcutId(command)) runGlobalShortcut(command, handlers);
    });

    return () => {
      cancelRenderWarmup();
      stopPersistence();
      stopDesktopSync();
      stopThemeWatch();
      window.removeEventListener("keydown", onKeyDown, true);
      stopCommands?.();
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
          class="sheet flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden max-md:rounded-none max-md:border-0 max-md:shadow-none [[data-focus-mode]_&]:rounded-none [[data-focus-mode]_&]:border-0 [[data-focus-mode]_&]:shadow-none"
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
    </SidebarProvider>
  );
}
