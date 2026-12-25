import type { Page } from "@playwright/test";
import { expect, isMobileLayout, test } from "./helpers.ts";

/** The editor itself. Without it there is no app to say anything. */
const EDITOR_FILE = /\/assets\/App-[^/]*\.js$/;

/** The page's own first files. Without the script nothing of the app runs at all. */
const FIRST_FILES = { script: /\/assets\/index-[^/]*\.js$/, stylesheet: /\/assets\/index-[^/]*\.css$/ };

/** Tells whether an address is one of Mermaid's files, fetched once the editor is there to read and draw the diagram. */
const laterFiles = async (page: Page): Promise<(url: URL) => boolean> => {
  const text = async (path: string) => (await page.request.get(path)).text();
  const html = await text("/");
  const entry = await text(/src="(\/assets\/index-[^"]+\.js)"/.exec(html)![1]!);
  // The build lists every file by number, and beside each lazy import the numbers it needs.
  const files = [.../m\.f=\[([^\]]*)\]/.exec(entry)![1]!.matchAll(/assets\/[\w.-]+/g)].map((m) => m[0]);
  const editor = /App-[\w-]+\.js[^[]*\[([\d,]+)\]/.exec(entry)![1]!.split(",").map((n) => files[Number(n)]!);
  const first = new Set([...editor, ...[...html.matchAll(/assets\/[\w.-]+/g)].map((m) => m[0])]);
  return (url) => /^\/assets\/.*\.js$/.test(url.pathname) && !first.has(url.pathname.slice(1));
};

/** What the site answers for a file that is no longer there: the page itself. */
const NOT_A_SCRIPT = {
  status: 200,
  headers: { "content-type": "text/html", "cache-control": "public, max-age=0, must-revalidate" },
  body: "<!DOCTYPE html>",
};

const diagram = (page: Page) => page.locator(".canvas-frame svg").first();
const notice = (page: Page) => page.getByRole("alert");

/** Counts how often the page itself is loaded. */
const countLoads = (page: Page): { count: number } => {
  const loads = { count: 0 };
  page.on("request", (request) => {
    if (request.isNavigationRequest()) loads.count += 1;
  });
  return loads;
};

test("the page and its fonts need no other site", async ({ page, baseURL }) => {
  const elsewhere: Array<string> = [];
  await page.route(
    (url) => url.protocol.startsWith("http") && url.origin !== new URL(baseURL!).origin,
    (route) => {
      elsewhere.push(route.request().url());
      return route.abort();
    },
  );
  await page.goto("/");
  await expect(diagram(page)).toBeVisible({ timeout: 15_000 });
  const loaded = () =>
    page.evaluate(() => [...document.fonts].filter((font) => font.status === "loaded").map((font) => font.family.replaceAll('"', "")));
  await expect.poll(loaded).toEqual(expect.arrayContaining(["Inter", "Geist", "Geist Mono"]));
  expect(elsewhere).toEqual([]);
});

test("the diagram is drawn even when the fonts never come", async ({ page }) => {
  // Never answered, as when a connection stalls
  await page.route(/\.woff2$/, () => {});
  await page.goto("/");
  await expect(diagram(page)).toBeVisible({ timeout: 5_000 });
  await expect(notice(page)).toHaveCount(0);
});

test("a file that does not load the first time is fetched again", async ({ page }) => {
  const later = await laterFiles(page);
  const loads = countLoads(page);
  const seen = new Set<string>();
  await page.route(later, (route) => {
    const url = route.request().url();
    if (seen.has(url)) return route.continue();
    seen.add(url);
    return route.abort();
  });
  await page.goto("/");
  await expect(diagram(page)).toBeVisible({ timeout: 15_000 });
  expect(seen.size).toBeGreaterThan(0);
  await expect(notice(page)).toHaveCount(0);
  // Safari does not fetch a failed file again on the same page, so there this takes a reload.
  expect(loads.count).toBe(page.context().browser()?.browserType().name() === "webkit" ? 2 : 1);
});

test("the page starts over by itself when a new version has replaced its files", async ({ page }) => {
  const later = await laterFiles(page);
  const loads = countLoads(page);
  await page.route(later, (route) => (loads.count < 2 ? route.fulfill(NOT_A_SCRIPT) : route.continue()));
  await page.goto("/");
  await expect(diagram(page)).toBeVisible({ timeout: 15_000 });
  expect(loads.count).toBe(2);
  await expect(notice(page)).toHaveCount(0);
});

test("when the files never load it says so, does not reload over and over, and Reload works", async ({ page }) => {
  const later = await laterFiles(page);
  const loads = countLoads(page);
  await page.route(later, (route) => route.fulfill(NOT_A_SCRIPT));
  await page.goto("/");
  await expect(notice(page)).toContainText("Part of the app didn't load", { timeout: 20_000 });
  expect(loads.count).toBe(3);
  const box = (await notice(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.waitForTimeout(2500);
  expect(loads.count, "it waits for the user now").toBe(3);

  await page.unroute(later);
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(diagram(page)).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
});

test("with a diagram on screen the page is never reloaded without asking, and an edit survives Reload", async ({ page }) => {
  const later = await laterFiles(page);
  await page.goto("/");
  await expect(diagram(page)).toBeVisible();
  const loads = countLoads(page);
  await page.route(later, (route) => route.fulfill(NOT_A_SCRIPT));
  if (isMobileLayout(page)) await page.getByRole("tab", { name: "Mermaid" }).click();
  // A kind of diagram whose files have not been needed yet.
  const source = 'pie title Pets\n  "Dogs" : 386\n  "Cats" : 85\n';
  await page.getByLabel("Mermaid diagram source").fill(source);
  await expect(notice(page)).toContainText("Part of the app didn't load", { timeout: 15_000 });
  expect(loads.count).toBe(0);
  await page.unroute(later);
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(diagram(page)).toBeVisible();
  if (isMobileLayout(page)) await page.getByRole("tab", { name: "Mermaid" }).click();
  await expect(page.getByLabel("Mermaid diagram source")).toHaveValue(source);
});

test("a slow start is explained, and the notice goes once the diagram is drawn", async ({ page }) => {
  const later = await laterFiles(page);
  let release = (): void => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(later, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  await expect(notice(page)).toContainText("Still loading", { timeout: 12_000 });
  release();
  await expect(diagram(page)).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
});

test("when the editor itself does not load, the page starts over", async ({ page }) => {
  const loads = countLoads(page);
  await page.route(EDITOR_FILE, (route) => (loads.count < 2 ? route.fulfill(NOT_A_SCRIPT) : route.continue()));
  await page.goto("/");
  await expect(diagram(page)).toBeVisible({ timeout: 15_000 });
  expect(loads.count).toBe(2);
});

test("when the editor never loads the page says so, and Reload works", async ({ page }) => {
  const loads = countLoads(page);
  await page.route(EDITOR_FILE, (route) => route.fulfill(NOT_A_SCRIPT));
  await page.goto("/");
  await expect(notice(page)).toContainText("Part of the app didn't load", { timeout: 20_000 });
  expect(loads.count).toBe(3);
  const box = (await notice(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.unroute(EDITOR_FILE);
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(diagram(page)).toBeVisible({ timeout: 15_000 });
});

for (const [kind, file] of Object.entries(FIRST_FILES)) {
  test(`when the page's own ${kind} is not there yet, the page waits for it and starts over`, async ({ page }) => {
    const loads = countLoads(page);
    let asked = 0;
    // Just after an update the site can have the new page but not its files for a moment.
    await page.route(file, (route) => ((asked += 1) <= 3 ? route.fulfill(NOT_A_SCRIPT) : route.continue()));
    await page.goto("/");
    await expect.poll(() => loads.count, { timeout: 15_000 }).toBe(2);
    await expect(diagram(page)).toBeVisible({ timeout: 15_000 });
    await expect(notice(page)).toHaveCount(0);
    expect(asked).toBeGreaterThan(3);
    expect(loads.count).toBe(2);
  });
}

test("when the page's own script never comes the page says so, and Reload works", async ({ page }) => {
  const loads = countLoads(page);
  await page.route(FIRST_FILES.script, (route) => route.fulfill(NOT_A_SCRIPT));
  await page.goto("/");
  await expect(notice(page)).toContainText("The app didn't load", { timeout: 25_000 });
  expect(loads.count).toBe(2);
  const box = (await notice(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.unroute(FIRST_FILES.script);
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(diagram(page)).toBeVisible({ timeout: 15_000 });
  await expect(notice(page)).toHaveCount(0);
});

test("a page that is still the old version after a reload is reloaded once more", async ({ page }) => {
  const loads = countLoads(page);
  // Two servers in a row have the page of the version before, whose files are gone.
  await page.route("/", async (route) => {
    if (!route.request().isNavigationRequest() || loads.count > 2) return route.continue();
    const now = await route.fetch();
    await route.fulfill({ response: now, body: (await now.text()).replaceAll(/assets\/index-[\w-]+\.js/g, "assets/index-OLD.js") });
  });
  await page.goto("/");
  await expect(diagram(page)).toBeVisible({ timeout: 20_000 });
  expect(loads.count).toBe(3);
  await expect(notice(page)).toHaveCount(0);
});

test("the second automatic reload also helps when only later files are missing", async ({ page }) => {
  const later = await laterFiles(page);
  const loads = countLoads(page);
  await page.route(later, (route) => (loads.count < 3 ? route.fulfill(NOT_A_SCRIPT) : route.continue()));
  await page.goto("/");
  await expect(diagram(page)).toBeVisible({ timeout: 25_000 });
  expect(loads.count).toBe(3);
  await expect(notice(page)).toHaveCount(0);
});

test("when the page's own files and later ones are missing together, both reloads are still used one at a time", async ({ page }) => {
  const later = await laterFiles(page);
  const loads = countLoads(page);
  const asked = new Map<number, number>();
  // The page waits for its stylesheet for longer than the app takes to give up on the later files.
  await page.route(FIRST_FILES.stylesheet, (route) => {
    const times = (asked.get(loads.count) ?? 0) + 1;
    asked.set(loads.count, times);
    return times <= (loads.count === 1 ? 20 : loads.count === 2 ? 2 : 0) ? route.fulfill(NOT_A_SCRIPT) : route.continue();
  });
  await page.route(later, (route) => (loads.count < 3 ? route.fulfill(NOT_A_SCRIPT) : route.continue()));
  await page.goto("/");
  await expect(diagram(page)).toBeVisible({ timeout: 25_000 });
  expect(loads.count).toBe(3);
  await expect(notice(page)).toHaveCount(0);
});
