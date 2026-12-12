import { createEffect, createSignal, flush, onCleanup, untrack } from "solid-js";
import { desktopBridge } from "~/lib/desktop/bridge";
import { downloadText } from "~/lib/download";
import {
  ARCHIVE_MIME_TYPE,
  archiveFilename,
  parseArchive,
  serializeArchive,
  type ArchiveDocument,
  type ImportSummary,
} from "~/lib/storage/archive";
import { openDesktopLibrary } from "~/lib/storage/desktop-directory";
import {
  createOriginPrivateDirectory,
  openFolderDirectory,
  type Directory,
} from "~/lib/storage/directory";
import { handleStore, type HandleStore } from "~/lib/storage/handle-store";
import { clearJournal, writeJournal } from "~/lib/storage/journal";
import { createLibrary, type Library, type LibraryRefresh } from "~/lib/storage/library";
import { librarySource, type LibrarySource } from "~/lib/storage/library-identity";
import {
  FolderAccessError,
  folderPickerSupported,
  openBrowserLibrary,
} from "~/lib/storage/library-source";
import {
  addDocuments,
  deleteDocument,
  documents,
  findDocument,
  loadDocuments,
  normalizeTitle,
  replaceDocument,
  type DocumentRecord,
} from "./document";
import { flushEditors } from "./editor-api";
import { followRenamedFiles, resetLinkState, useLinkCatalog } from "./links";
import {
  clearOpenedFileError,
  closeOpenedFile,
  flushOpenedFiles,
  loadOpenedFiles,
  openedFileError,
  ownsDocument,
  refreshOpenedFiles,
  resetOpenedFileState,
  saveOpenedFile,
} from "./opened-files";

export type LibraryStatus =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "reconnect"; folder: string }
  | { kind: "error"; message: string; folder?: string };

export type DirectorySource = () => Promise<Directory | LibrarySource>;

export type ImportStatus =
  | { kind: "imported"; imported: number; skipped: number }
  | { kind: "error"; message: string };

export const INVALID_ARCHIVE_MESSAGE = "This file isn’t an emdy export.";

const [status, setStatus] = createSignal<LibraryStatus>({ kind: "loading" });
const [saveError, setSaveError] = createSignal<string | null>(null);
const [importOutcome, setImportOutcome] = createSignal<ImportStatus | null>(null);
const [folder, setFolder] = createSignal<string | null>(null);

export const librarySaveError = () => saveError() ?? openedFileError();
export const importStatus = importOutcome;
export const libraryFolderName = folder;

export interface BrowserSourceOptions {
  store?: HandleStore;
  opfs?: () => Promise<Directory>;
  open?: (handle: FileSystemDirectoryHandle) => Promise<Directory>;
}

export async function defaultDirectorySource(
  host: object | undefined = globalThis,
  options: BrowserSourceOptions = {},
): Promise<LibrarySource> {
  const bridge = desktopBridge(host);
  if (bridge) return openDesktopLibrary(bridge);
  setFolder(null);
  const opened = await openBrowserLibrary({
    pickerSupported: folderPickerSupported(host),
    store: options.store ?? handleStore(),
    opfs: options.opfs ?? (() => createOriginPrivateDirectory()),
    open: options.open ?? ((handle) => openFolderDirectory(handle)),
    onFolder: (handle) => {
      sourceFolder = handle;
    },
  });
  setFolder(opened.folder);
  return { directory: opened.directory, identity: opened.identity };
}

let source: DirectorySource = () => defaultDirectorySource();
let library: Library | null = null;
let blockedFolder: FileSystemDirectoryHandle | null = null;
let sourceFolder: FileSystemDirectoryHandle | null = null;
let tracked = new Map<string, DocumentRecord>();
const readyListeners = new Set<() => void>();

export const libraryStatus = status;

export function blockedLibraryFolder(): FileSystemDirectoryHandle | null {
  return blockedFolder;
}

export function onLibraryReady(listener: () => void): () => void {
  readyListeners.add(listener);
  if (untrack(status).kind === "ready") listener();
  return () => {
    readyListeners.delete(listener);
  };
}

export function useLibraryDirectory(next: DirectorySource): () => void {
  const previous = source;
  source = next;
  return () => {
    source = previous;
  };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function open({ directory, identity }: LibrarySource): Promise<void> {
  await library?.flush();
  const opened = createLibrary(directory, {
    identity,
    recoverJournals: true,
    onError: (error) => {
      if (library === opened) setSaveError(describe(error));
    },
    onSaved: () => {
      if (library === opened) setSaveError(null);
    },
    onRefresh: (result) => {
      if (library !== opened) return;
      applyRefresh(result);
      flush();
      followRenamedFiles();
    },
  });
  const loaded = await opened.load();
  const outside = await loadOpenedFiles(loaded.map((doc) => doc.id));
  const records = loadDocuments([...loaded, ...outside]);
  useLinkCatalog(opened);
  tracked = new Map(records.map((doc) => [doc.id, doc]));
  library = opened;
  setSaveError(null);
  setStatus({ kind: "ready" });
  flush();
  for (const listener of readyListeners) listener();
}

export async function startLibrary(): Promise<void> {
  setStatus({ kind: "loading" });
  blockedFolder = null;
  sourceFolder = null;
  try {
    await open(librarySource(await source()));
  } catch (error) {
    const handle = error instanceof FolderAccessError ? error.handle : sourceFolder;
    if (!handle) {
      setStatus({ kind: "error", message: describe(error) });
      return;
    }
    blockedFolder = handle;
    setFolder(handle.name);
    setStatus(
      error instanceof FolderAccessError && error.problem === "prompt"
        ? { kind: "reconnect", folder: handle.name }
        : { kind: "error", message: describe(error), folder: handle.name },
    );
  }
}

export async function reopenLibrary(): Promise<void> {
  library = null;
  resetLinkState();
  resetOpenedFileState();
  tracked = new Map();
  await startLibrary();
}

export async function flushLibrary(): Promise<void> {
  flushEditors();
  flush();
  const current = library;
  if (!current) return flushOpenedFiles();
  writeJournal(current.dirtyDocuments(), current.identity);
  try {
    await current.flush();
  } finally {
    await flushOpenedFiles();
  }
  if (library === current && !current.pending()) clearJournal();
}

export async function refreshLibrary(): Promise<void> {
  const current = library;
  if (!current || untrack(status).kind !== "ready") return;
  flushEditors();
  flush();
  await current.refresh((id) => findDocument(id)?.text);
}

export async function syncLibrary(): Promise<void> {
  try {
    await refreshLibrary();
  } catch (error) {
    setSaveError(describe(error));
  }
  await syncOpenedFiles();
}

export async function syncOpenedFiles(): Promise<void> {
  if (untrack(status).kind !== "ready") return;
  try {
    await refreshOpenedFiles();
  } catch (error) {
    setSaveError(describe(error));
  }
}

function applyRefresh(result: LibraryRefresh): void {
  for (const id of result.removed) deleteDocument(id);
  for (const doc of result.updated)
    replaceDocument(doc.id, doc.title, doc.text, doc.modified, doc.icon ?? null);
  addDocuments(result.added);
}

export interface TrackingWindow {
  document: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
  addEventListener: Window["addEventListener"];
  removeEventListener: Window["removeEventListener"];
}

export function trackLibrary(win: TrackingWindow = window): void {
  createEffect(documents, (list) => {
    const current = library;
    if (!current) return;
    const previous = tracked;
    const next = new Map<string, DocumentRecord>();
    for (const doc of list) {
      next.set(doc.id, doc);
      if (previous.get(doc.id) === doc) continue;
      if (ownsDocument(doc.id)) saveOpenedFile(doc);
      else current.save(doc);
    }
    for (const id of previous.keys()) {
      if (next.has(id)) continue;
      if (ownsDocument(id)) closeOpenedFile(id);
      else current.remove(id);
    }
    tracked = next;
  });

  const onVisibility = () => {
    if (win.document.visibilityState === "hidden") void retryLibrarySave();
    else void syncLibrary();
  };
  const onPageHide = () => void retryLibrarySave();
  const onFocus = () => {
    if (untrack(folder)) void syncLibrary();
  };
  win.document.addEventListener("visibilitychange", onVisibility);
  win.addEventListener("pagehide", onPageHide);
  win.addEventListener("focus", onFocus);
  onCleanup(() => {
    win.document.removeEventListener("visibilitychange", onVisibility);
    win.removeEventListener("pagehide", onPageHide);
    win.removeEventListener("focus", onFocus);
  });
}

export async function retryLibrarySave(): Promise<boolean> {
  try {
    await flushLibrary();
    setSaveError(null);
    clearOpenedFileError();
    return true;
  } catch (error) {
    setSaveError(describe(error));
    return false;
  }
}

export function currentLibrary(): Library | null {
  return library;
}

export interface LibraryExport {
  name: string;
  text: string;
}

export async function exportLibrary(now: () => number = Date.now): Promise<LibraryExport> {
  await flushLibrary();
  const current = library;
  const stamp = now();
  const archived: ArchiveDocument[] = untrack(documents)
    .filter((doc) => !ownsDocument(doc.id))
    .map((doc) => {
      const entry = current?.entry(doc.id);
      return {
        id: doc.id,
        title: doc.title,
        text: doc.text,
        created: entry?.created ?? doc.modified,
        modified: entry?.modified ?? doc.modified,
        ...(doc.icon ? { icon: doc.icon } : {}),
      };
    });
  return { name: archiveFilename(stamp), text: serializeArchive(archived, stamp) };
}

export async function downloadLibrary(): Promise<void> {
  const { name, text } = await exportLibrary();
  downloadText(name, text, ARCHIVE_MIME_TYPE);
}

export async function importLibraryText(raw: string): Promise<ImportSummary> {
  const archive = parseArchive(raw);
  if (!archive) throw new Error(INVALID_ARCHIVE_MESSAGE);
  const current = library;
  if (!current || untrack(status).kind !== "ready")
    throw new Error("Your documents aren’t ready yet.");
  await current.flush();
  const result = await current.import(
    archive.documents.map((doc) => ({ ...doc, title: normalizeTitle(doc.title) })),
  );
  return { imported: result.imported, skipped: result.skipped };
}

export async function importLibraryFile(file: Blob): Promise<void> {
  setImportOutcome(null);
  try {
    const summary = await importLibraryText(await file.text());
    setImportOutcome({ kind: "imported", ...summary });
  } catch (error) {
    setImportOutcome({ kind: "error", message: describe(error) });
  }
}

export function dismissImportStatus(): void {
  setImportOutcome(null);
}

export function resetLibraryState(): void {
  library = null;
  resetLinkState();
  resetOpenedFileState();
  setSaveError(null);
  setImportOutcome(null);
  setFolder(null);
  blockedFolder = null;
  sourceFolder = null;
  tracked = new Map();
  setStatus({ kind: "loading" });
}
