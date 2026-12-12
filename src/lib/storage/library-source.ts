import {
  folderPermission,
  isNotFoundError,
  openFolderDirectory,
  type Directory,
} from "./directory";
import type { FolderRecord, HandleStore } from "./handle-store";
import { BROWSER_LIBRARY, folderLibraryIdentity } from "./library-identity";

export type FolderProblem = "prompt" | "denied" | "missing";

export class FolderAccessError extends Error {
  readonly folder: string;
  readonly problem: FolderProblem;
  readonly handle: FileSystemDirectoryHandle;

  constructor(handle: FileSystemDirectoryHandle, problem: FolderProblem) {
    super(folderProblemMessage(handle.name, problem));
    this.name = "FolderAccessError";
    this.folder = handle.name;
    this.problem = problem;
    this.handle = handle;
  }
}

export function folderProblemMessage(folder: string, problem: FolderProblem): string {
  if (problem === "prompt") return `Your browser needs your permission to open “${folder}” again.`;
  if (problem === "denied")
    return `Your browser blocked access to “${folder}”. Allow it in this site’s settings, or choose the folder again.`;
  return `The folder “${folder}” can’t be found. It may have been moved, renamed, or deleted.`;
}

export interface PickerHost {
  showDirectoryPicker?: (options?: DirectoryPickerOptions) => Promise<FileSystemDirectoryHandle>;
}

export function folderPickerSupported(host: object | undefined = globalThis): boolean {
  return typeof (host as PickerHost | undefined)?.showDirectoryPicker === "function";
}

export interface BrowserLibraryOptions {
  pickerSupported: boolean;
  store: HandleStore;
  opfs: () => Promise<Directory>;
  open?: (handle: FileSystemDirectoryHandle) => Promise<Directory>;
  onFolder?: (handle: FileSystemDirectoryHandle) => void;
}

export interface BrowserLibrary {
  directory: Directory;
  folder: string | null;
  identity: string;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function folderId(store: HandleStore, record: FolderRecord): Promise<string> {
  if (record.id) return record.id;
  const id = crypto.randomUUID();
  try {
    await store.write({ ...record, id });
  } catch (error) {
    throw new Error(`Couldn’t remember which folder holds your documents. ${describe(error)}`);
  }
  return id;
}

export async function openBrowserLibrary(options: BrowserLibraryOptions): Promise<BrowserLibrary> {
  const browser = async (): Promise<BrowserLibrary> => ({
    directory: await options.opfs(),
    folder: null,
    identity: BROWSER_LIBRARY,
  });
  if (!options.pickerSupported) return browser();
  let record;
  try {
    record = await options.store.read();
  } catch (error) {
    throw new Error(`Couldn’t check which folder holds your documents. ${describe(error)}`);
  }
  if (!record?.active) return browser();
  const { handle } = record;
  options.onFolder?.(handle);
  const open = options.open ?? ((target: FileSystemDirectoryHandle) => openFolderDirectory(target));
  let permission: PermissionState;
  try {
    permission = await folderPermission(handle);
  } catch (error) {
    if (isNotFoundError(error)) throw new FolderAccessError(handle, "missing");
    throw error;
  }
  if (permission !== "granted")
    throw new FolderAccessError(handle, permission === "prompt" ? "prompt" : "denied");
  let directory: Directory;
  try {
    directory = await open(handle);
  } catch (error) {
    if (isNotFoundError(error)) throw new FolderAccessError(handle, "missing");
    throw error;
  }
  const id = await folderId(options.store, record);
  return { directory, folder: handle.name, identity: folderLibraryIdentity(id) };
}
