import type { Locator, Page } from "@playwright/test";
import { test, expect, readLibraryFile, seedLibrary, type ObservedRequest } from "./fixtures";

const filler = (count: number, label: string) =>
  Array.from(
    { length: count },
    (_, index) => `${label} paragraph ${index + 1} keeps the document long and calm.`,
  ).join("\n\n");

const START = {
  id: "start0",
  title: "Start here",
  text: "# Start here\n\nA short opening document.",
};

const LONG = {
  id: "longdc",
  title: "Long notes",
  text: [
    "# Long notes",
    filler(160, "Early"),
    "The zanzibar clue hides deep in this document.",
    filler(40, "Middle"),
    "A second zanzibar mention sits further down.",
    filler(20, "Late"),
  ].join("\n\n"),
};

const searchBox = (page: Page) =>
  page.getByRole("searchbox", { name: "Search documents", exact: true });

const contentResult = (page: Page, title: string) =>
  page
    .getByRole("list", { name: "Contents", exact: true })
    .getByRole("button", { name: title, exact: true });

const editors = (page: Page) => page.getByRole("textbox", { name: "Markdown editor", exact: true });

const pane = (page: Page, title: string) =>
  page.getByRole("region", { name: `${title} pane`, exact: true });

async function expectInView(container: Locator, target: Locator) {
  await expect(target).toBeVisible();
  await expect
    .poll(async () => {
      const outer = await container.boundingBox();
      const inner = await target.boundingBox();
      if (!outer || !inner) return false;
      return inner.y >= outer.y - 1 && inner.y + inner.height <= outer.y + outer.height + 1;
    })
    .toBe(true);
}

const selectedText = (page: Page) => page.evaluate(() => window.getSelection()?.toString() ?? "");

const scrollTop = (scroller: Locator) => scroller.evaluate((element) => element.scrollTop);

const nextFrames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

async function switchLayout(page: Page, key: string, layout: string) {
  await page.keyboard.press(key);
  await expect(page.getByRole("main", { name: "Document", exact: true })).toHaveAttribute(
    "data-layout",
    layout,
  );
  await nextFrames(page);
}

async function expectAtDocumentStart(scroller: Locator) {
  await expect.poll(() => scrollTop(scroller)).toBeLessThan(100);
  await expect(scroller.locator(".cm-line").first()).toBeInViewport();
}

test("a content match opens its document at the exact occurrence in every view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await seedLibrary(page, [START, LONG]);
  await expect(page).toHaveURL(/#\/d\/[a-z0-9-]*start0/);

  await searchBox(page).fill("zanzibar");
  const result = contentResult(page, "Long notes");
  await expect(result).toBeVisible();
  await expect(result.locator("[data-match-count]")).toHaveText("2");
  await expect(result.locator("[data-excerpt] mark")).toHaveText("zanzibar");

  await result.click();
  await expect(page).toHaveURL(/#\/d\/[a-z0-9-]*longdc/);
  const scroller = page.locator(".cm-scroller");
  const firstLine = page.locator(".cm-line", { hasText: "The zanzibar clue hides deep" });
  await expectInView(scroller, firstLine);
  expect(await scrollTop(scroller)).toBeGreaterThan(1000);
  await expect(editors(page)).toBeFocused();
  await expect.poll(() => selectedText(page)).toBe("zanzibar");

  await page.keyboard.press("ControlOrMeta+g");
  const secondLine = page.locator(".cm-line", { hasText: "A second zanzibar mention" });
  await expectInView(scroller, secondLine);
  await expect.poll(() => selectedText(page)).toBe("zanzibar");

  await page.keyboard.press("ControlOrMeta+Home");
  await expectAtDocumentStart(scroller);
  await result.click();
  await expectInView(scroller, firstLine);
  await expect.poll(() => selectedText(page)).toBe("zanzibar");

  await switchLayout(page, "ControlOrMeta+2", "preview");
  await page.keyboard.press("ControlOrMeta+Home");
  await expectAtDocumentStart(scroller);
  await searchBox(page).focus();
  await page.keyboard.press("Enter");
  await expectInView(scroller, firstLine);
  await expect.poll(() => selectedText(page)).toBe("zanzibar");

  await switchLayout(page, "ControlOrMeta+3", "reader");
  await scroller.evaluate((element) => element.scrollTo({ top: 0 }));
  await expect.poll(() => scrollTop(scroller)).toBe(0);
  await result.click();
  const flash = page.locator("[data-jump-flash]");
  await expect(flash).toHaveText("zanzibar");
  await expectInView(scroller, flash);
  expect(await flash.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(
    "rgba(0, 0, 0, 0)",
  );
  await expect(flash).toHaveCount(0);
  await expectInView(scroller, firstLine);
});

test("a split click on a content match opens it beside the current document at the match", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedLibrary(page, [START, LONG]);

  await searchBox(page).fill("zanzibar");
  await contentResult(page, "Long notes").click({ modifiers: ["ControlOrMeta"] });

  const left = pane(page, "Start here");
  const right = pane(page, "Long notes");
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();
  await expect(right).toHaveAttribute("data-pane-active", "true");
  const scroller = right.locator(".cm-scroller");
  await expectInView(scroller, right.locator(".cm-line", { hasText: "The zanzibar clue hides" }));
  await expect.poll(() => selectedText(page)).toBe("zanzibar");

  await page.keyboard.press("ControlOrMeta+Home");
  await expectAtDocumentStart(scroller);
  await left.getByRole("textbox", { name: "Markdown editor", exact: true }).click();
  await expect(left).toHaveAttribute("data-pane-active", "true");
  await contentResult(page, "Long notes").click();
  await expect(right).toHaveAttribute("data-pane-active", "true");
  await expectInView(scroller, right.locator(".cm-line", { hasText: "The zanzibar clue hides" }));
  await expect.poll(() => selectedText(page)).toBe("zanzibar");
});

const RECIPES = {
  id: "recipe",
  title: "Recipes",
  text: "# Recipes\n\nSlice the tomato thinly.\n\nAdd tomato to the salad.\n",
};

const SHOPPING = {
  id: "shopng",
  title: "Shopping",
  text: "# Shopping\n\n- bread\n- tomato\n- cheese\n",
};

const GARDEN = {
  id: "garden",
  title: "Garden",
  text: "# Garden\n\nThe tomato bed needs water.\n\nCover the tomato seedlings at night.\n",
};

const REPLACED = {
  recipes: "# Recipes\n\nSlice the pepper thinly.\n\nAdd pepper to the salad.\n",
  shopping: "# Shopping\n\n- bread\n- pepper\n- cheese\n",
  garden: "# Garden\n\nThe pepper bed needs water.\n\nCover the tomato seedlings at night.\n",
};

const replaceDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Replace in library", exact: true });

async function replaceAcrossLibrary(page: Page, find: string, replacement: string) {
  await page.getByRole("button", { name: "Replace in library", exact: true }).click();
  const dialog = replaceDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Find", exact: true })).toBeFocused();
  await dialog.getByRole("textbox", { name: "Find", exact: true }).fill(find);
  await dialog.getByRole("textbox", { name: "Replace with", exact: true }).fill(replacement);
  await expect(dialog.getByRole("status").first()).toHaveText("5 matches in 3 documents");
  const garden = dialog.getByRole("list", { name: "Garden", exact: true });
  await expect(garden.getByRole("checkbox")).toHaveCount(2);
  await garden.getByRole("checkbox", { name: "Include match 2 in Garden", exact: true }).uncheck();
  await expect(dialog.getByRole("status").first()).toHaveText(
    "5 matches in 3 documents, 4 selected",
  );
  await dialog.getByRole("button", { name: "Replace all…", exact: true }).click();
  const confirm = dialog.getByRole("group", { name: "Confirm replace", exact: true });
  await expect(confirm).toContainText("Replace 4 matches in 3 documents?");
  await confirm.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(
    dialog.getByText("Replaced 4 matches in 3 documents.", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole("status").first()).toHaveText("1 match in 1 document, 0 selected");
  await expect(garden.getByRole("checkbox")).toHaveCount(1);
  await expect(garden.getByRole("checkbox")).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Replace in library", exact: true })).toBeFocused();
}

async function expectFiles(
  page: Page,
  texts: { recipes: string; shopping: string; garden: string },
) {
  await expect.poll(() => readLibraryFile(page, "Recipes.md")).toBe(texts.recipes);
  await expect.poll(() => readLibraryFile(page, "Shopping.md")).toBe(texts.shopping);
  await expect.poll(() => readLibraryFile(page, "Garden.md")).toBe(texts.garden);
}

function leaksOf(requests: readonly ObservedRequest[], secrets: readonly string[]) {
  return requests.filter((request) =>
    secrets.some((secret) =>
      `${request.url} ${request.referer ?? ""}`.toLowerCase().includes(secret.toLowerCase()),
    ),
  );
}

test("replace in library changes exactly the included matches, undoes in the open editor, and persists", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await seedLibrary(page, [RECIPES, SHOPPING, GARDEN]);
  const editor = editors(page);
  await expect(editor).toContainText("Slice the tomato thinly.");

  await replaceAcrossLibrary(page, "tomato", "pepper");

  await expect(editor).toContainText("Slice the pepper thinly.");
  await expect(editor).toContainText("Add pepper to the salad.");
  await expectFiles(page, REPLACED);
  await expect(
    page.getByRole("list", { name: "Documents", exact: true }).getByRole("button", {
      name: "Garden",
      exact: true,
    }),
  ).toBeVisible();

  await editor.click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toContainText("Slice the tomato thinly.");
  await expect(editor).toContainText("Add tomato to the salad.");
  await expect(editor).not.toContainText("pepper");
  await expectFiles(page, { ...REPLACED, recipes: RECIPES.text });

  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(editor).toContainText("Slice the pepper thinly.");
  await expectFiles(page, REPLACED);

  await page.reload();
  await expect(editors(page)).toContainText("Slice the pepper thinly.");
  await expectFiles(page, REPLACED);
  await page
    .getByRole("list", { name: "Documents", exact: true })
    .getByRole("button", { name: "Garden", exact: true })
    .click();
  await expect(editors(page)).toContainText("The pepper bed needs water.");
  await expect(editors(page)).toContainText("Cover the tomato seedlings at night.");
});

test("undo replace from the notice restores every affected document", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await seedLibrary(page, [RECIPES, SHOPPING, GARDEN]);
  const editor = editors(page);

  await replaceAcrossLibrary(page, "tomato", "pepper");
  await expectFiles(page, REPLACED);

  const notice = page.getByTestId("undo-notice");
  await expect(notice).toContainText("Replaced 4 matches in 3 documents");
  await notice.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(notice.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0);

  await expect(editor).toContainText("Slice the tomato thinly.");
  await expect(editor).not.toContainText("pepper");
  await expectFiles(page, {
    recipes: RECIPES.text,
    shopping: SHOPPING.text,
    garden: GARDEN.text,
  });

  await page.reload();
  await expect(editors(page)).toContainText("Slice the tomato thinly.");
  await expectFiles(page, {
    recipes: RECIPES.text,
    shopping: SHOPPING.text,
    garden: GARDEN.text,
  });
});

test("the replace and delete notices stack without covering each other", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await seedLibrary(page, [RECIPES, SHOPPING, GARDEN]);
  await replaceAcrossLibrary(page, "tomato", "pepper");
  const replaced = page.getByTestId("undo-notice").getByText("Replaced 4 matches in 3 documents");
  await expect(replaced).toBeVisible();
  await replaced.hover();

  const row = page
    .getByRole("list", { name: "Documents", exact: true })
    .getByRole("button", { name: "Garden", exact: true });
  await row.focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page
    .getByRole("group", { name: "Delete Garden?", exact: true })
    .getByRole("button", { name: "Delete", exact: true })
    .press("Enter");

  const undoReplace = page.getByTestId("undo-notice").getByRole("button", { name: "Undo" });
  const undoDelete = page.getByTestId("undo-delete").getByRole("button", { name: "Undo" });
  await expect(undoReplace).toBeVisible();
  await expect(undoDelete).toBeVisible();
  const upper = (await undoReplace.boundingBox())!;
  const lower = (await undoDelete.boundingBox())!;
  expect(upper.y + upper.height).toBeLessThanOrEqual(lower.y);
  await undoDelete.click();
  await expect(row).toBeVisible();
});

test("searching, jumping, and replacing across the library send nothing over the network", async ({
  page,
  requests,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const secretFind = "quokkasecret";
  const secretReplace = "wombatprivate";
  await seedLibrary(page, [
    { id: "netone", title: "Field notes", text: `# Field notes\n\nA ${secretFind} was seen.\n` },
    { id: "nettwo", title: "Sightings", text: `# Sightings\n\nAnother ${secretFind} today.\n` },
  ]);

  await searchBox(page).fill(secretFind);
  await contentResult(page, "Sightings").click();
  await expect.poll(() => selectedText(page)).toBe(secretFind);

  await page.getByRole("button", { name: "Replace in library", exact: true }).click();
  const dialog = replaceDialog(page);
  await expect(dialog.getByRole("textbox", { name: "Find", exact: true })).toHaveValue(secretFind);
  await dialog.getByRole("textbox", { name: "Replace with", exact: true }).fill(secretReplace);
  await expect(dialog.getByRole("status").first()).toHaveText("2 matches in 2 documents");
  await dialog.getByRole("button", { name: "Replace all…", exact: true }).click();
  await dialog.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(dialog.getByRole("status").first()).toHaveText("No matches");
  await page.keyboard.press("Escape");
  await expect(editors(page)).toContainText(`Another ${secretReplace} today.`);
  await expect.poll(() => readLibraryFile(page, "Field notes.md")).toContain(secretReplace);

  await page.reload();
  await expect(editors(page)).toContainText(secretReplace);

  expect(
    leaksOf(requests, [secretFind, secretReplace]),
    "no request line or Referer header may carry search or replace terms",
  ).toEqual([]);
  const navigations = requests.filter((request) => request.resourceType === "document");
  expect(new Set(navigations.map((request) => request.url))).toEqual(
    new Set([new URL("/", page.url()).href]),
  );
  expect(requests.every((request) => new URL(request.url).search === "")).toBe(true);
});
