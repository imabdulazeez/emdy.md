import type { Page } from "@playwright/test";

export async function readFile(page: Page, name: string, folder?: string): Promise<string | null> {
  return page.evaluate(
    async ([fileName, folderName]) => {
      const root = await navigator.storage.getDirectory();
      try {
        const directory = folderName ? await root.getDirectoryHandle(folderName) : root;
        const handle = await directory.getFileHandle(fileName);
        return await (await handle.getFile()).text();
      } catch {
        return null;
      }
    },
    [name, folder] as const,
  );
}

export async function listFiles(page: Page, folder?: string): Promise<string[]> {
  return page.evaluate(async (folderName) => {
    const root = await navigator.storage.getDirectory();
    const names: string[] = [];
    let directory: FileSystemDirectoryHandle;
    try {
      directory = folderName ? await root.getDirectoryHandle(folderName) : root;
    } catch {
      return names;
    }
    for await (const [name, entry] of directory.entries())
      if (entry.kind === "file") names.push(name);
    return names.sort();
  }, folder);
}

export async function readCatalog(page: Page, folder?: string): Promise<string | null> {
  return page.evaluate(async (folderName) => {
    const root = await navigator.storage.getDirectory();
    try {
      const directory = folderName ? await root.getDirectoryHandle(folderName) : root;
      const dir = await directory.getDirectoryHandle(".emdy");
      const handle = await dir.getFileHandle("index.json");
      return await (await handle.getFile()).text();
    } catch {
      return null;
    }
  }, folder);
}

export async function readTrashFile(page: Page, name: string): Promise<string | null> {
  return page.evaluate(async (fileName) => {
    const root = await navigator.storage.getDirectory();
    try {
      const metadata = await root.getDirectoryHandle(".emdy");
      const trash = await metadata.getDirectoryHandle("trash");
      const handle = await trash.getFileHandle(fileName);
      return await (await handle.getFile()).text();
    } catch {
      return null;
    }
  }, name);
}
