import { readdirSync } from "node:fs";
import { test, expect, readLibraryFile, seedLibrary, TEST_DOCUMENTS } from "./fixtures";

test.use({ serviceWorkers: "allow" });

test("the installed app is precached by its service worker and boots, lists, and edits offline", async ({
  page,
  context,
  request,
  requests,
}) => {
  const attempted: string[] = [];
  context.on("request", (sent) => attempted.push(sent.url()));
  const seeds = TEST_DOCUMENTS.slice(0, 2);
  await seedLibrary(page, seeds);
  const origin = new URL(page.url()).origin;

  const manifestLink = page.locator('link[rel="manifest"]');
  await expect(manifestLink).toHaveAttribute("href", "/manifest.webmanifest");
  const manifestResponse = await request.get("/manifest.webmanifest");
  expect(manifestResponse.ok()).toBe(true);
  const manifest = (await manifestResponse.json()) as {
    name: string;
    theme_color: string;
    background_color: string;
    icons: { src: string; sizes: string; type: string }[];
  };
  expect(manifest).toMatchObject({
    id: "/",
    name: "emdy",
    short_name: "emdy",
    start_url: "/",
    scope: "/",
    display: "standalone",
  });
  expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/);
  const themeColors = await page
    .locator('meta[name="theme-color"]')
    .evaluateAll((tags) =>
      tags.map((tag) => [tag.getAttribute("media"), tag.getAttribute("content")]),
    );
  expect(themeColors).toContainEqual(["(prefers-color-scheme: light)", manifest.theme_color]);
  expect(themeColors).toHaveLength(2);
  expect(manifest.icons).toContainEqual({
    src: "/icon-512.png",
    sizes: "512x512",
    type: "image/png",
    purpose: "any",
  });
  for (const icon of manifest.icons) {
    expect(icon.src.startsWith("/")).toBe(true);
    expect((await request.get(icon.src)).ok()).toBe(true);
  }

  const activeScript = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.scriptURL ?? null;
  });
  expect(activeScript).toBe(`${origin}/sw.js`);

  await page.reload();
  const list = page.getByRole("list", { name: "Documents", exact: true });
  for (const doc of seeds)
    await expect(list.getByRole("button", { name: doc.title, exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null))
    .toBe(`${origin}/sw.js`);

  const cached = await page.evaluate(async () => {
    const names = await caches.keys();
    const urls: string[] = [];
    for (const name of names)
      for (const key of await (await caches.open(name)).keys()) urls.push(key.url);
    return { names, urls };
  });
  expect(cached.names).toHaveLength(1);
  expect(cached.names[0]).toMatch(/^emdy-[0-9a-f]{16}$/);
  for (const url of cached.urls) expect(new URL(url).origin).toBe(origin);
  const built = readdirSync("dist/assets").map((name) => `${origin}/assets/${name}`);
  expect(cached.urls).toEqual(
    expect.arrayContaining([
      `${origin}/`,
      `${origin}/manifest.webmanifest`,
      `${origin}/logo.svg`,
      `${origin}/favicon.ico`,
      ...built,
    ]),
  );
  expect(cached.urls).not.toContain(`${origin}/sw.js`);

  await context.setOffline(true);
  const offlineAttempts: string[] = [];
  await context.route("**/*", async (route) => {
    offlineAttempts.push(route.request().url());
    await route.abort("internetdisconnected");
  });
  await page.reload();

  for (const doc of seeds)
    await expect(list.getByRole("button", { name: doc.title, exact: true })).toBeVisible();
  const editor = page.getByRole("textbox", { name: "Markdown editor", exact: true });
  await list.getByRole("button", { name: seeds[1].title, exact: true }).click();
  await expect(editor).toContainText("Attendees:");

  await page.getByRole("button", { name: "New document", exact: true }).click();
  await expect(editor).toBeVisible();
  await editor.fill("# Offline note\n\n```python\ndef offline():\n    return 1\n```\n\nAfter");
  await editor.press("ControlOrMeta+Home");
  await page.keyboard.press("ControlOrMeta+2");
  await expect(editor).toContainText("Offline note");
  await expect(editor).toContainText("def offline():");
  await expect(editor.locator(".cm-live-code-header").first()).toContainText("python");
  const keyword = editor.locator("span", { hasText: /^def$/ });
  await expect
    .poll(() =>
      keyword.evaluate((element) => {
        const probe = document.createElement("span");
        probe.style.color = "var(--color-syntax-keyword)";
        document.body.append(probe);
        const expected = getComputedStyle(probe).color;
        probe.remove();
        return getComputedStyle(element).color === expected;
      }),
    )
    .toBe(true);
  await expect.poll(() => readLibraryFile(page, "Offline note.md")).toContain("def offline():");
  await expect(list.getByRole("button", { name: "Offline note", exact: true })).toBeVisible();

  for (const url of offlineAttempts) expect(new URL(url).origin).toBe(origin);
  for (const url of attempted.filter((sent) => /^https?:/.test(sent)))
    expect(new URL(url).origin, `the service worker must never reach ${url}`).toBe(origin);
  for (const sent of requests.filter((entry) => entry.fromServiceWorker)) {
    expect(sent.method).toBe("GET");
    expect(new URL(sent.url).origin).toBe(origin);
  }
});
