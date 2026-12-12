import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, seedLibrary, test } from "./fixtures";

declare global {
  interface Window {
    __emdyPrinted?: number;
  }
}

const SECRET = "zebra-quokka";
const REMOTE_HOST = "https://images.emdy.test";
const LOGO = readFileSync("dist/logo.svg");

interface RemoteImageRequest {
  url: string;
  referer: string | null;
}

async function serveRemoteImages(page: Page): Promise<RemoteImageRequest[]> {
  const served: RemoteImageRequest[] = [];
  await page.route(`${REMOTE_HOST}/**`, async (route) => {
    const headers = await route.request().allHeaders();
    served.push({ url: route.request().url(), referer: headers.referer ?? null });
    await route.fulfill({ status: 200, contentType: "image/svg+xml", body: LOGO });
  });
  return served;
}

async function openNewDocument(page: Page, text: string) {
  await seedLibrary(page);
  await page.getByRole("button", { name: "New document", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Markdown editor", exact: true });
  await editor.fill(text);
  await editor.press("ControlOrMeta+Home");
  return editor;
}

test("relative image paths render a placeholder and never reach the host", async ({
  page,
  requests,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const editor = await openNewDocument(
    page,
    [
      "Intro",
      "",
      `![Folder chart](images/${SECRET}-folder.png)`,
      "",
      `Inline ![Dot sign](./${SECRET}-dot.png) and ![Root sign](/${SECRET}-root.png) here.`,
      "",
      "After",
    ].join("\n"),
  );
  await page.keyboard.press("ControlOrMeta+2");
  const fallback = (root: Locator, alt: string) =>
    root.locator(".cm-live-image-fallback").filter({ hasText: alt });
  for (const alt of ["Folder chart", "Dot sign", "Root sign"]) {
    await expect(fallback(editor, alt)).toBeVisible();
  }
  await expect(editor.locator(".cm-live-image-widget img")).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+3");
  const reader = page.getByRole("document", { name: "Preview", exact: true });
  await expect(fallback(reader, "Folder chart")).toBeVisible();
  await expect(reader.locator(".cm-live-image-widget img")).toHaveCount(0);

  const leaks = requests.filter((request) =>
    `${request.url} ${request.referer ?? ""}`.toLowerCase().includes(SECRET),
  );
  expect(leaks, "a relative image path must never be requested from the host").toEqual([]);
});

test("a remote image renders in both previews without a Referer", async ({ page }) => {
  const served = await serveRemoteImages(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  const editor = await openNewDocument(
    page,
    `Intro\n\n![Remote logo](${REMOTE_HOST}/remote-logo.svg)\n\nAfter`,
  );
  await page.keyboard.press("ControlOrMeta+2");
  const image = editor.getByRole("img", { name: "Remote logo", exact: true });
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await expect(image).toHaveAttribute("referrerpolicy", "no-referrer");

  await page.keyboard.press("ControlOrMeta+3");
  const reader = page.getByRole("document", { name: "Preview", exact: true });
  await expect(reader.getByRole("img", { name: "Remote logo", exact: true })).toBeVisible();

  expect(served.length).toBeGreaterThan(0);
  for (const request of served) {
    expect(request.url).toBe(`${REMOTE_HOST}/remote-logo.svg`);
    expect(request.referer, "remote images must be fetched with no Referer").toBeNull();
  }
});

test("the printed page drops relative image sources and loads remote ones without a Referer", async ({
  page,
  requests,
}) => {
  await page.addInitScript(() => {
    window.print = () => {
      window.__emdyPrinted = (window.__emdyPrinted ?? 0) + 1;
    };
  });
  const served = await serveRemoteImages(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openNewDocument(
    page,
    `Print\n\n![Folder chart](images/${SECRET}-print.png)\n\n![Remote logo](${REMOTE_HOST}/print-logo.svg)`,
  );

  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: "PDF…", exact: true }).click();
  const frame = page.frameLocator('iframe[title="Print preview"]');
  const article = frame.locator("article.preview-content");
  await expect(article.getByRole("img", { name: "Remote logo", exact: true })).toHaveAttribute(
    "src",
    `${REMOTE_HOST}/print-logo.svg`,
  );
  const local = article.locator('img[alt="Folder chart"]');
  await expect(local).toHaveCount(1);
  await expect(local).not.toHaveAttribute("src");
  await expect(frame.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
  for (const image of await article.locator("img").all()) {
    await expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
  }
  const printFrame = page
    .frames()
    .find((candidate) => candidate.parentFrame() === page.mainFrame());
  await expect.poll(() => printFrame!.evaluate(() => window.__emdyPrinted ?? 0)).toBe(1);

  expect(served.some((request) => request.url.endsWith("/print-logo.svg"))).toBe(true);
  expect(served.every((request) => request.referer === null)).toBe(true);
  expect(requests.filter((request) => request.url.includes(SECRET))).toEqual([]);
});
