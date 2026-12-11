import { test, expect, readLibraryFile, seedLibrary, TEST_DOCUMENTS } from "./fixtures";

const rootOf = (url: string) => new URL("/", url).href;

test("Markdown files chosen in the file picker become documents that survive a reload", async ({
  page,
  requests,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedLibrary(page, TEST_DOCUMENTS.slice(0, 1));
  const list = page.getByRole("list", { name: "Documents", exact: true });
  const settings = page.getByTestId("settings-page");
  const editor = page.getByRole("textbox", { name: "Markdown editor", exact: true });

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await settings.getByLabel("Import documents file").setInputFiles([
    {
      name: "Garden plan.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("\uFEFF# Garden plan\n\nTomatoes by the fence."),
    },
    {
      name: "Café notes ☕.markdown",
      mimeType: "text/markdown",
      buffer: Buffer.from("Flat white, no sugar."),
    },
  ]);
  await expect(settings.getByRole("status")).toHaveText("Imported 2 documents.");
  await expect(list.getByRole("button", { name: "Garden plan", exact: true })).toBeVisible();
  await expect(list.getByRole("button", { name: "Café notes ☕", exact: true })).toBeVisible();
  await expect
    .poll(() => readLibraryFile(page, "Garden plan.md"))
    .toBe("# Garden plan\n\nTomatoes by the fence.");
  await expect.poll(() => readLibraryFile(page, "Café notes ☕.md")).toBe("Flat white, no sugar.");

  await page.reload();
  await list.getByRole("button", { name: "Garden plan", exact: true }).click();
  await expect(editor).toContainText("Tomatoes by the fence.");
  await list.getByRole("button", { name: "Café notes ☕", exact: true }).click();
  await expect(editor).toContainText("Flat white, no sugar.");
  await editor.press("ControlOrMeta+End");
  await page.keyboard.type(" Oat milk.");
  await expect
    .poll(() => readLibraryFile(page, "Café notes ☕.md"))
    .toBe("Flat white, no sugar. Oat milk.");

  const leaks = requests.filter((request) =>
    ["Garden", "Tomatoes", "Caf"].some(
      (word) => request.url.includes(word) || (request.referer ?? "").includes(word),
    ),
  );
  expect(leaks).toEqual([]);
  const navigations = requests.filter((request) => request.resourceType === "document");
  expect(new Set(navigations.map((request) => request.url))).toEqual(new Set([rootOf(page.url())]));
});

test("a Markdown file dropped on the editor is imported instead of pasted, with an overlay during the drag", async ({
  page,
  requests,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedLibrary(page, TEST_DOCUMENTS.slice(0, 1));
  const list = page.getByRole("list", { name: "Documents", exact: true });
  const editor = page.getByRole("textbox", { name: "Markdown editor", exact: true });
  const overlay = page.getByTestId("file-drop-overlay");
  await expect(editor).toContainText("# Welcome to emdy");

  const files = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(["# Dropped draft\n\nWritten somewhere else."], "Dropped draft.md", {
        type: "text/markdown",
      }),
    );
    transfer.items.add(new File(["pixels"], "photo.png", { type: "image/png" }));
    return transfer;
  });
  await editor.dispatchEvent("dragenter", { dataTransfer: files });
  await editor.dispatchEvent("dragover", { dataTransfer: files });
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText("Drop to import");
  await editor.dispatchEvent("drop", { dataTransfer: files });
  await expect(overlay).toHaveCount(0);

  await expect(page.getByTestId("import-status")).toHaveText(
    "Imported 1 document. Ignored 1 file that isn’t Markdown.",
  );
  await expect(list.getByRole("button", { name: "Dropped draft", exact: true })).toBeVisible();
  await expect(editor).not.toContainText("Written somewhere else.");
  await expect
    .poll(() => readLibraryFile(page, "Dropped draft.md"))
    .toBe("# Dropped draft\n\nWritten somewhere else.");
  await expect.poll(() => readLibraryFile(page, "photo.png")).toBeNull();
  await expect.poll(() => readLibraryFile(page, "Welcome to emdy.md")).toBe(TEST_DOCUMENTS[0].text);

  const text = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", "Dragged words");
    return transfer;
  });
  const box = (await editor.boundingBox())!;
  const point = { clientX: box.x + 40, clientY: box.y + 20 };
  await editor.dispatchEvent("dragenter", { dataTransfer: text, ...point });
  await editor.dispatchEvent("dragover", { dataTransfer: text, ...point });
  await expect(overlay).toHaveCount(0);
  await editor.dispatchEvent("drop", { dataTransfer: text, ...point });
  await expect(editor).toContainText("Dragged words");

  await page.reload();
  await list.getByRole("button", { name: "Dropped draft", exact: true }).click();
  await expect(editor).toContainText("Written somewhere else.");
  const navigations = requests.filter((request) => request.resourceType === "document");
  expect(new Set(navigations.map((request) => request.url))).toEqual(new Set([rootOf(page.url())]));
});

test("a file that is neither Markdown nor an export is refused when dropped", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedLibrary(page, TEST_DOCUMENTS.slice(0, 1));
  const list = page.getByRole("list", { name: "Documents", exact: true });
  const files = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["pixels"], "photo.png", { type: "image/png" }));
    return transfer;
  });
  const sheet = page.getByTestId("document-sheet");
  await sheet.dispatchEvent("dragenter", { dataTransfer: files });
  await sheet.dispatchEvent("drop", { dataTransfer: files });
  await expect(page.getByTestId("import-status")).toHaveText(
    "Couldn’t import documents. Only Markdown files (.md, .markdown) and emdy exports can be imported.",
  );
  await expect(list.locator("[data-sidebar=menu-button]")).toHaveCount(1);
});
