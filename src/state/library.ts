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
import { createDesktopDirectory } from "~/lib/storage/desktop-directory";
import { createOriginPrivateDirectory, type Directory } from "~/lib/storage/directory";
import { clearJournal, writeJournal } from "~/lib/storage/journal";
import { createLibrary, type Library, type LibraryRefresh } from "~/lib/storage/library";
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
  | { kind: "error"; message: string };

export type DirectorySource = () => Promise<Directory>;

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
let importSurface = 0;

export const librarySaveError = () => saveError() ?? openedFileError();
export const importStatus = importOutcome;

export function defaultDirectorySource(host: object | undefined = globalThis): Promise<Directory> {
  const bridge = desktopBridge(host);
  return bridge ? createDesktopDirectory(bridge) : createOriginPrivateDirectory();
}

let source: DirectorySource = () => defaultDirectorySource();
let library: Library | null = null;
let tracked = new Map<string, DocumentRecord>();
const readyListeners = new Set<() => void>();

export const libraryStatus = status;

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

async function open(directory: Directory): Promise<void> {
  await library?.flush();
  const opened = createLibrary(directory, {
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
  try {
    await open(await source());
  } catch (error) {
    setStatus({ kind: "error", message: describe(error) });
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
  writeJournal(current.dirtyDocuments());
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
  win.document.addEventListener("visibilitychange", onVisibility);
  win.addEventListener("pagehide", onPageHide);
  onCleanup(() => {
    win.document.removeEventListener("visibilitychange", onVisibility);
    win.removeEventListener("pagehide", onPageHide);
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
  tracked = new Map();
  setStatus({ kind: "loading" });
}
