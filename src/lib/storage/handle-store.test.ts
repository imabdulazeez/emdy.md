import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vite-plus/test";
import {
  createIndexedDbHandleStore,
  createMemoryHandleStore,
  FOLDER_KEY,
  HANDLE_DATABASE,
  HANDLE_STORE,
  handleStore,
  isFolderRecord,
  useHandleStore,
} from "./handle-store";

function folder(name: string): FileSystemDirectoryHandle {
  return { kind: "directory", name } as FileSystemDirectoryHandle;
}

async function putRaw(factory: IDBFactory, value: unknown): Promise<void> {
  const request = factory.open(HANDLE_DATABASE, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(HANDLE_STORE);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(HANDLE_STORE, "readwrite");
    transaction.objectStore(HANDLE_STORE).put(value, FOLDER_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  db.close();
}

describe("isFolderRecord", () => {
  it("accepts a directory handle with an active flag", () => {
    expect(isFolderRecord({ handle: folder("Notes"), active: true })).toBe(true);
    expect(isFolderRecord({ handle: folder("Notes"), active: false })).toBe(true);
  });

  it("accepts a stable library id and a record saved before ids existed", () => {
    expect(isFolderRecord({ handle: folder("Notes"), active: true, id: "f1" })).toBe(true);
    expect(isFolderRecord({ handle: folder("Notes"), active: true, id: "" })).toBe(false);
    expect(isFolderRecord({ handle: folder("Notes"), active: true, id: 4 })).toBe(false);
  });

  it("rejects anything else", () => {
    expect(isFolderRecord(null)).toBe(false);
    expect(isFolderRecord("Notes")).toBe(false);
    expect(isFolderRecord({ handle: folder("Notes") })).toBe(false);
    expect(isFolderRecord({ handle: null, active: true })).toBe(false);
    expect(isFolderRecord({ handle: { kind: "file", name: "a.md" }, active: true })).toBe(false);
    expect(isFolderRecord({ handle: { kind: "directory" }, active: true })).toBe(false);
  });
});

describe("indexedDB handle store", () => {
  it("reads nothing before a folder is chosen", async () => {
    expect(await createIndexedDbHandleStore(new IDBFactory()).read()).toBeNull();
  });

  it("keeps the folder handle and whether it is active across store instances", async () => {
    const factory = new IDBFactory();
    await createIndexedDbHandleStore(factory).write({ handle: folder("Notes"), active: true });
    const reopened = createIndexedDbHandleStore(factory);
    expect(await reopened.read()).toEqual({ handle: folder("Notes"), active: true });
    await reopened.write({ handle: folder("Notes"), active: false });
    expect(await createIndexedDbHandleStore(factory).read()).toEqual({
      handle: folder("Notes"),
      active: false,
    });
  });

  it("keeps the folder's library id", async () => {
    const factory = new IDBFactory();
    await createIndexedDbHandleStore(factory).write({
      handle: folder("Notes"),
      active: true,
      id: "f1",
    });
    expect(await createIndexedDbHandleStore(factory).read()).toEqual({
      handle: folder("Notes"),
      active: true,
      id: "f1",
    });
  });

  it("forgets the folder when cleared", async () => {
    const factory = new IDBFactory();
    const store = createIndexedDbHandleStore(factory);
    await store.write({ handle: folder("Notes"), active: true });
    await store.clear();
    expect(await store.read()).toBeNull();
  });

  it("ignores a stored value of the wrong shape", async () => {
    const factory = new IDBFactory();
    await putRaw(factory, { handle: "Notes", active: true });
    expect(await createIndexedDbHandleStore(factory).read()).toBeNull();
  });

  it("rejects when the browser has no indexedDB", async () => {
    const store = createIndexedDbHandleStore(undefined);
    await expect(store.read()).rejects.toThrow("This browser can’t remember a folder.");
    await expect(store.write({ handle: folder("Notes"), active: true })).rejects.toThrow();
  });

  it("reports a database that cannot be opened and tries again later", async () => {
    const factory = new IDBFactory();
    let failures = 1;
    const flaky = {
      open: (name: string, version?: number) => {
        if (failures-- > 0) throw new DOMException("blocked", "SecurityError");
        return factory.open(name, version);
      },
    } as IDBFactory;
    const store = createIndexedDbHandleStore(flaky);
    await expect(store.read()).rejects.toThrow("blocked");
    expect(await store.read()).toBeNull();
  });
});

describe("memory handle store", () => {
  it("holds one record until cleared", async () => {
    const store = createMemoryHandleStore();
    expect(await store.read()).toBeNull();
    await store.write({ handle: folder("Notes"), active: true });
    expect(await store.read()).toEqual({ handle: folder("Notes"), active: true });
    await store.write({ handle: folder("Notes"), active: false, id: "f1" });
    expect(await store.read()).toEqual({ handle: folder("Notes"), active: false, id: "f1" });
    await store.clear();
    expect(await store.read()).toBeNull();
  });

  it("starts from an initial record", async () => {
    const store = createMemoryHandleStore({ handle: folder("Notes"), active: false });
    expect((await store.read())?.handle.name).toBe("Notes");
  });
});

describe("handleStore", () => {
  it("swaps in a store for tests and restores the previous one", () => {
    const original = handleStore();
    const memory = createMemoryHandleStore();
    const restore = useHandleStore(memory);
    expect(handleStore()).toBe(memory);
    restore();
    expect(handleStore()).toBe(original);
  });
});
