import type { Locator, Page } from "@playwright/test";
import { test, expect, seedLibrary } from "./fixtures";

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
  await expect.poll(() => scrollTop(scroller)).toBe(0);
  await result.click();
  await expectInView(scroller, firstLine);
  await expect.poll(() => selectedText(page)).toBe("zanzibar");

  await page.keyboard.press("ControlOrMeta+2");
  await page.keyboard.press("ControlOrMeta+Home");
  await expect.poll(() => scrollTop(scroller)).toBe(0);
  await searchBox(page).focus();
  await page.keyboard.press("Enter");
  await expectInView(scroller, firstLine);
  await expect.poll(() => selectedText(page)).toBe("zanzibar");

  await page.keyboard.press("ControlOrMeta+3");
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
  await expect.poll(() => scrollTop(scroller)).toBe(0);
  await left.getByRole("textbox", { name: "Markdown editor", exact: true }).click();
  await expect(left).toHaveAttribute("data-pane-active", "true");
  await contentResult(page, "Long notes").click();
  await expect(right).toHaveAttribute("data-pane-active", "true");
  await expectInView(scroller, right.locator(".cm-line", { hasText: "The zanzibar clue hides" }));
  await expect.poll(() => selectedText(page)).toBe("zanzibar");
});
