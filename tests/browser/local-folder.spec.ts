import type { Page } from "@playwright/test";
import { test, expect, seedLibrary, TEST_DOCUMENTS } from "./fixtures";
import { listFiles, readCatalog, readFile } from "./opfs";

const FOLDER = "Zanzibar ledger notes";
const BROWSER_FILES = TEST_DOCUMENTS.map((doc) => `${doc.title}.md`).sort();

async function stubFolderPicker(page: Page): Promise<void> {
  await page.addInitScript((folder) => {
    const picked = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: picked });

    const put = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, "put")!
      .value as IDBObjectStore["put"];
    IDBObjectStore.prototype.put = function (value, key) {
      const stored =
        value?.handle instanceof FileSystemDirectoryHandle
          ? { ...value, handle: { kind: "directory", name: value.handle.name, stubbed: true } }
          : value;
      return put.call(this, stored, key);
    };

    const get = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, "get")!
      .value as IDBObjectStore["get"];
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      const transaction = this.transaction;
      const complete = transaction.oncomplete;
      let value: unknown;
      let ready = Promise.resolve();
      request.addEventListener("success", () => {
        const raw = Reflect.get(IDBRequest.prototype, "result", request);
        value = raw;
        if (raw?.handle?.stubbed)
          ready = picked().then((handle) => {
            value = { ...raw, handle };
          });
      });
      Object.defineProperty(request, "result", { get: () => value });
      if (complete)
        transaction.oncomplete = (event) => ready.then(() => complete.call(transaction, event));
      return request;
    };
  }, FOLDER);
}

async function openStorageSettings(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  return page.getByRole("region", { name: "Storage", exact: true });
}

test("an opt-in folder library keeps documents as files in the chosen folder and survives reload", async ({
  page,
  requests,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await stubFolderPicker(page);
  await seedLibrary(page);
  await expect.poll(() => listFiles(page)).toEqual(BROWSER_FILES);

  const storage = await openStorageSettings(page);
  await expect(storage.getByTestId("storage-location")).toHaveText("This browser");
  await expect(storage.getByText(/keep your documents as \.md files in a folder/)).toBeVisible();
  await expect(
    storage.getByRole("checkbox", { name: "Copy my documents into the folder", exact: true }),
  ).not.toBeChecked();
  await storage
    .getByRole("button", { name: "Use a folder on this computer…", exact: true })
    .click();

  await expect(storage.getByTestId("storage-location")).toHaveText(FOLDER);
  await expect(page.getByTestId("library-name")).toHaveText(FOLDER);
  await expect(
    page.getByRole("button", { name: TEST_DOCUMENTS[0].title, exact: true }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "New document", exact: true }).click();
  await page
    .getByRole("button", { name: "Document title: Untitled. Click to rename", exact: true })
    .click();
  const titleField = page.getByRole("combobox", { name: "Document title", exact: true });
  await titleField.fill("Folder draft");
  await titleField.press("Enter");
  const editor = page.getByRole("textbox", { name: "Markdown editor", exact: true });
  await editor.fill("# Folder draft\n\nSaved into a folder on this computer.");
  await expect(page).toHaveURL(/#\/d\/folder-draft-[a-z0-9]{6}/);
  const draftUrl = page.url();

  await expect
    .poll(() => readFile(page, "Folder draft.md", FOLDER))
    .toBe("# Folder draft\n\nSaved into a folder on this computer.");
  await expect.poll(() => readCatalog(page, FOLDER)).toContain('"file": "Folder draft.md"');
  await expect.poll(() => listFiles(page, FOLDER)).toEqual(["Folder draft.md"]);
  expect(await readFile(page, "Folder draft.md")).toBeNull();
  expect(await listFiles(page)).toEqual(BROWSER_FILES);

  await page.reload();
  await expect(page).toHaveURL(draftUrl);
  await expect(page.getByTestId("library-name")).toHaveText(FOLDER);
  const sidebar = page.getByRole("list", { name: "Documents", exact: true });
  await expect(sidebar.getByRole("button", { name: "Folder draft", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(editor).toContainText("Saved into a folder on this computer.");
  await editor.press("ControlOrMeta+End");
  await page.keyboard.type(" Still editable.");
  await expect
    .poll(() => readFile(page, "Folder draft.md", FOLDER))
    .toBe("# Folder draft\n\nSaved into a folder on this computer. Still editable.");

  await page.evaluate(async (folder) => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle(folder);
    const handle = await directory.getFileHandle("Added outside.md", { create: true });
    const writable = await handle.createWritable();
    await writable.write("# Added outside\n\nWritten by another program.");
    await writable.close();
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, FOLDER);
  await expect(sidebar.getByRole("button", { name: "Added outside", exact: true })).toBeVisible();

  const settings = await openStorageSettings(page);
  await settings.getByRole("button", { name: "Use browser storage", exact: true }).click();
  await expect(settings.getByTestId("storage-location")).toHaveText("This browser");
  await expect(page.getByTestId("library-name")).toHaveText("emdy");
  for (const doc of TEST_DOCUMENTS)
    await expect(sidebar.getByRole("button", { name: doc.title, exact: true })).toBeVisible();
  await expect(sidebar.getByRole("button", { name: "Folder draft", exact: true })).toHaveCount(0);
  expect(await listFiles(page)).toEqual(BROWSER_FILES);
  expect(await listFiles(page, FOLDER)).toEqual(["Added outside.md", "Folder draft.md"]);

  await page.reload();
  await expect(page.getByTestId("library-name")).toHaveText("emdy");
  await expect(
    sidebar.getByRole("button", { name: TEST_DOCUMENTS[0].title, exact: true }),
  ).toBeVisible();

  const again = await openStorageSettings(page);
  await again.getByRole("button", { name: `Switch to ${FOLDER}`, exact: true }).click();
  await expect(page.getByTestId("library-name")).toHaveText(FOLDER);
  await expect(sidebar.getByRole("button", { name: "Folder draft", exact: true })).toBeVisible();

  const secrets = [FOLDER, "Folder draft", "Added outside"].map((value) => value.toLowerCase());
  const leaks = requests.filter((request) => {
    const line = decodeURIComponent(`${request.url} ${request.referer ?? ""}`).toLowerCase();
    return secrets.some((secret) => line.includes(secret));
  });
  expect(leaks, "no request line or Referer header may carry the folder or its documents").toEqual(
    [],
  );
  const navigations = requests.filter((request) => request.resourceType === "document");
  expect(new Set(navigations.map((request) => request.url))).toEqual(
    new Set([new URL("/", page.url()).href]),
  );
});

test("the browser library can be copied into a newly chosen folder", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await stubFolderPicker(page);
  await seedLibrary(page);

  const storage = await openStorageSettings(page);
  await storage
    .getByRole("checkbox", { name: "Copy my documents into the folder", exact: true })
    .check();
  await storage
    .getByRole("button", { name: "Use a folder on this computer…", exact: true })
    .click();

  await expect(page.getByTestId("library-name")).toHaveText(FOLDER);
  const sidebar = page.getByRole("list", { name: "Documents", exact: true });
  for (const doc of TEST_DOCUMENTS)
    await expect(sidebar.getByRole("button", { name: doc.title, exact: true })).toBeVisible();
  await expect.poll(() => listFiles(page, FOLDER)).toEqual(BROWSER_FILES);
  expect(await listFiles(page)).toEqual(BROWSER_FILES);
  const catalog = await readCatalog(page, FOLDER);
  for (const doc of TEST_DOCUMENTS) expect(catalog).toContain(`"id": "${doc.id}"`);
});

test("a folder that needs permission again offers to reconnect or use browser storage", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await stubFolderPicker(page);
  await seedLibrary(page);
  const storage = await openStorageSettings(page);
  await storage
    .getByRole("button", { name: "Use a folder on this computer…", exact: true })
    .click();
  await expect(page.getByTestId("library-name")).toHaveText(FOLDER);

  await page.addInitScript(() => {
    let asked = false;
    Object.defineProperty(FileSystemHandle.prototype, "queryPermission", {
      configurable: true,
      value: async () => (asked ? "granted" : "prompt"),
    });
    Object.defineProperty(FileSystemHandle.prototype, "requestPermission", {
      configurable: true,
      value: async () => {
        asked = true;
        return "granted";
      },
    });
  });
  await page.reload();

  const gate = page.getByTestId("library-gate");
  await expect(gate).toHaveAttribute("data-status", "reconnect");
  await expect(gate.getByRole("heading", { name: "Reconnect to your folder" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Markdown editor", exact: true })).toHaveCount(0);
  await gate.getByRole("button", { name: `Reconnect to ${FOLDER}`, exact: true }).click();
  await expect(page.getByTestId("library-name")).toHaveText(FOLDER);
  await expect(page.getByTestId("library-gate")).toHaveCount(0);

  await page.reload();
  await expect(gate).toHaveAttribute("data-status", "reconnect");
  await gate.getByRole("button", { name: "Use browser storage instead", exact: true }).click();
  await expect(page.getByTestId("library-name")).toHaveText("emdy");
  const sidebar = page.getByRole("list", { name: "Documents", exact: true });
  for (const doc of TEST_DOCUMENTS)
    await expect(sidebar.getByRole("button", { name: doc.title, exact: true })).toBeVisible();
});

test("an edit journaled by a folder library waits for that folder instead of landing in browser storage", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await stubFolderPicker(page);
  await seedLibrary(page);
  const storage = await openStorageSettings(page);
  await storage
    .getByRole("button", { name: "Use a folder on this computer…", exact: true })
    .click();
  await expect(page.getByTestId("library-name")).toHaveText(FOLDER);

  await page.getByRole("button", { name: "New document", exact: true }).click();
  await page
    .getByRole("button", { name: "Document title: Untitled. Click to rename", exact: true })
    .click();
  const titleField = page.getByRole("combobox", { name: "Document title", exact: true });
  await titleField.fill("Folder journal");
  await titleField.press("Enter");
  const editor = page.getByRole("textbox", { name: "Markdown editor", exact: true });
  await editor.fill("# Folder journal\n\nSaved in the folder.");
  await expect
    .poll(() => readFile(page, "Folder journal.md", FOLDER))
    .toBe("# Folder journal\n\nSaved in the folder.");
  const draftUrl = page.url();

  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
  await page.evaluate(() => {
    const original = Object.getOwnPropertyDescriptor(
      FileSystemFileHandle.prototype,
      "createWritable",
    )!.value as FileSystemFileHandle["createWritable"];
    FileSystemFileHandle.prototype.createWritable = function (options) {
      if (this.name === "Folder journal.md")
        return Promise.reject(new Error("Closed before the write finished"));
      return original.call(this, options);
    };
  });
  await editor.press("ControlOrMeta+End");
  await page.keyboard.type(" Journaled before closing.");
  await expect(editor).toContainText("Journaled before closing.");

  await page.addInitScript(() => {
    let asked = false;
    Object.defineProperty(FileSystemHandle.prototype, "queryPermission", {
      configurable: true,
      value: async () => (asked ? "granted" : "prompt"),
    });
    Object.defineProperty(FileSystemHandle.prototype, "requestPermission", {
      configurable: true,
      value: async () => {
        asked = true;
        return "granted";
      },
    });
  });
  await page.reload();
  await page.clock.resume();

  const pendingJournals = () =>
    page.evaluate(() =>
      Object.keys(localStorage)
        .filter((key) => key.startsWith("emdy:workspace:pending:"))
        .map((key) => localStorage.getItem(key) ?? ""),
    );
  const gate = page.getByTestId("library-gate");
  await expect(gate).toHaveAttribute("data-status", "reconnect");
  const journaled = await pendingJournals();
  expect(journaled.some((value) => value.includes("Journaled before closing."))).toBe(true);
  expect(await readFile(page, "Folder journal.md", FOLDER)).toBe(
    "# Folder journal\n\nSaved in the folder.",
  );

  await gate.getByRole("button", { name: "Use browser storage instead", exact: true }).click();
  await expect(page.getByTestId("library-name")).toHaveText("emdy");
  const sidebar = page.getByRole("list", { name: "Documents", exact: true });
  for (const doc of TEST_DOCUMENTS)
    await expect(sidebar.getByRole("button", { name: doc.title, exact: true })).toBeVisible();
  await expect(sidebar.getByRole("button", { name: "Folder journal", exact: true })).toHaveCount(0);
  expect(await listFiles(page)).toEqual(BROWSER_FILES);
  expect(await readCatalog(page)).not.toContain("Folder journal");
  expect(await pendingJournals()).toEqual(journaled);

  const settings = await openStorageSettings(page);
  await settings.getByRole("button", { name: `Switch to ${FOLDER}`, exact: true }).click();
  await expect(page.getByTestId("library-name")).toHaveText(FOLDER);
  await expect
    .poll(() => readFile(page, "Folder journal.md", FOLDER))
    .toBe("# Folder journal\n\nSaved in the folder. Journaled before closing.");
  await expect.poll(pendingJournals).toEqual([]);
  expect(await listFiles(page)).toEqual(BROWSER_FILES);

  await sidebar.getByRole("button", { name: "Folder journal", exact: true }).click();
  await expect(page).toHaveURL(draftUrl);
  await expect(editor).toContainText("Saved in the folder. Journaled before closing.");
  await editor.press("ControlOrMeta+End");
  await page.keyboard.type(" Still editable.");
  await expect
    .poll(() => readFile(page, "Folder journal.md", FOLDER))
    .toBe("# Folder journal\n\nSaved in the folder. Journaled before closing. Still editable.");
});
