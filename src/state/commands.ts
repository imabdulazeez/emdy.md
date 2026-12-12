import { redo, undo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import type { StateCommand } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  insertImage,
  insertLink,
  toggleBold,
  toggleInlineCode,
  toggleItalic,
  toggleStrikethrough,
} from "~/lib/editor/commands";
import { BLOCK_COMMANDS } from "~/lib/editor/extensions";
import { matchesMediaQuery, MOBILE_MEDIA_QUERY } from "~/lib/media";
import {
  GLOBAL_SHORTCUTS,
  keysFor,
  runGlobalShortcut,
  SHORTCUTS,
  type GlobalShortcutHandlers,
  type ShortcutId,
} from "~/lib/shortcuts";
import { BUILT_IN_THEMES } from "~/lib/themes/palettes";
import { customThemes } from "./custom-themes";
import { activeDocumentId, hasDocuments } from "./document";
import { editorApi } from "./editor-api";
import { EXPORT_FORMATS, exportActiveDocument, type ExportFormat } from "./export";
import { isEditable, layoutMode } from "./layout";
import { view } from "./navigation";
import { closeOpenedFile, isOpenedFile } from "./opened-files";
import { isSplit } from "./split";
import { selectTheme, setThemePreference, THEME_LABELS, THEME_PREFERENCES } from "./theme";
import { DOCUMENT_FONT_LABELS, DOCUMENT_FONTS, setDocumentFont } from "./typography";

export interface Command {
  id: string;
  label: string;
  group: string;
  keys?: string;
  enabled?: () => boolean;
  run(): unknown;
}

export type CommandSource = () => readonly Command[];

const registered: CommandSource[] = [];

export function registerCommands(source: CommandSource): () => void {
  registered.push(source);
  return () => {
    const index = registered.indexOf(source);
    if (index !== -1) registered.splice(index, 1);
  };
}

function shortcutCommand(id: ShortcutId, run: () => unknown, enabled?: () => boolean): Command {
  const shortcut = SHORTCUTS.find((entry) => entry.id === id);
  if (!shortcut) throw new Error(`Unknown shortcut: ${id}`);
  return {
    id,
    label: shortcut.label,
    group: shortcut.group,
    keys: keysFor(shortcut),
    enabled,
    run,
  };
}

const GLOBAL_CONDITIONS: Partial<Record<ShortcutId, () => boolean>> = {
  "switch-pane": () => isSplit(),
  "close-split": () => isSplit(),
  "toggle-sidebar": () => matchesMediaQuery(MOBILE_MEDIA_QUERY),
};

export function globalCommands(handlers: GlobalShortcutHandlers): Command[] {
  return GLOBAL_SHORTCUTS.filter(([id]) => id !== "command-palette").map(([id]) =>
    shortcutCommand(id, () => runGlobalShortcut(id, handlers), GLOBAL_CONDITIONS[id]),
  );
}

export const openFind: StateCommand = (target) =>
  target instanceof EditorView && openSearchPanel(target);

export const EDITOR_COMMANDS: Partial<Record<ShortcutId, StateCommand>> = {
  bold: toggleBold,
  italic: toggleItalic,
  strikethrough: toggleStrikethrough,
  "inline-code": toggleInlineCode,
  link: insertLink,
  image: insertImage,
  ...BLOCK_COMMANDS,
  find: openFind,
  undo,
  redo,
};

function writableEditor() {
  if (view() !== "document" || !isEditable(layoutMode())) return null;
  return editorApi();
}

export function editorCommands(): Command[] {
  return (Object.entries(EDITOR_COMMANDS) as [ShortcutId, StateCommand][]).map(([id, command]) =>
    shortcutCommand(
      id,
      () => writableEditor()?.runCommand(command) ?? false,
      () => writableEditor() !== null,
    ),
  );
}

export function appearanceCommands(): Command[] {
  const themes = [...BUILT_IN_THEMES, ...customThemes()];
  return [
    ...THEME_PREFERENCES.map((preference) => ({
      id: `appearance-${preference}`,
      label: `Appearance: ${THEME_LABELS[preference]}`,
      group: "Theme",
      run: () => setThemePreference(preference),
    })),
    ...themes.map((theme) => ({
      id: `color-theme-${theme.id}`,
      label: `Color theme: ${theme.name}`,
      group: "Theme",
      run: () => selectTheme(theme.id),
    })),
    ...DOCUMENT_FONTS.map((font) => ({
      id: `document-font-${font}`,
      label: `Document font: ${DOCUMENT_FONT_LABELS[font]}`,
      group: "Typography",
      run: () => setDocumentFont(font),
    })),
  ];
}

export const EXPORT_LABELS: Record<ExportFormat, string> = {
  markdown: "Export as Markdown",
  docx: "Export as Word document",
  pdf: "Export as PDF…",
};

function showingDocument(): boolean {
  return view() === "document" && hasDocuments() && activeDocumentId() !== "";
}

export function documentCommands(): Command[] {
  const exports = EXPORT_FORMATS.map((format) => ({
    id: `export-${format.id}`,
    label: EXPORT_LABELS[format.id],
    group: "Export",
    enabled: showingDocument,
    run: () => exportActiveDocument(format.id),
  }));
  if (!isOpenedFile(activeDocumentId())) return exports;
  const close: Command = {
    id: "close-document",
    label: "Close document",
    group: "File",
    enabled: showingDocument,
    run: () => closeOpenedFile(activeDocumentId()),
  };
  return [...exports, close];
}

export const BUILT_IN_COMMAND_SOURCES: readonly CommandSource[] = [
  editorCommands,
  documentCommands,
  appearanceCommands,
];

export function availableCommands(
  sources: readonly CommandSource[] = [...registered, ...BUILT_IN_COMMAND_SOURCES],
): Command[] {
  const seen = new Set<string>();
  const commands: Command[] = [];
  for (const source of sources) {
    for (const command of source()) {
      if (seen.has(command.id) || (command.enabled && !command.enabled())) continue;
      seen.add(command.id);
      commands.push(command);
    }
  }
  return commands;
}

export function resetCommandState(): void {
  registered.length = 0;
}
