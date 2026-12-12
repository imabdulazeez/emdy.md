import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EditorView } from "@codemirror/view";
import { flush } from "solid-js";
import { BLOCK_COMMANDS } from "~/lib/editor/extensions";
import { toggleBold } from "~/lib/editor/commands";
import { MOBILE_MEDIA_QUERY } from "~/lib/media";
import { BUILT_IN_THEMES } from "~/lib/themes/palettes";
import {
  appearanceCommands,
  availableCommands,
  documentCommands,
  EDITOR_COMMANDS,
  editorCommands,
  globalCommands,
  openFind,
  registerCommands,
  resetCommandState,
  type Command,
} from "./commands";
import { resetDocumentState } from "./document";
import { registerEditorApi, resetEditorApiState, type EditorApi } from "./editor-api";
import { exportActiveDocument } from "./export";
import { resetLayoutState, setLayoutMode } from "./layout";
import { openSettings, resetNavigationState } from "./navigation";
import { closeOpenedFile, isOpenedFile } from "./opened-files";
import { palette, resetThemeState, themePreference } from "./theme";
import { documentFont, documentFontPreference } from "./typography";
import { resetWorkspaceState, setSplitLayout } from "./workspace";

vi.mock("./opened-files", () => ({
  isOpenedFile: vi.fn(() => false),
  closeOpenedFile: vi.fn(),
}));
vi.mock("./export", async (original) => ({
  ...(await original<typeof import("./export")>()),
  exportActiveDocument: vi.fn(async () => true),
}));

const handlers = () => ({
  setLayout: vi.fn(),
  toggleSidebar: vi.fn(),
  toggleFocusMode: vi.fn(),
  toggleShortcuts: vi.fn(),
  toggleSettings: vi.fn(),
  focusSearch: vi.fn(),
  openCommandPalette: vi.fn(),
  createDocument: vi.fn(),
  save: vi.fn(),
  switchPane: vi.fn(),
  closeSplit: vi.fn(),
});

function fakeEditor(): EditorApi {
  return {
    scrollToLine: vi.fn(),
    focus: vi.fn(),
    getText: () => "",
    flush: vi.fn(),
    runCommand: vi.fn(() => true),
    applyEdits: vi.fn(),
  };
}

const ids = (commands: readonly Command[]) => commands.map((command) => command.id);

beforeEach(() => {
  resetDocumentState([
    { id: "aaaaaa", title: "Alpha", text: "# Alpha" },
    { id: "bbbbbb", title: "Beta", text: "# Beta" },
  ]);
  flush();
});

afterEach(() => {
  resetCommandState();
  resetEditorApiState();
  resetLayoutState();
  resetNavigationState();
  resetThemeState();
  resetWorkspaceState();
  documentFontPreference.reset();
  resetDocumentState();
  window.history.replaceState(null, "", "/");
  vi.clearAllMocks();
});

describe("globalCommands", () => {
  it("offers every global shortcut except the palette itself, with its registry label and keys", () => {
    const h = handlers();
    const commands = globalCommands(h);
    expect(ids(commands)).not.toContain("command-palette");
    const focus = commands.find((command) => command.id === "toggle-focus")!;
    expect(focus).toMatchObject({ label: "Toggle focus mode", group: "View", keys: "Mod-Shift-f" });
    focus.run();
    expect(h.toggleFocusMode).toHaveBeenCalledTimes(1);
    commands.find((command) => command.id === "layout-reader")!.run();
    expect(h.setLayout).toHaveBeenCalledWith("reader");
    expect(commands.find((command) => command.id === "new-document")?.keys).toBe("Mod-Alt-n");
  });

  it("offers the split commands only while a split is open", () => {
    resetCommandState();
    registerCommands(() => globalCommands(handlers()));
    expect(ids(availableCommands())).not.toContain("switch-pane");
    setSplitLayout({ other: "bbbbbb", side: "right" });
    flush();
    expect(ids(availableCommands())).toEqual(
      expect.arrayContaining(["switch-pane", "close-split"]),
    );
  });

  it("offers toggle sidebar only while the mobile sidebar is in use", () => {
    resetCommandState();
    registerCommands(() => globalCommands(handlers()));
    let mobile = false;
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({ matches: mobile && query === MOBILE_MEDIA_QUERY })),
    );
    try {
      expect(ids(availableCommands())).not.toContain("toggle-sidebar");
      mobile = true;
      expect(ids(availableCommands())).toContain("toggle-sidebar");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("editorCommands", () => {
  it("covers formatting, every block, find, and history", () => {
    const covered = ids(editorCommands());
    expect(covered).toEqual(expect.arrayContaining(Object.keys(BLOCK_COMMANDS)));
    expect(covered).toEqual(
      expect.arrayContaining(["bold", "italic", "link", "find", "undo", "redo"]),
    );
    expect(EDITOR_COMMANDS.bold).toBe(toggleBold);
  });

  it("runs against the focused editor only in an editable layout", () => {
    expect(ids(availableCommands([editorCommands]))).toEqual([]);
    const runCommand = vi.fn(() => true);
    registerEditorApi({ ...fakeEditor(), runCommand });
    flush();
    const bold = availableCommands([editorCommands]).find((command) => command.id === "bold")!;
    expect(bold).toMatchObject({ label: "Bold", keys: "Mod-b" });
    bold.run();
    expect(runCommand).toHaveBeenCalledWith(toggleBold);

    setLayoutMode("reader");
    flush();
    expect(availableCommands([editorCommands])).toEqual([]);
    expect(bold.run()).toBe(false);
  });

  it("opens the find panel only on a real editor view", () => {
    const view = new EditorView({ doc: "find me" });
    expect(openFind(view)).toBe(true);
    expect(view.dom.querySelector(".cm-search")).not.toBeNull();
    expect(openFind({ state: view.state, dispatch: () => {} })).toBe(false);
    view.destroy();
  });

  it("hides editor commands on the settings page", () => {
    registerEditorApi(fakeEditor());
    openSettings();
    flush();
    expect(availableCommands([editorCommands])).toEqual([]);
  });
});

describe("appearanceCommands", () => {
  it("switches appearance, colour theme, and document font", () => {
    const commands = appearanceCommands();
    expect(commands.filter((command) => command.group === "Theme")).toHaveLength(
      3 + BUILT_IN_THEMES.length,
    );
    commands.find((command) => command.label === "Appearance: Dark")!.run();
    const sage = BUILT_IN_THEMES.find((theme) => theme.name === "Sage")!;
    commands.find((command) => command.label === "Color theme: Sage")!.run();
    commands.find((command) => command.label === "Document font: Serif")!.run();
    flush();
    expect(themePreference()).toBe("dark");
    expect(palette.value()).toBe(sage.id);
    expect(documentFont()).toBe("serif");
  });
});

describe("documentCommands", () => {
  it("exports the active document in each format", () => {
    const commands = documentCommands();
    commands.find((command) => command.id === "export-docx")!.run();
    expect(exportActiveDocument).toHaveBeenCalledWith("docx");
    expect(ids(commands)).toEqual(
      expect.arrayContaining(["export-markdown", "export-docx", "export-pdf"]),
    );
  });

  it("offers no delete command for a library document", () => {
    expect(ids(documentCommands())).not.toContain("delete-document");
    expect(ids(documentCommands())).not.toContain("close-document");
  });

  it("closes an opened file", () => {
    vi.mocked(isOpenedFile).mockReturnValue(true);
    const commands = documentCommands();
    commands.find((command) => command.id === "close-document")!.run();
    expect(closeOpenedFile).toHaveBeenCalledWith("aaaaaa");
  });

  it("is unavailable without a document or on the settings page", () => {
    openSettings();
    flush();
    expect(availableCommands([documentCommands])).toEqual([]);
    resetNavigationState();
    resetDocumentState();
    flush();
    expect(availableCommands([documentCommands])).toEqual([]);
  });
});

describe("registerCommands and availableCommands", () => {
  it("collects registered sources before the built-in ones and drops duplicates", () => {
    const first = vi.fn();
    const stop = registerCommands(() => [
      { id: "custom", label: "Custom", group: "Test", run: first },
      { id: "export-pdf", label: "Override", group: "Test", run: vi.fn() },
      { id: "hidden", label: "Hidden", group: "Test", enabled: () => false, run: vi.fn() },
    ]);
    const commands = availableCommands();
    expect(ids(commands).slice(0, 2)).toEqual(["custom", "export-pdf"]);
    expect(commands.find((command) => command.id === "export-pdf")?.label).toBe("Override");
    expect(ids(commands)).not.toContain("hidden");
    expect(ids(commands).filter((id) => id === "export-pdf")).toHaveLength(1);
    stop();
    expect(ids(availableCommands())).not.toContain("custom");
    stop();
  });
});
