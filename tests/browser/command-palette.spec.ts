import type { Page } from "@playwright/test";
import { test, expect, seedLibrary, TEST_DOCUMENTS } from "./fixtures";

const FIELD_GUIDE = {
  id: "guide0",
  title: "Zephyr field guide",
  text: Array.from(
    { length: 14 },
    (_, index) =>
      `## Marsh section ${index + 1}\n\n${"A paragraph long enough to push the next section further down.\n\n".repeat(10)}`,
  ).join("\n"),
};

const editor = (page: Page) => page.getByRole("textbox", { name: "Markdown editor", exact: true });

const palette = (page: Page) => page.getByRole("dialog", { name: "Command palette", exact: true });

async function openPalette(page: Page) {
  await page.keyboard.press("ControlOrMeta+Alt+KeyP");
  const dialog = palette(page);
  await expect(dialog).toBeVisible();
  const input = dialog.getByRole("combobox");
  await expect(input).toBeFocused();
  return input;
}

test("the command palette opens documents, jumps to headings, runs commands, and keeps titles off the wire", async ({
  page,
  requests,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await seedLibrary(page, [...TEST_DOCUMENTS, FIELD_GUIDE]);
  await expect(editor(page)).toContainText("# Welcome to emdy");
  await editor(page).click();

  let input = await openPalette(page);
  await expect(input).toHaveAttribute("aria-activedescendant", /command-palette-option-0/);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(editor(page)).toBeFocused();

  input = await openPalette(page);
  await page.keyboard.type("rdng lst");
  const first = palette(page).getByRole("option").first();
  await expect(first).toContainText("Reading list");
  await expect(first.locator("mark").first()).toHaveText("R");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(editor(page)).toContainText("# Reading list");
  await expect(editor(page)).toBeFocused();
  await expect(page).toHaveURL(/^[^?]*\/#\/d\/reading-list-readng(\/[a-z0-9-]+)?$/);
  expect(await page.evaluate(() => window.location.pathname + window.location.search)).toBe("/");

  await openPalette(page);
  await page.keyboard.type("#marsh section 12");
  await expect(palette(page).getByRole("group", { name: "Headings", exact: true })).toBeVisible();
  await expect(palette(page).getByRole("option").first()).toContainText("Marsh section 12");
  await expect(palette(page).getByRole("option").first()).toContainText("Zephyr field guide");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/d\/zephyr-field-guide-guide0\/marsh-section-12$/);
  await expect(page.locator(".cm-line", { hasText: "Marsh section 12" })).toBeInViewport();
  await expect
    .poll(() => page.locator(".cm-scroller").evaluate((element) => element.scrollTop))
    .toBeGreaterThan(1000);
  await expect(editor(page)).toBeFocused();

  await openPalette(page);
  await page.keyboard.type(">toggle focus");
  const command = palette(page).getByRole("option").first();
  await expect(command).toContainText("Toggle focus mode");
  await expect(command.locator("kbd")).toHaveText(/⌘⇧F|Ctrl\+Shift\+F/);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Exit focus mode", exact: true })).toBeVisible();
  await expect(page.getByRole("banner", { name: "Toolbar" })).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Exit focus mode", exact: true })).toHaveCount(0);

  await editor(page).focus();
  await openPalette(page);
  await page.keyboard.type(">appearance dark");
  await expect(palette(page).getByRole("option").first()).toContainText("Appearance: Dark");
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  const secrets = ["zephyr", "marsh", "guide0", "reading", "readng"];
  const leaks = requests.filter((request) =>
    secrets.some((secret) =>
      `${request.url} ${request.referer ?? ""}`.toLowerCase().includes(secret),
    ),
  );
  expect(leaks, "no request line or Referer header may carry document details").toEqual([]);
  const navigations = requests.filter((request) => request.resourceType === "document");
  expect(new Set(navigations.map((request) => request.url))).toEqual(
    new Set([new URL("/", page.url()).href]),
  );
});

test("Mod-Enter in the command palette opens a document in split view", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await seedLibrary(page);
  await expect(editor(page)).toContainText("# Welcome to emdy");
  await editor(page).click();

  await openPalette(page);
  await page.keyboard.type("project ideas");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(palette(page)).toHaveCount(0);
  const left = page.getByRole("region", { name: "Welcome to emdy pane", exact: true });
  const right = page.getByRole("region", { name: "Project ideas pane", exact: true });
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();
  const a = (await left.boundingBox())!;
  const b = (await right.boundingBox())!;
  expect(a.x + a.width).toBeLessThanOrEqual(b.x + 1);
  await expect(right.getByRole("textbox", { name: "Markdown editor", exact: true })).toBeFocused();
  await expect(page).toHaveURL(/#\/d\/project-ideas-ideas0(\/|$)/);
});

test("the command palette keeps focus inside, moves with the arrow keys, and closes from the scrim", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await seedLibrary(page);
  await editor(page).click();

  const input = await openPalette(page);
  const options = palette(page).getByRole("option");
  await expect(options).toHaveCount(TEST_DOCUMENTS.length);
  await page.keyboard.press("ArrowDown");
  const second = await options.nth(1).getAttribute("id");
  await expect(input).toHaveAttribute("aria-activedescendant", second!);
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Tab");
  await expect(input).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(input).toBeFocused();

  await page.mouse.click(10, 10);
  await expect(palette(page)).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
});

test("Toggle sidebar in the command palette hides and shows the sidebar on a wide window", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await seedLibrary(page);
  const sidebar = page.getByRole("complementary", { name: "Sidebar", exact: true });
  await expect(sidebar).toBeVisible();

  for (const visible of [false, true]) {
    await editor(page).click();
    await openPalette(page);
    await page.keyboard.type(">toggle sidebar");
    await expect(palette(page).getByRole("option").first()).toContainText("Toggle sidebar");
    await page.keyboard.press("Enter");
    await expect(palette(page)).toHaveCount(0);
    await expect(sidebar).toBeVisible({ visible });
  }
});
