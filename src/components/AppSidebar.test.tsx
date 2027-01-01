import { fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { TEST_DOCUMENTS } from "~/test-documents";
import { COLLAPSE_FALLBACK_MS, COLLAPSE_MS, REDUCED_MOTION_QUERY } from "~/lib/motion";
import {
  activeDocumentId,
  addDocuments,
  docText,
  documents,
  loadDocuments,
  openDocument,
  openInSplit,
  replaceDocument,
  resetDocumentState,
  saveDocumentText,
  setDocumentIcon,
  title,
} from "~/state/document";
import { registerEditorApi, resetEditorApiState } from "~/state/editor-api";
import { layoutMode, resetLayoutState, setLayoutMode } from "~/state/layout";
import { createMemoryDirectory } from "~/lib/storage/directory";
import { createMemoryHandleStore } from "~/lib/storage/handle-store";
import {
  defaultDirectorySource,
  resetLibraryState,
  startLibrary,
  useLibraryDirectory,
} from "~/state/library";
import { applyOpenedFiles, isOpenedFile } from "~/state/opened-files";
import { DESKTOP_BRIDGE_KEY, type DesktopPlatform } from "~/lib/desktop/bridge";
import { createMemoryBridge, type MemoryBridge } from "~/lib/desktop/memory-bridge";
import { resetThemeState } from "~/state/theme";
import { indexTags, resetTagState, setTagFilter, tagFilter } from "~/state/tags";
import { resetNavigationState, view } from "~/state/navigation";
import { pendingReveal, resetJumpState } from "~/state/jump";
import { deletedNotice, moveToTrash, resetTrashState } from "~/state/trash";
import {
  requestSearch,
  resetUiState,
  searchRequested,
  setSidebarOpen,
  shortcutsOpen,
  sidebarOpen,
  editorFocusRequested,
} from "~/state/ui";
import {
  otherFoldersCollapsed,
  pinDocument,
  pinnedDocumentIds,
  resetWorkspaceState,
  setOtherFoldersCollapsed,
  setSidebarCollapsed,
  sidebarCollapsed,
  splitLayout,
} from "~/state/workspace";
import { automaticDocumentIcon } from "~/lib/document-icon";
import { ariaKeyShortcuts, isMacPlatform, shortcutTitle } from "~/lib/shortcuts";
import AppSidebar from "./AppSidebar";
import { SidebarProvider, SidebarTrigger } from "./ui/sidebar";

vi.mock("~/state/trash", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/state/trash")>();
  return { ...actual, moveToTrash: vi.fn(actual.moveToTrash) };
});

vi.mock("~/lib/document-icon", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/lib/document-icon")>();
  return { ...actual, automaticDocumentIcon: vi.fn(actual.automaticDocumentIcon) };
});

const originalMatchMedia = window.matchMedia;

let restoreDirectory: () => void;

beforeEach(async () => {
  const directory = createMemoryDirectory();
  restoreDirectory = useLibraryDirectory(async () => directory);
  await startLibrary();
  resetDocumentState(TEST_DOCUMENTS);
});

afterEach(() => {
  restoreDirectory();
  window.matchMedia = originalMatchMedia;
  resetNavigationState();
  window.history.replaceState(null, "", "/");
  resetLibraryState();
  resetLayoutState();
  resetThemeState();
  resetUiState();
  resetWorkspaceState();
  resetTagState();
  resetDocumentState(TEST_DOCUMENTS);
  resetEditorApiState();
  resetJumpState();
  resetTrashState();
});

function mount() {
  return render(() => (
    <SidebarProvider open={sidebarOpen()} onOpenChange={setSidebarOpen}>
      <AppSidebar />
    </SidebarProvider>
  ));
}

const documentList = () => screen.getByRole("list", { name: "Documents" });
const groupNames = () =>
  Array.from(documentList().querySelectorAll("[data-sidebar=group-label]"), (label) =>
    label.textContent?.trim(),
  );

const namesInGroup = (group: string) =>
  within(screen.getByRole("list", { name: group }))
    .getAllByRole("button")
    .filter((button) => button.dataset.sidebar === "menu-button")
    .map((button) => button.getAttribute("aria-label"));

const daysAgo = (days: number) => {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() - days);
  return date.getTime();
};

const documentNames = () =>
  within(documentList())
    .getAllByRole("button")
    .filter((button) => button.dataset.sidebar === "menu-button")
    .map((button) => button.getAttribute("aria-label") ?? button.textContent);

describe("AppSidebar", () => {
  it("renders brand, the document list, and footer controls", () => {
    mount();
    expect(screen.getByRole("complementary", { name: "Sidebar" })).toBeInTheDocument();
    expect(screen.getByText("emdy")).toBeInTheDocument();
    expect(screen.getByText("emdy").parentElement?.querySelector("svg[data-logo]")).toHaveClass(
      "size-6",
    );
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.queryByText("Documents")).toBeNull();
    expect(screen.getByText("emdy").parentElement).toContainElement(
      screen.getByRole("button", { name: "New document" }),
    );
    expect(screen.getByRole("group", { name: "Theme" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keyboard shortcuts" })).toBeInTheDocument();
    expect(screen.getByText("emdy").parentElement).toContainElement(
      screen.getByRole("button", { name: "Settings" }),
    );
    expect(screen.queryByRole("button", { name: "Import documents" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Export as/ })).toBeNull();
    expect(screen.queryByText("Mode")).toBeNull();
    expect(screen.queryByRole("button", { name: /Raw Markdown/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Focus mode/ })).toBeNull();
  });

  it("names the folder a folder library lives in instead of the brand", async () => {
    restoreDirectory();
    const handle = {
      kind: "directory",
      name: "Notes",
      queryPermission: async () => "granted",
    } as unknown as FileSystemDirectoryHandle;
    restoreDirectory = useLibraryDirectory(() =>
      defaultDirectorySource(
        { showDirectoryPicker: async () => handle },
        {
          store: createMemoryHandleStore({ handle, active: true }),
          open: async () => createMemoryDirectory(),
        },
      ),
    );
    await startLibrary();
    mount();
    const name = screen.getByTestId("library-name");
    expect(name).toHaveTextContent("Notes");
    expect(name).toHaveAttribute("title", "Notes");
    expect(screen.queryByText("emdy")).toBeNull();
  });

  it("lets the desktop window be dragged by the sidebar header", () => {
    mount();
    expect(screen.getByText("emdy").parentElement).toHaveAttribute("data-window-drag");
  });

  it("shows the title beside a generated icon for each document", () => {
    mount();
    for (const doc of TEST_DOCUMENTS) {
      const button = screen.getByRole("button", { name: doc.title });
      const label = button.querySelector(":scope > span:not([data-document-icon])");
      expect(label?.textContent).toMatch(
        new RegExp(`^${doc.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`),
      );
      const icon = button.querySelector("[data-document-icon]");
      expect(icon).toHaveAttribute("data-document-icon", "automatic");
      expect(icon).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("lists every document with the active one marked", () => {
    mount();
    expect(documentNames()).toEqual(TEST_DOCUMENTS.map((doc) => doc.title));
    const active = screen.getByRole("button", { name: TEST_DOCUMENTS[0].title });
    expect(active).toHaveAttribute("aria-current", "page");
    expect(active).toHaveAttribute("data-active", "true");
    expect(screen.getByRole("button", { name: TEST_DOCUMENTS[1].title })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("keeps every document under one Today heading while they are all fresh", () => {
    mount();
    expect(groupNames()).toEqual(["Today"]);
    expect(namesInGroup("Today")).toEqual(TEST_DOCUMENTS.map((doc) => doc.title));
  });

  it("separates documents by when they were last written", () => {
    flush(() =>
      loadDocuments([
        { id: "aaa111", title: "Fresh", text: "", modified: daysAgo(0) },
        { id: "bbb222", title: "Sleep on it", text: "", modified: daysAgo(1) },
        { id: "ccc333", title: "Midweek", text: "", modified: daysAgo(3) },
        { id: "ddd444", title: "Last edge", text: "", modified: daysAgo(7) },
        { id: "eee555", title: "Ancient", text: "", modified: daysAgo(20) },
        { id: "fff666", title: "Forgotten", text: "", modified: daysAgo(400) },
      ]),
    );
    mount();
    expect(groupNames()).toEqual(["Today", "Yesterday", "Last 7 days", "Last 30 days", "Older"]);
    expect(namesInGroup("Today")).toEqual(["Fresh"]);
    expect(namesInGroup("Yesterday")).toEqual(["Sleep on it"]);
    expect(namesInGroup("Last 7 days")).toEqual(["Midweek", "Last edge"]);
    expect(namesInGroup("Last 30 days")).toEqual(["Ancient"]);
    expect(namesInGroup("Older")).toEqual(["Forgotten"]);
    expect(documentNames()).toEqual([
      "Fresh",
      "Sleep on it",
      "Midweek",
      "Last edge",
      "Ancient",
      "Forgotten",
    ]);
  });

  it("moves a document to Today when it is edited and drops empty groups", () => {
    flush(() =>
      loadDocuments([
        { id: "aaa111", title: "Fresh", text: "", modified: daysAgo(0) },
        { id: "fff666", title: "Forgotten", text: "", modified: daysAgo(400) },
      ]),
    );
    mount();
    expect(namesInGroup("Older")).toEqual(["Forgotten"]);
    vi.useFakeTimers({ toFake: ["Date"], now: daysAgo(0) + 1000 });
    flush(() => saveDocumentText("fff666", "written again"));
    vi.useRealTimers();
    expect(groupNames()).toEqual(["Today"]);
    expect(namesInGroup("Today")).toEqual(["Forgotten", "Fresh"]);
  });

  describe("focus when rows move", () => {
    const load = () =>
      flush(() =>
        loadDocuments([
          { id: "aaa111", title: "Fresh", text: "", modified: daysAgo(0) },
          { id: "ccc333", title: "Second", text: "", modified: daysAgo(0) - 1000 },
          { id: "fff666", title: "Forgotten", text: "", modified: daysAgo(400) },
        ]),
      );
    const edit = (id: string) => {
      vi.useFakeTimers({ toFake: ["Date"], now: daysAgo(0) + 1000 });
      flush(() => saveDocumentText(id, "written again"));
      vi.useRealTimers();
    };

    it("keeps focus on a row that moves within its group", () => {
      load();
      mount();
      const row = screen.getByRole("button", { name: "Second" });
      row.focus();
      edit("ccc333");
      expect(namesInGroup("Today")).toEqual(["Second", "Fresh"]);
      expect(screen.getByRole("button", { name: "Second" })).toBe(row);
      expect(row).toHaveFocus();
    });

    it("follows a row that moves to another group", () => {
      load();
      mount();
      screen.getByRole("button", { name: "Forgotten" }).focus();
      edit("fff666");
      expect(namesInGroup("Today")).toEqual(["Forgotten", "Fresh", "Second"]);
      expect(screen.getByRole("button", { name: "Forgotten" })).toHaveFocus();
    });

    it("leaves focus alone when it is outside the list", () => {
      load();
      mount();
      const search = screen.getByRole("searchbox", { name: "Search documents" });
      search.focus();
      edit("fff666");
      expect(search).toHaveFocus();
    });
  });

  it("neither re-renders nor recomputes rows when an edit changes only the text", async () => {
    flush(() =>
      loadDocuments([
        { id: "aaa111", title: "Fresh", text: "first", modified: daysAgo(0) },
        { id: "bbb222", title: "Second", text: "second", modified: daysAgo(0) - 1000 },
      ]),
    );
    mount();
    const row = screen.getByRole("button", { name: "Fresh" });
    const mutations: MutationRecord[] = [];
    const observer = new MutationObserver((records) => mutations.push(...records));
    observer.observe(documentList(), {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    vi.mocked(automaticDocumentIcon).mockClear();
    vi.useFakeTimers({ toFake: ["Date"], now: daysAgo(0) + 1000 });
    flush(() => saveDocumentText("aaa111", "first, then more"));
    flush(() => saveDocumentText("aaa111", "first, then more still"));
    vi.useRealTimers();
    await Promise.resolve();
    observer.disconnect();
    expect(mutations).toEqual([]);
    expect(automaticDocumentIcon).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Fresh" })).toBe(row);
  });

  it("updates a row when its title or icon changes", () => {
    flush(() =>
      loadDocuments([{ id: "aaa111", title: "Fresh", text: "first", modified: daysAgo(0) }]),
    );
    mount();
    flush(() => replaceDocument("aaa111", "Renamed", "first"));
    expect(screen.getByRole("button", { name: "Renamed" })).toBeInTheDocument();
    flush(() => setDocumentIcon("aaa111", { kind: "emoji", emoji: "🌱" }));
    expect(screen.getByRole("button", { name: "Renamed" })).toHaveTextContent("🌱");
  });

  describe("search", () => {
    const searchBox = () => screen.getByRole("searchbox", { name: "Search documents" });

    beforeEach(() => {
      flush(() =>
        loadDocuments([
          { id: "aaa111", title: "Weekly sync", text: "Agenda for the week", modified: daysAgo(0) },
          {
            id: "bbb222",
            title: "Reading list",
            text: "Books to finish this week.\nThen the rest.",
            modified: daysAgo(2),
          },
          {
            id: "ccc333",
            title: "Project ideas",
            text: "A markdown editor",
            modified: daysAgo(40),
          },
        ]),
      );
    });

    it("shows matching titles and content excerpts in place of the date groups", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "WEEK");
      expect(screen.queryByRole("list", { name: "Documents" })).toBeNull();
      expect(screen.getByRole("list", { name: "Search results" })).toBeInTheDocument();
      expect(namesInGroup("Titles")).toEqual(["Weekly sync"]);
      expect(namesInGroup("Contents")).toEqual(["Reading list"]);
      const excerpt = screen
        .getByRole("button", { name: "Reading list" })
        .querySelector("[data-excerpt]");
      expect(excerpt).toHaveTextContent("Books to finish this week. Then the rest.");
      expect(excerpt?.querySelector("mark")?.textContent).toMatch(/^week$/);
    });

    it("reports when nothing matches and restores the groups when cleared", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "zebra");
      expect(screen.getByRole("status")).toHaveTextContent("No documents match “zebra”.");
      await user.click(screen.getByRole("button", { name: "Clear search" }));
      expect(searchBox()).toHaveValue("");
      expect(screen.queryByRole("status")).toBeNull();
      expect(groupNames()).toEqual(["Today", "Last 7 days", "Older"]);
    });

    it("ignores a query of only whitespace", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "   ");
      expect(screen.getByRole("list", { name: "Documents" })).toBeInTheDocument();
      expect(screen.queryByRole("list", { name: "Search results" })).toBeNull();
    });

    it("clears with Escape, then leaves the field on a second Escape", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "ideas");
      await user.keyboard("{Escape}");
      expect(searchBox()).toHaveValue("");
      expect(searchBox()).toHaveFocus();
      await user.keyboard("{Escape}");
      expect(searchBox()).not.toHaveFocus();
    });

    it("opens the first result with Enter and keeps the query", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "markdown{Enter}");
      expect(activeDocumentId()).toBe("ccc333");
      expect(searchBox()).toHaveValue("markdown");
      expect(screen.getByRole("button", { name: "Project ideas" })).toHaveAttribute(
        "aria-current",
        "page",
      );
    });

    it("asks the editor to reveal the first match when a content result opens", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "week");
      await user.click(screen.getByRole("button", { name: "Reading list" }));
      expect(activeDocumentId()).toBe("bbb222");
      expect(pendingReveal()).toEqual({ documentId: "bbb222", query: "week", occurrence: 0 });
    });

    it("reveals the match when Enter opens a content result", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "markdown{Enter}");
      expect(pendingReveal()).toEqual({ documentId: "ccc333", query: "markdown", occurrence: 0 });
    });

    it("opens a title result without a reveal request", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "ideas{Enter}");
      expect(activeDocumentId()).toBe("ccc333");
      expect(pendingReveal()).toBeNull();
    });

    it("opens a content match in the split pane on a split click", async () => {
      const user = userEvent.setup();
      flush(() => openDocument("aaa111"));
      mount();
      await user.type(searchBox(), "markdown");
      const row = screen.getByRole("button", { name: "Project ideas" });
      fireEvent.click(row, isMacPlatform() ? { metaKey: true } : { ctrlKey: true });
      flush();
      expect(activeDocumentId()).toBe("ccc333");
      expect(splitLayout()).toEqual({ other: "aaa111", side: "right" });
      expect(pendingReveal()).toEqual({ documentId: "ccc333", query: "markdown", occurrence: 0 });
    });

    it("shows how many times a document matches", async () => {
      const user = userEvent.setup();
      flush(() => saveDocumentText("ccc333", "week one, week two, week three"));
      mount();
      await user.type(searchBox(), "week");
      const row = screen.getByRole("button", { name: "Project ideas" });
      expect(row.querySelector("[data-match-count]")).toHaveTextContent("3");
      expect(row.querySelector("[data-match-count]")).toHaveAttribute("title", "3 matches");
      const single = screen.getByRole("button", { name: "Reading list" });
      expect(single.querySelector("[data-match-count]")).toBeNull();
    });

    it("opens Replace in library from the search area with the query prefilled", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "  week ");
      const toggle = screen.getByRole("button", { name: "Replace in library" });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      await user.click(toggle);
      const dialog = screen.getByRole("dialog", { name: "Replace in library" });
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(within(dialog).getByRole("textbox", { name: "Find" })).toHaveValue("week");
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog", { name: "Replace in library" })).toBeNull();
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      await waitFor(() => expect(toggle).toHaveFocus());
    });

    it("leaves Enter to the IME while composing", async () => {
      const user = userEvent.setup();
      flush(() => openDocument("ccc333"));
      mount();
      const before = activeDocumentId();
      await user.type(searchBox(), "sync");
      fireEvent.keyDown(searchBox(), { key: "Enter", isComposing: true });
      expect(activeDocumentId()).toBe(before);
      expect(activeDocumentId()).not.toBe("aaa111");
      expect(searchBox()).toHaveValue("sync");
    });

    it("updates results as documents change", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "zebra");
      flush(() => saveDocumentText("ccc333", "A zebra crossing"));
      expect(namesInGroup("Contents")).toEqual(["Project ideas"]);
    });

    it("deletes a document from the results", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "week");
      await user.click(screen.getByRole("button", { name: "Delete Reading list" }));
      await user.click(screen.getByRole("button", { name: "Delete" }));
      expect(documents().some((doc) => doc.id === "bbb222")).toBe(false);
      expect(screen.queryByRole("list", { name: "Contents" })).toBeNull();
    });

    it("clears the search when a new document is created", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "zebra");
      await user.click(screen.getByRole("button", { name: "New document" }));
      expect(searchBox()).toHaveValue("");
      expect(namesInGroup("Today")).toContain("Untitled");
    });

    it("focuses and selects the search field when search is requested", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "week");
      searchBox().blur();
      flush(requestSearch);
      await Promise.resolve();
      const input = searchBox() as HTMLInputElement;
      expect(input).toHaveFocus();
      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(4);
      expect(searchRequested()).toBe(false);
    });

    it("advertises the search shortcut", () => {
      mount();
      expect(searchBox()).toHaveAttribute("aria-keyshortcuts", "Control+P");
      expect(searchBox()).toHaveAttribute("title", "Search documents (Ctrl+P)");
    });

    it("holds a search request until the mobile drawer opens", async () => {
      window.matchMedia = (query) => {
        const media = originalMatchMedia(query);
        Object.defineProperty(media, "matches", { value: true });
        return media;
      };
      mount();
      await Promise.resolve();
      flush(requestSearch);
      await Promise.resolve();
      expect(screen.queryByRole("searchbox")).toBeNull();
      expect(searchRequested()).toBe(true);
      flush(() => setSidebarOpen(true));
      await screen.findByRole("dialog", { name: "Sidebar" });
      await Promise.resolve();
      await Promise.resolve();
      expect(searchBox()).toHaveFocus();
      expect(searchRequested()).toBe(false);
    });

    it("holds a search request until the collapsed desktop sidebar expands", async () => {
      flush(() => setSidebarCollapsed(true));
      render(() => (
        <SidebarProvider
          open={sidebarOpen()}
          onOpenChange={setSidebarOpen}
          collapsed={sidebarCollapsed()}
          onCollapsedChange={setSidebarCollapsed}
        >
          <AppSidebar />
        </SidebarProvider>
      ));
      flush(requestSearch);
      await Promise.resolve();
      expect(searchBox()).not.toHaveFocus();
      expect(searchRequested()).toBe(true);
      flush(() => setSidebarCollapsed(false));
      await Promise.resolve();
      expect(searchBox()).toHaveFocus();
      expect(searchRequested()).toBe(false);
    });

    it("focuses search inside the mobile overlay instead of its first control", async () => {
      window.matchMedia = (query) => {
        const media = originalMatchMedia(query);
        Object.defineProperty(media, "matches", { value: true });
        return media;
      };
      flush(() => setSidebarOpen(false));
      mount();
      await Promise.resolve();
      flush();
      flush(() => {
        setSidebarOpen(true);
        requestSearch();
      });
      await screen.findByRole("dialog", { name: "Sidebar" });
      await Promise.resolve();
      await Promise.resolve();
      expect(searchBox()).toHaveFocus();
    });

    it("keeps the search field and results on the desktop whatever the drawer state", async () => {
      const user = userEvent.setup();
      mount();
      await user.type(searchBox(), "week");
      flush(() => setSidebarOpen(false));
      expect(searchBox()).toHaveValue("week");
      expect(screen.getByRole("list", { name: "Search results" })).toBeInTheDocument();
    });
  });

  it("opens a document and focuses the editor", async () => {
    const user = userEvent.setup();
    const editor = {
      scrollToLine: vi.fn(),
      focus: vi.fn(),
      getText: () => "",
      flush: vi.fn(),
      runCommand: vi.fn(),
      applyEdits: vi.fn(),
    };
    flush(() => registerEditorApi(editor));
    mount();
    const target = documents()[2];
    await user.click(screen.getByRole("button", { name: target.title }));
    expect(activeDocumentId()).toBe(target.id);
    expect(docText()).toBe(target.text);
    expect(title()).toBe(target.title);
    expect(editor.focus).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: target.title })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("hands focus onward after opening a document on mobile", async () => {
    window.matchMedia = (query) => {
      const media = originalMatchMedia(query);
      Object.defineProperty(media, "matches", { value: true });
      return media;
    };
    const user = userEvent.setup();
    flush(() => setSidebarOpen(false));
    render(() => (
      <SidebarProvider open={sidebarOpen()} onOpenChange={setSidebarOpen}>
        <AppSidebar />
        <SidebarTrigger />
        <textarea aria-label="Editor" />
      </SidebarProvider>
    ));
    const editor = screen.getByRole("textbox", { name: "Editor" });
    flush(() =>
      registerEditorApi({
        scrollToLine: vi.fn(),
        focus: () => editor.focus(),
        getText: () => "",
        flush: vi.fn(),
        runCommand: vi.fn(),
        applyEdits: vi.fn(),
      }),
    );
    const target = documents()[1];
    await user.click(screen.getByRole("button", { name: "Show sidebar" }));
    await screen.findByRole("dialog", { name: "Sidebar" });
    await user.click(screen.getByRole("button", { name: target.title }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(title()).toBe(target.title);
    expect(editor).toHaveFocus();
    await user.keyboard("Ready to edit");
    expect(editor).toHaveValue("Ready to edit");
  });

  it("creates a new document and selects it", async () => {
    const user = userEvent.setup();
    mount();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 1000 });
    await user.click(screen.getByRole("button", { name: "New document" }));
    vi.useRealTimers();
    expect(documents()).toHaveLength(TEST_DOCUMENTS.length + 1);
    expect(title()).toBe("Untitled");
    expect(docText()).toBe("");
    expect(documentNames()[0]).toBe("Untitled");
    expect(editorFocusRequested()).toBe(true);
    expect(screen.getByRole("button", { name: "Untitled" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("keeps New document disabled until the library has loaded", async () => {
    resetLibraryState();
    resetDocumentState(TEST_DOCUMENTS);
    const user = userEvent.setup();
    mount();
    const button = screen.getByRole("button", { name: "New document" });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(documents()).toHaveLength(TEST_DOCUMENTS.length);

    await startLibrary();
    flush();
    expect(button).toBeEnabled();
  });

  it("asks for confirmation before deleting and can cancel", async () => {
    const user = userEvent.setup();
    mount();
    const target = documents()[1];
    await user.click(screen.getByRole("button", { name: `Delete ${target.title}` }));
    const prompt = screen.getByRole("group", { name: `Delete ${target.title}?` });
    expect(prompt).toBeInTheDocument();
    await Promise.resolve();
    expect(within(prompt).getByRole("button", { name: "Delete" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: target.title })).toBeNull();

    await user.click(within(prompt).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: `Delete ${target.title}?` })).toBeNull();
    expect(screen.getByRole("button", { name: target.title })).toBeInTheDocument();
    expect(documents()).toHaveLength(TEST_DOCUMENTS.length);

    await user.click(screen.getByRole("button", { name: `Delete ${target.title}` }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: `Delete ${target.title}?` })).toBeNull();
    expect(documents()).toHaveLength(TEST_DOCUMENTS.length);
  });

  it("deletes a document after confirmation", async () => {
    const user = userEvent.setup();
    mount();
    const target = documents()[1];
    await user.click(screen.getByRole("button", { name: `Delete ${target.title}` }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(documents().some((doc) => doc.id === target.id)).toBe(false);
    expect(screen.queryByRole("button", { name: target.title })).toBeNull();
    expect(documentNames()).toHaveLength(TEST_DOCUMENTS.length - 1);
    expect(activeDocumentId()).toBe(documents()[0].id);
  });

  it("moves to a neighbour when the active document is deleted", async () => {
    const user = userEvent.setup();
    mount();
    const [first, second] = documents();
    await user.click(screen.getByRole("button", { name: `Delete ${first.title}` }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(activeDocumentId()).toBe(second.id);
    expect(docText()).toBe(second.text);
    expect(screen.getByRole("button", { name: second.title })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("opens the shortcuts panel", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole("button", { name: "Keyboard shortcuts" }));
    expect(shortcutsOpen()).toBe(true);
  });

  it("opens settings from a header button beside the new document button", async () => {
    const user = userEvent.setup();
    mount();
    const settings = screen.getByRole("button", { name: "Settings" });
    const create = screen.getByRole("button", { name: "New document" });
    expect(screen.queryByRole("button", { name: "Library and settings" })).toBeNull();
    expect(
      settings.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(settings).toHaveAttribute("title", expect.stringMatching(/^Settings \((⌘,|Ctrl\+,)\)$/));
    expect(settings).toHaveAttribute(
      "aria-keyshortcuts",
      expect.stringMatching(/^(Meta|Control)\+,$/),
    );
    expect(settings).not.toHaveAttribute("aria-current");
    await user.click(settings);
    expect(view()).toBe("settings");
    expect(settings).toHaveAttribute("aria-current", "page");
    expect(settings).toHaveAttribute("data-active", "true");
  });

  it("leaves settings when a document is opened from the sidebar", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole("button", { name: "Settings" }));
    expect(view()).toBe("settings");
    const target = documents()[2];
    await user.click(screen.getByRole("button", { name: target.title }));
    expect(view()).toBe("document");
    expect(activeDocumentId()).toBe(target.id);
    expect(window.location.hash).not.toContain("settings");
  });

  it("leaves settings when the active document is clicked", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const active = activeDocumentId();
    const item = screen.getByRole("button", { name: title() });
    await user.click(item);
    expect(view()).toBe("document");
    expect(activeDocumentId()).toBe(active);
    expect(item).toHaveAttribute("aria-current", "page");
  });

  it("does not highlight the active document while settings is open", async () => {
    const user = userEvent.setup();
    mount();
    const item = screen.getByRole("button", { name: title() });
    expect(item).toHaveAttribute("aria-current", "page");
    await user.click(screen.getByRole("button", { name: "Settings" }));
    expect(item).not.toHaveAttribute("aria-current");
    expect(item).not.toHaveAttribute("data-active", "true");
    expect(documentList().querySelector("[aria-current]")).toBeNull();
  });

  it("leaves Read-only preview when a new document is created", async () => {
    const user = userEvent.setup();
    flush(() => setLayoutMode("reader"));
    mount();
    await user.click(screen.getByRole("button", { name: "New document" }));
    expect(title()).toBe("Untitled");
    expect(layoutMode()).toBe("editor");
    expect(editorFocusRequested()).toBe(true);
  });

  it("leaves settings when a new document is created", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: "New document" }));
    expect(view()).toBe("document");
    expect(title()).toBe("Untitled");
  });

  it("never collapses to an icon rail on the desktop", () => {
    mount();
    flush(() => setSidebarOpen(false));
    expect(screen.getByRole("complementary", { name: "Sidebar" })).not.toHaveAttribute(
      "data-collapsible",
    );
    expect(screen.getByRole("group", { name: "Theme" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Settings" })).toHaveLength(1);
    expect(screen.getByRole("searchbox")).toBeInTheDocument();
    expect(screen.getByText("emdy")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Switch theme/ })).toBeNull();
  });
});

describe("AppSidebar context menus", () => {
  const rightClick = (user: ReturnType<typeof userEvent.setup>, target: Element) =>
    user.pointer({ keys: "[MouseRight]", target });

  const menuItems = () => screen.getAllByRole("menuitem").map((item) => item.textContent);

  it("offers icon, pin, and delete actions for a document on right-click", async () => {
    const user = userEvent.setup();
    mount();
    const target = TEST_DOCUMENTS[1];
    await rightClick(user, screen.getByRole("button", { name: target.title }));
    expect(await screen.findByRole("menu", { name: target.title })).toBeInTheDocument();
    expect(menuItems()).toEqual(["Open in split view", "Change icon…", "Pin", "Delete…"]);
    expect(screen.getByRole("menuitem", { name: "Delete…" })).toHaveAttribute(
      "data-danger",
      "true",
    );
  });

  it("closes the icon picker and focuses search when search is requested", async () => {
    const user = userEvent.setup();
    mount();
    await rightClick(user, screen.getByRole("button", { name: TEST_DOCUMENTS[1].title }));
    await user.click(await screen.findByRole("menuitem", { name: "Change icon…" }));
    expect(await screen.findByRole("dialog", { name: "Document icon" })).toBeInTheDocument();
    flush(requestSearch);
    await Promise.resolve();
    expect(screen.queryByRole("dialog", { name: "Document icon" })).toBeNull();
    expect(screen.getByRole("searchbox", { name: "Search documents" })).toHaveFocus();
  });

  it("closes an open context menu when search is requested", async () => {
    const user = userEvent.setup();
    mount();
    await rightClick(user, screen.getByRole("button", { name: TEST_DOCUMENTS[1].title }));
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    flush(requestSearch);
    await Promise.resolve();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByRole("searchbox", { name: "Search documents" })).toHaveFocus();
  });

  it("changes a document's icon through the picker and can return it to automatic", async () => {
    const user = userEvent.setup();
    mount();
    const target = TEST_DOCUMENTS[1];
    const button = () => screen.getByRole("button", { name: target.title });
    await rightClick(user, button());
    await user.click(await screen.findByRole("menuitem", { name: "Change icon…" }));
    const dialog = await screen.findByRole("dialog", { name: "Document icon" });
    expect(within(dialog).getByText(target.title)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: "Emoji" }));
    await user.click(within(dialog).getByRole("button", { name: "Books" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(documents().find((doc) => doc.id === target.id)?.icon).toEqual({
      kind: "emoji",
      emoji: "📚",
    });
    const icon = button().querySelector("[data-document-icon]");
    expect(icon).toHaveAttribute("data-document-icon", "emoji");
    expect(icon).toHaveTextContent("📚");
    await vi.waitFor(() => expect(button()).toHaveFocus());

    await rightClick(user, button());
    expect(menuItems()).toEqual([
      "Open in split view",
      "Change icon…",
      "Use automatic icon",
      "Pin",
      "Delete…",
    ]);
    await user.click(screen.getByRole("menuitem", { name: "Use automatic icon" }));
    expect(documents().find((doc) => doc.id === target.id)?.icon).toBeNull();
    expect(button().querySelector("[data-document-icon]")).toHaveAttribute(
      "data-document-icon",
      "automatic",
    );
  });

  it("starts the inline delete confirmation from the menu", async () => {
    const user = userEvent.setup();
    mount();
    const target = TEST_DOCUMENTS[1];
    await rightClick(user, screen.getByRole("button", { name: target.title }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete…" }));
    const confirm = screen.getByRole("group", { name: `Delete ${target.title}?` });
    await vi.waitFor(() =>
      expect(within(confirm).getByRole("button", { name: "Delete" })).toHaveFocus(),
    );
  });

  it("offers delete on the desktop whatever the drawer state", async () => {
    const user = userEvent.setup();
    mount();
    flush(() => setSidebarOpen(false));
    await rightClick(user, screen.getByRole("button", { name: TEST_DOCUMENTS[1].title }));
    await screen.findByRole("menu");
    expect(menuItems()).toEqual(["Open in split view", "Change icon…", "Pin", "Delete…"]);
  });

  it("offers a new document when right-clicking the empty list area", async () => {
    const user = userEvent.setup();
    mount();
    const content = screen
      .getByRole("navigation", { name: "Main" })
      .querySelector<HTMLElement>("[data-sidebar=content]")!;
    await rightClick(user, content);
    expect(await screen.findByRole("menu", { name: "Library" })).toBeInTheDocument();
    expect(menuItems()).toEqual(["New document"]);
    await user.click(screen.getByRole("menuitem", { name: "New document" }));
    expect(documents()).toHaveLength(TEST_DOCUMENTS.length + 1);
    expect(title()).toBe("Untitled");
  });

  it("ignores New document in the library menu while the library is loading", async () => {
    resetLibraryState();
    resetDocumentState(TEST_DOCUMENTS);
    const user = userEvent.setup();
    mount();
    const content = screen
      .getByRole("navigation", { name: "Main" })
      .querySelector<HTMLElement>("[data-sidebar=content]")!;
    await rightClick(user, content);
    await user.click(await screen.findByRole("menuitem", { name: "New document" }));
    expect(documents()).toHaveLength(TEST_DOCUMENTS.length);
  });

  it("opens the document menu from the keyboard and returns focus on Escape", async () => {
    const user = userEvent.setup();
    mount();
    const button = screen.getByRole("button", { name: TEST_DOCUMENTS[2].title });
    button.focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await vi.waitFor(() =>
      expect(screen.getByRole("menuitem", { name: "Open in split view" })).toHaveFocus(),
    );
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(button).toHaveFocus();
  });

  it("does not stack the library menu under a document menu", async () => {
    const user = userEvent.setup();
    mount();
    await rightClick(user, screen.getByRole("button", { name: TEST_DOCUMENTS[0].title }));
    expect(screen.getAllByRole("menu")).toHaveLength(1);
    expect(screen.getByRole("menu")).toHaveAccessibleName(TEST_DOCUMENTS[0].title);
  });
});

describe("AppSidebar deletion motion", () => {
  interface FakeAnimation {
    element: Element;
    finish(): void;
    cancelled: boolean;
  }

  let animations: FakeAnimation[];

  beforeEach(() => {
    animations = [];
    Object.defineProperty(HTMLElement.prototype, "animate", {
      configurable: true,
      writable: true,
      value(this: HTMLElement) {
        let finish!: () => void;
        const finished = new Promise<Animation>((resolve) => {
          finish = () => resolve(this as unknown as Animation);
        });
        const record: FakeAnimation = { element: this, finish, cancelled: false };
        animations.push(record);
        return {
          finished,
          cancel: () => (record.cancelled = true),
        } as unknown as Animation;
      },
    });
    vi.mocked(moveToTrash).mockClear();
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "animate");
    vi.useRealTimers();
  });

  const prompt = (title: string) => screen.getByRole("group", { name: `Delete ${title}?` });
  const rowOf = (element: Element) => element.closest("[data-document-row]");

  async function confirmWithMouse(user: ReturnType<typeof userEvent.setup>, title: string) {
    await user.click(screen.getByRole("button", { name: `Delete ${title}` }));
    await user.click(within(prompt(title)).getByRole("button", { name: "Delete" }));
  }

  async function confirmWithKeyboard(user: ReturnType<typeof userEvent.setup>, title: string) {
    screen.getByRole("button", { name: title }).focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await vi.waitFor(() => expect(screen.getAllByRole("menuitem")[0]).toHaveFocus());
    await user.keyboard("{End}{Enter}");
    await vi.waitFor(() =>
      expect(within(prompt(title)).getByRole("button", { name: "Delete" })).toHaveFocus(),
    );
    await user.keyboard("{Enter}");
  }

  it("collapses the confirmed row, then commits the deletion and navigates", async () => {
    const user = userEvent.setup();
    mount();
    const [first, second] = documents();
    await confirmWithMouse(user, first.title);

    const row = rowOf(prompt(first.title))!;
    expect(row).toHaveAttribute("data-removing");
    expect(row).toHaveAttribute("inert");
    expect(animations.map((animation) => animation.element)).toEqual([row]);
    expect(moveToTrash).not.toHaveBeenCalled();
    expect(documents().some((doc) => doc.id === first.id)).toBe(true);
    expect(activeDocumentId()).toBe(first.id);
    expect(screen.getByRole("button", { name: second.title })).toHaveFocus();

    animations[0].finish();
    await vi.waitFor(() => expect(row).not.toBeInTheDocument());
    expect(moveToTrash).toHaveBeenCalledExactlyOnceWith(first.id);
    expect(documents().some((doc) => doc.id === first.id)).toBe(false);
    expect(documentNames()).toEqual(TEST_DOCUMENTS.slice(1).map((doc) => doc.title));
    expect(activeDocumentId()).toBe(second.id);
    expect(screen.getByRole("button", { name: second.title })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("button", { name: second.title })).toHaveFocus();
  });

  it("ignores a second confirmation while the row collapses", async () => {
    const user = userEvent.setup();
    mount();
    const target = TEST_DOCUMENTS[1];
    await confirmWithMouse(user, target.title);
    fireEvent.click(within(prompt(target.title)).getByRole("button", { name: "Delete" }));
    fireEvent.click(within(prompt(target.title)).getByRole("button", { name: "Delete" }));
    expect(animations).toHaveLength(1);

    animations[0].finish();
    await vi.waitFor(() => expect(moveToTrash).toHaveBeenCalled());
    await Promise.resolve();
    expect(moveToTrash).toHaveBeenCalledOnce();
    expect(documents()).toHaveLength(TEST_DOCUMENTS.length - 1);
  });

  it("commits after a fallback timeout when the animation never finishes", async () => {
    vi.useFakeTimers();
    mount();
    const target = TEST_DOCUMENTS[2];
    fireEvent.click(screen.getByRole("button", { name: `Delete ${target.title}` }));
    flush();
    fireEvent.click(within(prompt(target.title)).getByRole("button", { name: "Delete" }));
    flush();
    expect(rowOf(prompt(target.title))).toHaveAttribute("data-removing");

    await vi.advanceTimersByTimeAsync(COLLAPSE_MS + COLLAPSE_FALLBACK_MS - 1);
    expect(moveToTrash).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(moveToTrash).toHaveBeenCalledExactlyOnceWith(target.id);
    flush();
    expect(screen.queryByRole("group", { name: `Delete ${target.title}?` })).toBeNull();
    expect(screen.queryByRole("button", { name: target.title })).toBeNull();
  });

  it("removes the row at once when the user prefers reduced motion", async () => {
    window.matchMedia = ((query: string) =>
      ({
        matches: query === REDUCED_MOTION_QUERY,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList) as typeof window.matchMedia;
    const user = userEvent.setup();
    mount();
    const [, target, next] = TEST_DOCUMENTS;
    await confirmWithMouse(user, target.title);
    expect(animations).toHaveLength(0);
    expect(moveToTrash).toHaveBeenCalledExactlyOnceWith(target.id);
    expect(screen.queryByRole("group", { name: `Delete ${target.title}?` })).toBeNull();
    expect(screen.queryByRole("button", { name: target.title })).toBeNull();
    expect(screen.getByRole("button", { name: next.title })).toHaveFocus();
  });

  it("moves keyboard focus to the next row, or the previous one at the end", async () => {
    const user = userEvent.setup();
    mount();
    const [, second, third, last] = TEST_DOCUMENTS;
    await confirmWithKeyboard(user, second.title);
    expect(screen.getByRole("button", { name: third.title })).toHaveFocus();
    animations[0].finish();
    await vi.waitFor(() => expect(moveToTrash).toHaveBeenCalledWith(second.id));

    await confirmWithKeyboard(user, last.title);
    expect(screen.getByRole("button", { name: third.title })).toHaveFocus();
    animations[1].finish();
    await vi.waitFor(() => expect(moveToTrash).toHaveBeenCalledWith(last.id));
    expect(screen.getByRole("button", { name: third.title })).toHaveFocus();
  });

  it("skips collapsing rows for focus and commits overlapping deletions together", async () => {
    const user = userEvent.setup();
    mount();
    const [first, second, third] = TEST_DOCUMENTS;
    await confirmWithMouse(user, second.title);
    await confirmWithMouse(user, first.title);
    expect(animations).toHaveLength(2);
    expect(screen.getByRole("button", { name: third.title })).toHaveFocus();

    // Both collapses end in the same tick; neither deletion may undo the other.
    for (const animation of animations) animation.finish();
    await vi.waitFor(() => expect(moveToTrash).toHaveBeenCalledTimes(2));
    expect(documents().map((doc) => doc.title)).toEqual(
      TEST_DOCUMENTS.slice(2).map((doc) => doc.title),
    );
    expect(activeDocumentId()).toBe(third.id);
  });

  it("hands focus to New document when the last document goes", async () => {
    flush(() => loadDocuments([{ id: "aaa111", title: "Only one", text: "" }]));
    const user = userEvent.setup();
    mount();
    await confirmWithKeyboard(user, "Only one");
    expect(screen.getByRole("button", { name: "New document" })).toHaveFocus();
    animations[0].finish();
    await vi.waitFor(() => expect(documents()).toHaveLength(0));
    expect(screen.getByRole("button", { name: "New document" })).toHaveFocus();
  });

  it("collapses the whole section when its last row is deleted", async () => {
    flush(() =>
      loadDocuments([
        { id: "aaa111", title: "Fresh", text: "", modified: daysAgo(0) },
        { id: "bbb222", title: "Sleep on it", text: "", modified: daysAgo(1) },
        { id: "ccc333", title: "Forgotten", text: "", modified: daysAgo(400) },
      ]),
    );
    const user = userEvent.setup();
    mount();
    await confirmWithMouse(user, "Sleep on it");
    const [{ element }] = animations;
    expect(element.tagName).toBe("LI");
    expect(element).not.toHaveAttribute("data-document-row");
    expect(element).toContainElement(screen.getByText("Yesterday"));
    expect(screen.getByRole("button", { name: "Forgotten" })).toHaveFocus();

    animations[0].finish();
    await vi.waitFor(() => expect(groupNames()).toEqual(["Today", "Older"]));
    expect(animations[0].cancelled).toBe(false);
  });

  it("restores a collapsing section that gains a document before the deletion lands", async () => {
    flush(() =>
      loadDocuments([
        { id: "aaa111", title: "Fresh", text: "", modified: daysAgo(0) },
        { id: "bbb222", title: "Sleep on it", text: "", modified: daysAgo(1) },
      ]),
    );
    const user = userEvent.setup();
    mount();
    await confirmWithMouse(user, "Sleep on it");
    const [{ element: section }] = animations;
    expect(section).toContainElement(screen.getByText("Yesterday"));
    flush(() => addDocuments([{ id: "ccc333", title: "Arrived", text: "", modified: daysAgo(1) }]));

    animations[0].finish();
    await vi.waitFor(() => expect(moveToTrash).toHaveBeenCalledWith("bbb222"));
    expect(namesInGroup("Yesterday")).toEqual(["Arrived"]);
    expect(screen.queryByRole("group", { name: "Delete Sleep on it?" })).toBeNull();
    expect(section).toBeInTheDocument();
    expect(animations[0].cancelled).toBe(true);
    expect((section as HTMLElement).style.overflow).toBe("");
  });

  it("still commits confirmed deletions if the sidebar unmounts mid-collapse", async () => {
    const user = userEvent.setup();
    const { unmount } = mount();
    const [, second, third] = TEST_DOCUMENTS;
    await confirmWithMouse(user, second.title);
    await confirmWithMouse(user, third.title);
    unmount();
    await vi.waitFor(() => expect(moveToTrash).toHaveBeenCalledTimes(2));
    expect(documents().map((doc) => doc.id)).toEqual(
      TEST_DOCUMENTS.filter((doc) => doc !== second && doc !== third).map((doc) => doc.id),
    );
    for (const animation of animations) animation.finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(moveToTrash).toHaveBeenCalledTimes(2);
  });
});

describe("AppSidebar tag filter", () => {
  const docs = [
    { id: "aaa111", title: "Plan", text: "#work and #Project/alpha", modified: daysAgo(0) },
    { id: "bbb222", title: "Diary", text: "#home notes", modified: daysAgo(0) },
    {
      id: "ccc333",
      title: "Budget",
      text: "---\ntags: [work]\n---\nnumbers",
      modified: daysAgo(0),
    },
    { id: "ddd444", title: "Loose", text: "nothing here", modified: daysAgo(0) },
  ];

  beforeEach(() => {
    flush(() => loadDocuments(docs));
    flush(() => indexTags(documents()));
  });

  const tagButton = (name: RegExp) => screen.getByRole("button", { name });
  const chip = () => screen.queryByRole("group", { name: "Tag filter" });

  it("lists the library's tags below the documents", () => {
    mount();
    const tags = screen.getByRole("list", { name: "Tags" });
    expect(
      within(tags)
        .getAllByRole("button", { pressed: false })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["#home, 1 document", "#Project, 1 document", "#work, 2 documents"]);
    expect(screen.getByRole("navigation", { name: "Main" })).toContainElement(tags);
  });

  it("filters the documents to a selected tag and restores them when cleared", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(tagButton(/^#work,/));
    expect(documentNames()).toEqual(["Plan", "Budget"]);
    expect(chip()).toHaveTextContent("work");
    await user.click(screen.getByRole("button", { name: "Clear tag filter #work" }));
    expect(tagFilter()).toBeNull();
    expect(chip()).toBeNull();
    expect(documentNames()).toEqual(["Plan", "Diary", "Budget", "Loose"]);
    expect(screen.getByRole("searchbox", { name: "Search documents" })).toHaveFocus();
  });

  it("includes documents tagged with a child of the selected tag", () => {
    flush(() => setTagFilter("project"));
    mount();
    expect(documentNames()).toEqual(["Plan"]);
  });

  it("combines the filter with search", async () => {
    const user = userEvent.setup();
    flush(() => setTagFilter("work"));
    mount();
    await user.type(screen.getByRole("searchbox", { name: "Search documents" }), "numbers");
    expect(namesInGroup("Contents")).toEqual(["Budget"]);
    await user.clear(screen.getByRole("searchbox", { name: "Search documents" }));
    await user.type(screen.getByRole("searchbox", { name: "Search documents" }), "Diary");
    expect(screen.getByRole("status")).toHaveTextContent(
      "No documents tagged #work match “Diary”.",
    );
  });

  it("clears the filter on Escape from the list and from an empty search field", async () => {
    const user = userEvent.setup();
    flush(() => setTagFilter("work"));
    mount();
    tagButton(/^#work,/).focus();
    await user.keyboard("{Escape}");
    expect(tagFilter()).toBeNull();

    flush(() => setTagFilter("work"));
    const search = screen.getByRole("searchbox", { name: "Search documents" });
    await user.type(search, "x");
    await user.keyboard("{Escape}");
    expect(tagFilter()).toBe("work");
    expect(search).toHaveValue("");
    await user.keyboard("{Escape}");
    expect(tagFilter()).toBeNull();
    expect(search).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(search).not.toHaveFocus();
  });

  it("says so when no document carries the tag any more", () => {
    flush(() => setTagFilter("home"));
    mount();
    flush(() => indexTags(documents().map((doc) => ({ id: doc.id, text: "" }))));
    expect(screen.getByRole("status")).toHaveTextContent("No documents tagged #home.");
    expect(screen.queryByRole("list", { name: "Tags" })).toBeNull();
  });

  it("drops the filter when a new document is created", async () => {
    const user = userEvent.setup();
    flush(() => setTagFilter("home"));
    mount();
    await user.click(screen.getByRole("button", { name: "New document" }));
    expect(tagFilter()).toBeNull();
    expect(chip()).toBeNull();
  });
});

describe("AppSidebar pinning", () => {
  const rightClick = (user: ReturnType<typeof userEvent.setup>, target: Element) =>
    user.pointer({ keys: "[MouseRight]", target });

  beforeEach(() => {
    flush(() =>
      loadDocuments([
        { id: "aaa111", title: "Fresh", text: "first", modified: daysAgo(0) },
        { id: "bbb222", title: "Recent", text: "second", modified: daysAgo(1) },
        { id: "ccc333", title: "Old", text: "third", modified: daysAgo(40) },
      ]),
    );
  });

  it("shows no Pinned heading while nothing is pinned", () => {
    mount();
    expect(groupNames()).toEqual(["Today", "Yesterday", "Older"]);
  });

  it("lists pinned documents first, in pin order, and out of their date groups", () => {
    flush(() => {
      pinDocument("ccc333");
      pinDocument("aaa111");
    });
    mount();
    expect(groupNames()).toEqual(["Pinned", "Yesterday"]);
    expect(namesInGroup("Pinned")).toEqual(["Old", "Fresh"]);
    expect(documentNames()).toEqual(["Old", "Fresh", "Recent"]);
  });

  it("pins from the context menu and keeps focus on the moved row", async () => {
    const user = userEvent.setup();
    mount();
    await rightClick(user, screen.getByRole("button", { name: "Old" }));
    await user.click(await screen.findByRole("menuitem", { name: "Pin" }));
    expect(pinnedDocumentIds()).toEqual(["ccc333"]);
    expect(groupNames()).toEqual(["Pinned", "Today", "Yesterday"]);
    expect(namesInGroup("Pinned")).toEqual(["Old"]);
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Old" })).toHaveFocus());
  });

  it("unpins from the keyboard menu and returns the row to its date group", async () => {
    const user = userEvent.setup();
    flush(() => pinDocument("aaa111"));
    mount();
    screen.getByRole("button", { name: "Fresh" }).focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await vi.waitFor(() =>
      expect(screen.getByRole("menuitem", { name: "Change icon…" })).toHaveFocus(),
    );
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Change icon…",
      "Unpin",
      "Delete…",
    ]);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(pinnedDocumentIds()).toEqual([]);
    expect(groupNames()).toEqual(["Today", "Yesterday", "Older"]);
    expect(namesInGroup("Today")).toEqual(["Fresh"]);
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Fresh" })).toHaveFocus());
  });

  it("pins and unpins from the row's pin button and keeps focus on it", async () => {
    const user = userEvent.setup();
    mount();
    const pin = screen.getByRole("button", { name: "Pin Recent" });
    expect(pin).toHaveAttribute("title", "Pin");
    await user.click(pin);
    expect(pinnedDocumentIds()).toEqual(["bbb222"]);
    expect(namesInGroup("Pinned")).toEqual(["Recent"]);
    const unpin = screen.getByRole("button", { name: "Unpin Recent" });
    expect(unpin).toHaveAttribute("title", "Unpin");
    await vi.waitFor(() => expect(unpin).toHaveFocus());
    await user.keyboard("{Enter}");
    expect(pinnedDocumentIds()).toEqual([]);
    expect(groupNames()).toEqual(["Today", "Yesterday", "Older"]);
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "Pin Recent" })).toHaveFocus(),
    );
  });

  it("follows pins made elsewhere and renames within the Pinned group", () => {
    mount();
    flush(() => pinDocument("bbb222"));
    expect(namesInGroup("Pinned")).toEqual(["Recent"]);
    flush(() => replaceDocument("bbb222", "Renamed", "second"));
    expect(namesInGroup("Pinned")).toEqual(["Renamed"]);
  });

  it("drops the Pinned heading when its last document is deleted but keeps the pin for undo", async () => {
    const user = userEvent.setup();
    flush(() => pinDocument("bbb222"));
    mount();
    await user.click(screen.getByRole("button", { name: "Delete Recent" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(pinnedDocumentIds()).toEqual(["bbb222"]);
    expect(groupNames()).toEqual(["Today", "Older"]);
    expect(deletedNotice()).toEqual({ id: "bbb222", title: "Recent" });
  });

  it("leaves search results in match order regardless of pins", async () => {
    const user = userEvent.setup();
    flush(() => pinDocument("ccc333"));
    mount();
    await user.type(screen.getByRole("searchbox", { name: "Search documents" }), "r");
    expect(screen.queryByText("Pinned")).toBeNull();
    expect(namesInGroup("Titles")).toEqual(["Fresh", "Recent"]);
    expect(namesInGroup("Contents")).toEqual(["Old"]);
  });
});

describe("AppSidebar opened files", () => {
  const OUTSIDE = {
    id: "out001",
    title: "Outside notes",
    text: "# Outside",
    icon: null,
    fixedTitle: true as const,
  };
  const host = globalThis as Record<string, unknown>;

  const rightClick = (user: ReturnType<typeof userEvent.setup>, target: Element) =>
    user.pointer({ keys: "[MouseRight]", target });
  const menuItems = () => screen.getAllByRole("menuitem").map((item) => item.textContent);

  function openOutside(modified = Date.now()) {
    flush(() => applyOpenedFiles({ added: [{ ...OUTSIDE, modified }], updated: [], removed: [] }));
  }

  function desktop(platform: DesktopPlatform = "darwin"): MemoryBridge {
    const bridge = createMemoryBridge(null, { platform });
    host[DESKTOP_BRIDGE_KEY] = bridge;
    return bridge;
  }

  afterEach(() => {
    delete host[DESKTOP_BRIDGE_KEY];
  });

  it("lists files opened from other folders in a shelf below the library's scroll area", () => {
    openOutside();
    mount();
    expect(groupNames()).not.toContain("Other folders");
    expect(within(documentList()).queryByRole("button", { name: "Outside notes" })).toBeNull();
    expect(namesInGroup("Other folders")).toEqual(["Outside notes"]);
    const shelf = screen.getByRole("region", { name: "Other folders" });
    expect(shelf.closest("[data-sidebar=content]")).toBeNull();
    expect(shelf.closest("nav")).toBe(screen.getByRole("navigation", { name: "Main" }));
    expect(screen.getAllByRole("button", { name: "Outside notes" })).toHaveLength(1);
  });

  it("hides the shelf while searching, where opened files appear among the results", async () => {
    const user = userEvent.setup();
    openOutside();
    mount();
    await user.type(screen.getByRole("searchbox", { name: "Search documents" }), "Outside");
    expect(screen.queryByRole("region", { name: "Other folders" })).toBeNull();
    expect(namesInGroup("Titles")).toEqual(["Outside notes"]);
  });

  it("collapses and expands the other folders group from its heading", async () => {
    const user = userEvent.setup();
    openOutside();
    mount();
    const toggle = screen.getByRole("button", { name: "Other folders" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-controls", "documents-opened-list");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: "Other folders" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Outside notes" })).toBeNull();
    expect(otherFoldersCollapsed()).toBe(true);
    expect(toggle).toHaveTextContent("Other folders(1)");
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(namesInGroup("Other folders")).toEqual(["Outside notes"]);
    expect(otherFoldersCollapsed()).toBe(false);
  });

  it("starts collapsed when the group was left collapsed", () => {
    flush(() => setOtherFoldersCollapsed(true));
    openOutside();
    mount();
    expect(screen.getByRole("button", { name: "Other folders" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("button", { name: "Outside notes" })).toBeNull();
  });

  it("keeps the active file visible in the collapsed shelf", () => {
    flush(() => setOtherFoldersCollapsed(true));
    openOutside();
    flush(() =>
      applyOpenedFiles({
        added: [{ ...OUTSIDE, id: "out002", title: "Second outside", modified: Date.now() }],
        updated: [],
        removed: [],
      }),
    );
    mount();
    flush(() => openDocument(OUTSIDE.id));
    const toggle = screen.getByRole("button", { name: "Other folders" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveTextContent("(2)");
    expect(namesInGroup("Other folders")).toEqual(["Outside notes"]);
    flush(() => openDocument(TEST_DOCUMENTS[0].id));
    expect(screen.queryByRole("list", { name: "Other folders" })).toBeNull();
  });

  it("moves a pinned opened file to the pinned group", () => {
    openOutside();
    flush(() => pinDocument(OUTSIDE.id));
    mount();
    expect(namesInGroup("Pinned")).toEqual(["Outside notes"]);
    expect(screen.queryByRole("region", { name: "Other folders" })).toBeNull();
  });

  it("closes an opened file instead of offering to delete it", async () => {
    const user = userEvent.setup();
    openOutside();
    mount();
    expect(screen.queryByRole("button", { name: "Delete Outside notes" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Close Outside notes" }));
    expect(documents().some((doc) => doc.id === OUTSIDE.id)).toBe(false);
    expect(screen.queryByRole("group", { name: "Delete Outside notes?" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Other folders" })).toBeNull();
  });

  it("offers Close rather than Delete in an opened file's context menu", async () => {
    const user = userEvent.setup();
    openOutside();
    mount();
    await rightClick(user, screen.getByRole("button", { name: "Outside notes" }));
    expect(menuItems()).toEqual(["Open in split view", "Change icon…", "Pin", "Close"]);
    const close = screen.getByRole("menuitem", { name: "Close" });
    expect(close).not.toHaveAttribute("data-danger");
    await user.click(close);
    expect(documents().some((doc) => doc.id === OUTSIDE.id)).toBe(false);
  });

  it("advertises the desktop app's New document shortcut", () => {
    desktop();
    mount();
    const mac = isMacPlatform();
    const create = screen.getByRole("button", { name: "New document" });
    expect(create).toHaveAttribute("title", shortcutTitle("New document", "Mod-n", mac));
    expect(create).toHaveAttribute("aria-keyshortcuts", ariaKeyShortcuts("Mod-n", mac));
  });

  it("offers to reveal every document in the desktop app with the platform's wording", async () => {
    const user = userEvent.setup();
    desktop("win32");
    openOutside();
    mount();
    await rightClick(user, screen.getByRole("button", { name: TEST_DOCUMENTS[1].title }));
    expect(menuItems()).toEqual([
      "Open in split view",
      "Change icon…",
      "Pin",
      "Reveal in File Explorer",
      "Delete…",
    ]);
    await user.keyboard("{Escape}");
    await rightClick(user, screen.getByRole("button", { name: "Outside notes" }));
    expect(menuItems()).toEqual([
      "Open in split view",
      "Change icon…",
      "Pin",
      "Reveal in File Explorer",
      "Close",
    ]);
  });

  it("reveals an opened file through the desktop app", async () => {
    const user = userEvent.setup();
    const bridge = desktop();
    openOutside();
    mount();
    await rightClick(user, screen.getByRole("button", { name: "Outside notes" }));
    await user.click(screen.getByRole("menuitem", { name: "Reveal in Finder" }));
    await vi.waitFor(() => expect(bridge.revealedFiles()).toEqual([OUTSIDE.id]));
    expect(isOpenedFile(OUTSIDE.id)).toBe(true);
  });

  it("offers no reveal action in the browser", async () => {
    const user = userEvent.setup();
    mount();
    await rightClick(user, screen.getByRole("button", { name: TEST_DOCUMENTS[1].title }));
    expect(menuItems().some((label) => label?.startsWith("Reveal"))).toBe(false);
  });
});

describe("AppSidebar split view", () => {
  const modifier = () => (isMacPlatform() ? "Meta" : "Control");
  const rightClick = (user: ReturnType<typeof userEvent.setup>, target: Element) =>
    user.pointer({ keys: "[MouseRight]", target });

  it("opens a document beside the active one on Cmd- or Ctrl-click", async () => {
    const user = userEvent.setup();
    mount();
    const [first, second] = TEST_DOCUMENTS;
    await user.keyboard(`{${modifier()}>}`);
    await user.click(screen.getByRole("button", { name: second.title }));
    await user.keyboard(`{/${modifier()}}`);
    expect(activeDocumentId()).toBe(second.id);
    expect(splitLayout()).toEqual({ other: first.id, side: "right" });
    expect(editorFocusRequested()).toBe(true);
  });

  it("opens in the same pane on a plain or Shift-click", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole("button", { name: TEST_DOCUMENTS[1].title }));
    await user.keyboard("{Shift>}");
    await user.click(screen.getByRole("button", { name: TEST_DOCUMENTS[2].title }));
    await user.keyboard("{/Shift}");
    expect(activeDocumentId()).toBe(TEST_DOCUMENTS[2].id);
    expect(splitLayout()).toBeNull();
  });

  it("offers Open in split view for documents other than the active one", async () => {
    const user = userEvent.setup();
    mount();
    const [first, second] = TEST_DOCUMENTS;
    await rightClick(user, screen.getByRole("button", { name: first.title }));
    expect(screen.queryByRole("menuitem", { name: "Open in split view" })).toBeNull();
    await user.keyboard("{Escape}");
    await rightClick(user, screen.getByRole("button", { name: second.title }));
    await user.click(await screen.findByRole("menuitem", { name: "Open in split view" }));
    expect(activeDocumentId()).toBe(second.id);
    expect(splitLayout()).toEqual({ other: first.id, side: "right" });
  });

  it("focuses the other pane when its document is clicked", async () => {
    const user = userEvent.setup();
    const [first, second] = TEST_DOCUMENTS;
    flush(() => openInSplit(second.id));
    mount();
    await user.click(screen.getByRole("button", { name: first.title }));
    expect(activeDocumentId()).toBe(first.id);
    expect(splitLayout()).toEqual({ other: second.id, side: "left" });
    expect(editorFocusRequested()).toBe(true);
  });

  it("keeps split view out of the narrow layout", async () => {
    window.matchMedia = (query) => {
      const media = originalMatchMedia(query);
      Object.defineProperty(media, "matches", { value: true });
      return media;
    };
    const user = userEvent.setup();
    flush(() => setSidebarOpen(true));
    mount();
    const target = TEST_DOCUMENTS[1];
    await rightClick(user, await screen.findByRole("button", { name: target.title }));
    await screen.findByRole("menu");
    expect(screen.queryByRole("menuitem", { name: "Open in split view" })).toBeNull();
    await user.keyboard("{Escape}");
    await user.keyboard(`{${modifier()}>}`);
    await user.click(screen.getByRole("button", { name: target.title }));
    await user.keyboard(`{/${modifier()}}`);
    expect(activeDocumentId()).toBe(target.id);
    expect(splitLayout()).toBeNull();
  });
});
