import { createSignal, untrack } from "solid-js";
import { desktopBridge } from "~/lib/desktop/bridge";
import { ARCHIVE_MIME_TYPE } from "~/lib/storage/archive";
import { folderPermission, sameFolder } from "~/lib/storage/directory";
import { handleStore, type FolderRecord, type HandleStore } from "~/lib/storage/handle-store";
import { folderPickerSupported, type PickerHost } from "~/lib/storage/library-source";
import {
  blockedLibraryFolder,
  exportLibrary,
  importLibraryFile,
  libraryFolderName,
  libraryStatus,
  reopenLibrary,
  retryLibrarySave,
} from "./library";

const [remembered, setRemembered] = createSignal<FolderRecord | null>(null);
const [problem, setProblem] = createSignal<string | null>(null);

export const rememberedFolder = remembered;
export const folderError = problem;

export const UNSAVED_SWITCH_MESSAGE =
  "Your latest changes couldn’t be saved, so your documents stayed where they are.";

export function folderModeAvailable(host: object | undefined = globalThis): boolean {
  return !desktopBridge(host) && folderPickerSupported(host);
}

function describe(error: unknown): string {
  return error instanceof Error || error instanceof DOMException ? error.message : String(error);
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function refused(folder: string): string {
  return `Your browser didn’t allow emdy to open “${folder}”.`;
}

export function clearFolderError(): void {
  setProblem(null);
}

export async function loadRememberedFolder(store: HandleStore = handleStore()): Promise<void> {
  try {
    const record = await store.read();
    setRemembered(() => record);
  } catch {
    setRemembered(null);
  }
}

async function activate(record: FolderRecord, store: HandleStore): Promise<boolean> {
  if (!(await retryLibrarySave())) {
    setProblem(UNSAVED_SWITCH_MESSAGE);
    return false;
  }
  try {
    await store.write(record);
  } catch (error) {
    setProblem(`Couldn’t remember the folder. ${describe(error)}`);
    return false;
  }
  setRemembered(() => record);
  await reopenLibrary();
  return true;
}

export interface ChooseFolderOptions {
  copy?: boolean;
  host?: PickerHost;
  store?: HandleStore;
}

async function folderId(handle: FileSystemDirectoryHandle, store: HandleStore): Promise<string> {
  const previous = await store.read().catch(() => null);
  return previous?.id && (await sameFolder(previous.handle, handle))
    ? previous.id
    : crypto.randomUUID();
}

export async function chooseBrowserFolder(options: ChooseFolderOptions = {}): Promise<boolean> {
  const host = options.host ?? (globalThis as PickerHost);
  const store = options.store ?? handleStore();
  setProblem(null);
  if (typeof host.showDirectoryPicker !== "function") return false;
  let handle: FileSystemDirectoryHandle;
  try {
    handle = await host.showDirectoryPicker({ id: "emdy-library", mode: "readwrite" });
  } catch (error) {
    if (!isAbort(error)) setProblem(describe(error));
    return false;
  }
  if ((await folderPermission(handle, true)) !== "granted") {
    setProblem(refused(handle.name));
    return false;
  }
  const copy =
    options.copy === true &&
    untrack(libraryStatus).kind === "ready" &&
    untrack(libraryFolderName) === null;
  if (copy && !(await retryLibrarySave())) {
    setProblem(UNSAVED_SWITCH_MESSAGE);
    return false;
  }
  const archive = copy ? await exportLibrary() : null;
  if (!(await activate({ handle, active: true, id: await folderId(handle, store) }, store)))
    return false;
  if (archive && untrack(libraryStatus).kind === "ready")
    await importLibraryFile(new File([archive.text], archive.name, { type: ARCHIVE_MIME_TYPE }));
  return true;
}

export async function reconnectBrowserFolder(): Promise<boolean> {
  const handle = blockedLibraryFolder();
  setProblem(null);
  if (!handle) return false;
  if ((await folderPermission(handle, true)) !== "granted") {
    setProblem(refused(handle.name));
    return false;
  }
  await reopenLibrary();
  return true;
}

export async function reopenRememberedFolder(store: HandleStore = handleStore()): Promise<boolean> {
  const record = untrack(remembered);
  setProblem(null);
  if (!record) return false;
  if ((await folderPermission(record.handle, true)) !== "granted") {
    setProblem(refused(record.handle.name));
    return false;
  }
  return activate({ ...record, active: true }, store);
}

export async function switchToBrowserStorage(store: HandleStore = handleStore()): Promise<boolean> {
  setProblem(null);
  if (!(await retryLibrarySave())) {
    setProblem(UNSAVED_SWITCH_MESSAGE);
    return false;
  }
  try {
    const record = await store.read();
    if (record) {
      const next = { ...record, active: false };
      await store.write(next);
      setRemembered(() => next);
    }
  } catch (error) {
    setProblem(`Couldn’t switch to browser storage. ${describe(error)}`);
    return false;
  }
  await reopenLibrary();
  return true;
}

export function resetLibraryFolderState(): void {
  setRemembered(null);
  setProblem(null);
}
