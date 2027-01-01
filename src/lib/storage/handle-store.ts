import { isLibraryIdentity } from "./library-identity";

export interface FolderRecord {
  handle: FileSystemDirectoryHandle;
  active: boolean;
  id?: string;
}

export interface HandleStore {
  read(): Promise<FolderRecord | null>;
  write(record: FolderRecord): Promise<void>;
  clear(): Promise<void>;
}

export const HANDLE_DATABASE = "emdy";
export const HANDLE_STORE = "handles";
export const FOLDER_KEY = "library-folder";

export function isFolderRecord(value: unknown): value is FolderRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as { handle?: unknown; active?: unknown; id?: unknown };
  if (typeof record.active !== "boolean") return false;
  if (record.id !== undefined && !isLibraryIdentity(record.id)) return false;
  const handle = record.handle as { kind?: unknown; name?: unknown } | null | undefined;
  return (
    typeof handle === "object" &&
    handle !== null &&
    handle.kind === "directory" &&
    typeof handle.name === "string"
  );
}

function storedRecord(record: FolderRecord): FolderRecord {
  const { handle, active, id } = record;
  return id === undefined ? { handle, active } : { handle, active, id };
}

export function createIndexedDbHandleStore(
  factory: IDBFactory | undefined = globalThis.indexedDB,
): HandleStore {
  let database: Promise<IDBDatabase> | null = null;

  const open = (): Promise<IDBDatabase> => {
    if (!factory) return Promise.reject(new Error("This browser can’t remember a folder."));
    database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(HANDLE_DATABASE, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(HANDLE_STORE))
          request.result.createObjectStore(HANDLE_STORE);
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          database = null;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    }).catch((error: unknown) => {
      database = null;
      throw error;
    });
    return database;
  };

  const transact = async <T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const db = await open();
    const transaction = db.transaction(HANDLE_STORE, mode);
    const done = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () =>
        reject(transaction.error ?? new DOMException("The transaction was aborted.", "AbortError"));
    });
    const request = run(transaction.objectStore(HANDLE_STORE));
    await done;
    return request.result;
  };

  return {
    async read() {
      const value: unknown = await transact("readonly", (store) => store.get(FOLDER_KEY));
      return isFolderRecord(value) ? value : null;
    },
    async write(record) {
      await transact("readwrite", (store) => store.put(storedRecord(record), FOLDER_KEY));
    },
    async clear() {
      await transact("readwrite", (store) => store.delete(FOLDER_KEY));
    },
  };
}

export function createMemoryHandleStore(initial: FolderRecord | null = null): HandleStore {
  let record = initial;
  return {
    read: async () => record,
    async write(next) {
      record = storedRecord(next);
    },
    async clear() {
      record = null;
    },
  };
}

let current: HandleStore | null = null;

export function handleStore(): HandleStore {
  current ??= createIndexedDbHandleStore();
  return current;
}

export function useHandleStore(next: HandleStore): () => void {
  const previous = current;
  current = next;
  return () => {
    current = previous;
  };
}
