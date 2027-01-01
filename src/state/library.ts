import { createEffect, createSignal, flush, onCleanup, untrack } from "solid-js";
import { desktopBridge } from "~/lib/desktop/bridge";
import { downloadBlob, downloadText } from "~/lib/download";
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
import type { TrashItem } from "~/lib/storage/trash";
import {
  decodeMarkdown,
  importKind,
  libraryFilenames,
  mayHoldArchive,
  markdownDocuments,
  type MarkdownFile,
  ZIP_MIME_TYPE,
  zipFilename,
} from "~/lib/storage/markdown-files";
import {
  addDocuments,
  deleteDocument,
  documents,
  findDocument,
  loadDocuments,
  normalizeTitle,
  removeDocument,
  replaceDocument,
  reserveDocumentIds,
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
import { clearTagFilter } from "./tags";
import { forgetPosition, isPinned, pinDocument, unpinDocument } from "./workspace";

export type LibraryStatus =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "reconnect"; folder: string }
  | { kind: "error"; message: string; folder?: string };

export type DirectorySource = () => Promise<Directory | LibrarySource>;

export type ImportStatus =
  | ({ kind: "imported" } & ImportSummary)
  | { kind: "error"; message: string };

export const INVALID_ARCHIVE_MESSAGE = "This file isn’t an emdy export.";
export const UNSUPPORTED_FILES_MESSAGE =
  "Only Markdown files (.md, .markdown), zips of them, and emdy exports can be imported.";
export const UNREADABLE_ZIP_MESSAGE = "This zip file couldn’t be read.";

type ZipModule = typeof import("~/lib/storage/markdown-zip");

let zipModule: Promise<ZipModule> | null = null;

function loadZip(): Promise<ZipModule> {
  zipModule ??= import("~/lib/storage/markdown-zip").catch((error: unknown) => {
    zipModule = null;
    throw error;
  });
  return zipModule;
}

const [status, setStatus] = createSignal<LibraryStatus>({ kind: "loading" });
const [saveError, setSaveError] = createSignal<string | null>(null);
const [importOutcome, setImportOutcome] = createSignal<ImportStatus | null>(null);
const [folder, setFolder] = createSignal<string | null>(null);
let importSurface = 0;
const [trash, setTrash] = createSignal<TrashItem[]>([]);

export const librarySaveError = () => saveError() ?? openedFileError();
export const importStatus = importOutcome;
export const trashedDocuments = trash;
export const libraryFolderName = folder;

reserveDocumentIds(() => untrack(trash).map((item) => item.id));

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
const departing = new Map<string, DocumentRecord>();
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
      applyRefresh(
        result,
        new Set(opened.trash().map((item) => item.id)),
        opened.entries().map((entry) => entry.id),
      );
      flush();
      followRenamedFiles();
    },
    onTrash: (items) => {
      if (library === opened) setTrash(items);
    },
  });
  const loaded = await opened.load();
  const outside = await loadOpenedFiles(loaded.map((doc) => doc.id));
  const records = loadDocuments(
    [...loaded, ...outside],
    opened.trash().map((item) => item.id),
  );
  useLinkCatalog(opened);
  tracked = new Map(records.map((doc) => [doc.id, doc]));
  departing.clear();
  library = opened;
  setTrash(opened.trash());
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
  clearTagFilter();
  setTrash([]);
  tracked = new Map();
  departing.clear();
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

function applyRefresh(
  result: LibraryRefresh,
  trashed: ReadonlySet<string> = new Set(),
  order: readonly string[] = [],
): void {
  for (const id of result.removed) deleteDocument(id, { keepWorkspace: trashed.has(id) });
  for (const doc of result.updated)
    replaceDocument(doc.id, doc.title, doc.text, doc.modified, doc.icon ?? null);
  addDocuments(result.added, order);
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
      if (ownsDocument(id)) {
        closeOpenedFile(id);
        continue;
      }
      const last = departing.get(id);
      departing.delete(id);
      if (last) current.save(last);
      current.remove(id, { pinned: isPinned(id) });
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

export function trashDocument(id: string): DocumentRecord | null {
  if (ownsDocument(id)) {
    deleteDocument(id);
    return null;
  }
  flushEditors();
  const removed = removeDocument(id, { keepWorkspace: true });
  if (removed) departing.set(id, removed);
  return removed;
}

export type RestoreOutcome =
  | { kind: "restored"; id: string }
  | { kind: "missing" }
  | { kind: "failed" };

export async function restoreFromTrash(id: string): Promise<RestoreOutcome> {
  const current = library;
  if (!current || untrack(status).kind !== "ready") return { kind: "failed" };
  const item = current.trash().find((candidate) => candidate.id === id);
  try {
    const restored = await current.restore(id);
    if (!restored || library !== current) return { kind: "missing" };
    if (item?.pinned) pinDocument(restored.id);
    flush();
    return { kind: "restored", id: restored.id };
  } catch (error) {
    setSaveError(describe(error));
    return { kind: "failed" };
  }
}

export async function restoreDocument(id: string): Promise<string | null> {
  const outcome = await restoreFromTrash(id);
  return outcome.kind === "restored" ? outcome.id : null;
}

export async function purgeTrash(ids?: readonly string[]): Promise<string[]> {
  const current = library;
  if (!current || untrack(status).kind !== "ready") return [];
  try {
    const purged = await current.purge(ids);
    for (const id of purged) {
      if (findDocument(id)) continue;
      forgetPosition(id);
      unpinDocument(id);
    }
    return purged;
  } catch (error) {
    setSaveError(describe(error));
    return [];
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

export interface LibraryZip {
  name: string;
  bytes: Uint8Array;
}

export async function exportLibraryZip(now: () => number = Date.now): Promise<LibraryZip> {
  await flushLibrary();
  const current = library;
  const stamp = now();
  const sources = untrack(documents)
    .filter((doc) => !ownsDocument(doc.id))
    .map((doc) => {
      const entry = current?.entry(doc.id);
      return {
        title: doc.title,
        text: doc.text,
        file: entry?.file,
        modified: entry?.modified ?? doc.modified,
      };
    });
  const names = libraryFilenames(sources);
  const { zipMarkdownFiles } = await loadZip();
  const bytes = zipMarkdownFiles(
    sources.map((source, index) => ({
      name: names[index],
      text: source.text,
      modified: source.modified,
    })),
  );
  return { name: zipFilename(stamp), bytes };
}

export async function downloadLibraryZip(): Promise<void> {
  const { name, bytes } = await exportLibraryZip();
  downloadBlob(name, new Blob([bytes as BlobPart], { type: ZIP_MIME_TYPE }));
}

export interface ImportBatch {
  documents: ArchiveDocument[];
  ignored: number;
}

const fileName = (file: Blob) => (file instanceof File ? file.name : "");

export async function readImportFiles(
  files: readonly Blob[],
  now: number = Date.now(),
): Promise<ImportBatch> {
  const documents: ArchiveDocument[] = [];
  let ignored = 0;
  for (const file of files) {
    const name = fileName(file);
    const kind = importKind(name, file.type);
    if (kind === "markdown") {
      const text = decodeMarkdown(new Uint8Array(await file.arrayBuffer()));
      const modified = file instanceof File ? file.lastModified : undefined;
      documents.push(
        ...markdownDocuments(
          [{ name, text, modified }],
          now,
          documents.map((doc) => doc.id),
        ),
      );
    } else if (kind === "archive") {
      const archive = parseArchive(await file.text());
      if (!archive)
        throw new Error(
          files.length > 1 ? `“${name}” isn’t an emdy export.` : INVALID_ARCHIVE_MESSAGE,
        );
      documents.push(...archive.documents);
    } else if (kind === "zip") {
      const { unzipMarkdownFiles } = await loadZip();
      let entries: MarkdownFile[];
      try {
        entries = unzipMarkdownFiles(new Uint8Array(await file.arrayBuffer()));
      } catch {
        throw new Error(
          files.length > 1 ? `“${name}” couldn’t be read as a zip file.` : UNREADABLE_ZIP_MESSAGE,
        );
      }
      documents.push(
        ...markdownDocuments(
          entries,
          now,
          documents.map((doc) => doc.id),
        ),
      );
    } else {
      const archive = mayHoldArchive(file.type) ? parseArchive(await file.text()) : null;
      if (archive) documents.push(...archive.documents);
      else ignored++;
    }
  }
  if (files.length > 0 && ignored === files.length) throw new Error(UNSUPPORTED_FILES_MESSAGE);
  return { documents, ignored };
}

async function importDocuments(incoming: readonly ArchiveDocument[]): Promise<ImportSummary> {
  const current = library;
  if (!current || untrack(status).kind !== "ready")
    throw new Error("Your documents aren’t ready yet.");
  await current.flush();
  const result = await current.import(
    incoming.map((doc) => ({ ...doc, title: normalizeTitle(doc.title) })),
  );
  return { imported: result.imported, skipped: result.skipped };
}

export async function importLibraryText(raw: string): Promise<ImportSummary> {
  const archive = parseArchive(raw);
  if (!archive) throw new Error(INVALID_ARCHIVE_MESSAGE);
  return importDocuments(archive.documents);
}

export async function importLibraryFiles(files: readonly Blob[]): Promise<void> {
  if (files.length === 0) return;
  setImportOutcome(null);
  const surface = importSurface;
  const report = (outcome: ImportStatus) => {
    if (surface === importSurface) setImportOutcome(outcome);
  };
  try {
    const batch = await readImportFiles(files);
    const summary = await importDocuments(batch.documents);
    report({
      kind: "imported",
      ...summary,
      ...(batch.ignored > 0 ? { ignored: batch.ignored } : {}),
    });
  } catch (error) {
    report({ kind: "error", message: describe(error) });
  }
}

export function importLibraryFile(file: Blob): Promise<void> {
  return importLibraryFiles([file]);
}

export function dismissImportStatus(): void {
  setImportOutcome(null);
}

export function resetImportStatus(): void {
  importSurface++;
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
  setTrash([]);
  tracked = new Map();
  departing.clear();
  setStatus({ kind: "loading" });
}
