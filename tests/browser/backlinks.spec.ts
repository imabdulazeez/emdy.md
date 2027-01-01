import type { Page } from "@playwright/test";
import { expect, readLibraryFile, seedLibrary, test } from "./fixtures";

const HUB = {
  id: "zhub01",
  title: "Zephyr Ledger",
  text: "# Zephyr Ledger\n\nThe hub every other note points at.",
};

const ALPHA = {
  id: "zalph1",
  title: "Quillmoor Atlas",
  text: "# Quillmoor Atlas\n\nStart with [Zephyr Ledger](Zephyr%20Ledger.md) before anything else.",
};

const BETA = {
  id: "zbeta1",
  title: "Brackenfold Notes",
  text: [
    "# Brackenfold Notes",
    "",
    "| Topic | Where |",
    "| ----- | ----- |",
    "| Budget | [the ledger](Zephyr%20Ledger.md#the-hub) |",
    "",
    "Remember that zephyr ledger needs a review.",
  ].join("\n"),
};

const SECRETS = [HUB, ALPHA, BETA].flatMap((doc) => [
  doc.id,
  doc.title.toLowerCase(),
  encodeURIComponent(doc.title).toLowerCase(),
  doc.title.toLowerCase().replace(/ /g, "-"),
]);

const documentURL = (id: string) => new RegExp(`#/d/[a-z0-9-]*${id}(?:/[a-z0-9-]+)?$`);

const row = (page: Page, name: string) =>
  page
    .getByRole("list", { name: "Documents", exact: true })
    .getByRole("button", { name, exact: true });

const contents = (page: Page) => page.getByRole("complementary", { name: "Contents", exact: true });

const linkedFrom = (page: Page) =>
  contents(page).getByRole("list", { name: "Linked from", exact: true });

test("linked from lists backlinks, opens them, and links an unlinked mention", async ({
  page,
  requests,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedLibrary(page, [HUB, ALPHA, BETA]);
  await expect(page).toHaveURL(documentURL(HUB.id));

  const list = linkedFrom(page);
  await expect(list.getByRole("listitem")).toHaveCount(2);
  const alpha = list.getByRole("button", { name: ALPHA.title, exact: true });
  const beta = list.getByRole("button", { name: BETA.title, exact: true });
  await expect(alpha).toBeVisible();
  await expect(alpha).toHaveAccessibleDescription("Start with Zephyr Ledger before anything else.");
  await expect(beta).toHaveAccessibleDescription("Budget the ledger");

  await alpha.click();
  await expect(page).toHaveURL(documentURL(ALPHA.id));
  const linkLine = page.locator(".cm-line", { hasText: "Zephyr%20Ledger.md" });
  await expect(linkLine).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString() ?? ""))
    .toBe("[Zephyr Ledger](Zephyr%20Ledger.md)");
  await expect(linkedFrom(page).getByRole("listitem")).toHaveCount(0);
  await expect(contents(page).getByText("No other documents link here yet.")).toBeVisible();

  await row(page, HUB.title).click();
  await expect(page).toHaveURL(documentURL(HUB.id));
  const mentionsToggle = contents(page).getByRole("button", {
    name: "Unlinked mentions",
    exact: true,
  });
  await expect(mentionsToggle).toHaveAttribute("aria-expanded", "false");
  await mentionsToggle.click();
  const mentions = contents(page).getByRole("list", { name: "Unlinked mentions", exact: true });
  await expect(
    mentions.getByRole("button", { name: BETA.title, exact: true }),
  ).toHaveAccessibleDescription("Remember that zephyr ledger needs a review.");
  await mentions
    .getByRole("button", { name: `Link mention in ${BETA.title}`, exact: true })
    .click();
  await expect(contents(page).getByText("No unlinked mentions.")).toBeVisible();

  const linked = "Remember that [zephyr ledger](Zephyr%20Ledger.md) needs a review.";
  await expect.poll(() => readLibraryFile(page, `${BETA.title}.md`)).toContain(linked);

  await page.reload();
  await expect(page).toHaveURL(documentURL(HUB.id));
  await expect(linkedFrom(page).getByRole("listitem")).toHaveCount(2);
  await row(page, BETA.title).click();
  await expect(
    page.locator(".cm-line", { hasText: "[zephyr ledger](Zephyr%20Ledger.md)" }),
  ).toBeVisible();

  const leaks = requests.filter((request) =>
    SECRETS.some((secret) =>
      `${request.url} ${request.referer ?? ""}`.toLowerCase().includes(secret),
    ),
  );
  expect(leaks, "no request line or Referer header may carry document details").toEqual([]);
  expect(requests.every((request) => new URL(request.url).search === "")).toBe(true);
});

test("a split click on a backlink opens it beside the current document", async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 900 });
  await seedLibrary(page, [HUB, ALPHA, BETA]);
  await linkedFrom(page)
    .getByRole("button", { name: ALPHA.title, exact: true })
    .click({ modifiers: ["ControlOrMeta"] });
  await expect(
    page.getByRole("region", { name: `${ALPHA.title} pane`, exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: `${HUB.title} pane`, exact: true })).toBeVisible();
});

test("focus mode hides the linked from section", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedLibrary(page, [HUB, ALPHA, BETA]);
  await expect(linkedFrom(page)).toBeVisible();
  await page.getByRole("textbox", { name: "Markdown editor", exact: true }).focus();
  await page.keyboard.press("ControlOrMeta+Shift+F");
  await expect(page.getByRole("button", { name: "Exit focus mode", exact: true })).toBeVisible();
  await expect(contents(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(linkedFrom(page)).toBeVisible();
});
