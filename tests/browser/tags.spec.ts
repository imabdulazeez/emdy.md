import { test, expect, seedLibrary } from "./fixtures";

const TAGGED = [
  {
    id: "tagsa1",
    title: "Orbit notes",
    text: "# Orbit notes\n\nWorking on #quasarzeta and #nebulaplan/orbit today.\n",
  },
  {
    id: "tagsb2",
    title: "Launch checklist",
    text: "---\ntags: [quasarzeta, Launchpad]\n---\n# Launch checklist\n\nCount down.\n",
  },
  {
    id: "tagsc3",
    title: "Plain page",
    text: "# Plain page\n\nNo labels: `#notatag` and https://example.com/#fragment.\n",
  },
];

test("tags from the library filter the sidebar from the list, the editor, and the preview", async ({
  page,
  requests,
}) => {
  await seedLibrary(page, TAGGED);
  const documentsList = page.getByRole("list", { name: "Documents", exact: true });
  const tagsList = page.getByRole("list", { name: "Tags", exact: true });
  const chip = page.getByRole("group", { name: "Tag filter", exact: true });
  const row = (title: string) => documentsList.getByRole("button", { name: title, exact: true });
  const tag = (name: string) => page.getByRole("button", { name: new RegExp(`^#${name}, `) });

  await expect(tagsList.getByRole("button", { name: "#quasarzeta, 2 documents" })).toBeVisible();
  await expect(tagsList.getByRole("button", { name: "#Launchpad, 1 document" })).toBeVisible();
  await expect(tagsList.getByRole("button", { name: "#nebulaplan, 1 document" })).toBeVisible();
  await expect(tag("notatag")).toHaveCount(0);
  await expect(tag("fragment")).toHaveCount(0);

  await tag("quasarzeta").click();
  await expect(tag("quasarzeta")).toHaveAttribute("aria-pressed", "true");
  await expect(chip).toContainText("quasarzeta");
  await expect(row("Orbit notes")).toBeVisible();
  await expect(row("Launch checklist")).toBeVisible();
  await expect(row("Plain page")).toHaveCount(0);

  await chip.getByRole("button", { name: "Clear tag filter #quasarzeta" }).click();
  await expect(chip).toHaveCount(0);
  await expect(row("Plain page")).toBeVisible();

  await page.getByRole("button", { name: "Expand #nebulaplan", exact: true }).click();
  await tag("nebulaplan/orbit").click();
  await expect(row("Orbit notes")).toBeVisible();
  await expect(row("Launch checklist")).toHaveCount(0);
  await expect(tag("nebulaplan/orbit")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(chip).toHaveCount(0);
  await expect(row("Launch checklist")).toBeVisible();

  await row("Plain page").click();
  const editor = page.getByRole("textbox", { name: "Markdown editor", exact: true });
  await editor.click();
  await editor.press("ControlOrMeta+End");
  await page.keyboard.type("Now #freshcomet here.");
  await expect(tag("freshcomet")).toBeVisible();
  await expect(tag("freshcomet")).toHaveAccessibleName("#freshcomet, 1 document");

  await page.keyboard.press("ControlOrMeta+3");
  const preview = page.getByRole("document", { name: "Preview", exact: true });
  await preview.getByRole("button", { name: "#freshcomet", exact: true }).click();
  await expect(chip).toContainText("freshcomet");
  await expect(row("Plain page")).toBeVisible();
  await expect(row("Orbit notes")).toHaveCount(0);
  await chip.getByRole("button", { name: "Clear tag filter #freshcomet" }).click();

  await row("Orbit notes").click();
  await page.keyboard.press("ControlOrMeta+2");
  await expect(page.getByTestId("editor")).toHaveAttribute("data-editor-mode", "preview");
  const pill = page.getByTestId("editor").locator(".cm-tag", { hasText: "#quasarzeta" });
  const pillBox = await pill.boundingBox();
  expect(pillBox?.width ?? 0).toBeGreaterThan(0);
  await pill.click();
  await expect(chip).toHaveCount(0);
  await pill.click({ modifiers: ["ControlOrMeta"] });
  await expect(chip).toContainText("quasarzeta");
  await expect(row("Plain page")).toHaveCount(0);

  await page.getByRole("button", { name: "Tags", exact: true }).click();
  await expect(tagsList).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Tags", exact: true })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(chip).toHaveCount(0);
  await expect(row("Plain page")).toBeVisible();
  await page.getByRole("button", { name: "Tags", exact: true }).click();
  await expect(tag("freshcomet")).toBeVisible();

  const secrets = ["quasarzeta", "nebulaplan", "launchpad", "freshcomet", "orbit"];
  const leaks = requests.filter((request) =>
    secrets.some((secret) =>
      `${request.url} ${request.referer ?? ""}`.toLowerCase().includes(secret),
    ),
  );
  expect(leaks, "no request line or Referer header may carry a tag").toEqual([]);
  const navigations = requests.filter((request) => request.resourceType === "document");
  expect(new Set(navigations.map((request) => request.url))).toEqual(
    new Set([new URL("/", page.url()).href]),
  );
});
