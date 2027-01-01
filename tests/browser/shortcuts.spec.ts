import { test, expect, seedLibrary } from "./fixtures";
import { readFile } from "./opfs";

test("global shortcuts act from inside the editor without typing into the document", async ({
  page,
}) => {
  await seedLibrary(page);
  const editor = page.getByRole("textbox", { name: "Markdown editor", exact: true });
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  const toolbar = page.getByRole("banner", { name: "Toolbar" });
  await expect(editor).toContainText("# Welcome to emdy");
  await editor.press("ControlOrMeta+Home");
  const original = await editor.innerText();

  const sidebarWidth = (await sidebar.boundingBox())!.width;
  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(sidebar).toBeHidden();
  await expect(editor).toBeFocused();
  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(sidebar).toBeVisible();
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBe(sidebarWidth);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText(original, { useInnerText: true });

  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(sidebar).toBeHidden();
  await page.keyboard.press("ControlOrMeta+P");
  await expect(sidebar).toBeVisible();
  await expect(
    sidebar.getByRole("searchbox", { name: "Search documents", exact: true }),
  ).toBeFocused();

  await editor.focus();
  await page.keyboard.press("ControlOrMeta+Shift+F");
  await expect(page.getByRole("button", { name: "Exit focus mode", exact: true })).toBeVisible();
  await expect(toolbar).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Exit focus mode", exact: true })).toHaveCount(0);
  await expect(toolbar).toBeVisible();

  await editor.focus();
  await page.keyboard.press("ControlOrMeta+P");
  const search = sidebar.getByRole("searchbox", { name: "Search documents", exact: true });
  await expect(search).toBeFocused();

  await sidebar
    .getByRole("button", { name: "Reading list", exact: true })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Change icon…", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Document icon", exact: true });
  await expect(picker).toBeVisible();
  await page.keyboard.press("ControlOrMeta+P");
  await expect(picker).toHaveCount(0);
  await expect(search).toBeFocused();

  await editor.focus();
  await page.keyboard.press("ControlOrMeta+Slash");
  const panel = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(panel).toBeVisible();
  await expect(panel.getByText("Open context menu", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(editor).toBeFocused();

  await page.keyboard.press("ControlOrMeta+Alt+KeyP");
  const palette = page.getByRole("dialog", { name: "Command palette", exact: true });
  await expect(palette).toBeVisible();
  await expect(palette.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+Alt+KeyP");
  await expect(palette).toHaveCount(0);
  await expect(editor).toBeFocused();
  await page.keyboard.press("ControlOrMeta+Alt+KeyP");
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  await expect(editor).toBeFocused();

  await expect(editor).toHaveText(original, { useInnerText: true });

  const rows = sidebar.locator("[data-document-row]");
  const count = await rows.count();
  const before = page.url();
  await editor.focus();
  await page.keyboard.press("ControlOrMeta+Alt+KeyN");
  await expect(rows).toHaveCount(count + 1);
  await expect(page).not.toHaveURL(before);
  await expect(editor).toBeFocused();
  await page.keyboard.type("Fresh page");
  await expect(editor).toContainText("Fresh page");
  await expect(editor).not.toContainText("# Welcome to emdy");
});

test("Mod-S writes pending edits straight away instead of opening the browser's save dialog", async ({
  page,
}) => {
  await seedLibrary(page);
  const editor = page.getByRole("textbox", { name: "Markdown editor", exact: true });
  await expect(editor).toContainText("# Welcome to emdy");
  const before = await readFile(page, "Welcome to emdy.md");
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
  await editor.press("ControlOrMeta+End");
  await page.keyboard.type(" Saved by shortcut.");
  expect(await readFile(page, "Welcome to emdy.md")).toBe(before);

  const downloads: string[] = [];
  page.on("download", (download) => downloads.push(download.suggestedFilename()));
  await page.keyboard.press("ControlOrMeta+KeyS");
  await expect.poll(() => readFile(page, "Welcome to emdy.md")).toContain("Saved by shortcut.");
  await expect(editor).toBeFocused();
  await expect(editor).toContainText("Saved by shortcut.");
  await expect(editor).not.toContainText("Saved by shortcut.s");
  expect(downloads).toEqual([]);
});
