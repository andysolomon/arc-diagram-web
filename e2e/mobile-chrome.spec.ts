import {
  closePopover,
  dimmedBySheet,
  expect,
  isMobileLayout,
  openApp,
  openPopover,
  resolveColor,
  rgbChannels,
  selectExample,
  test,
} from "./helpers.ts";
import type { Page } from "@playwright/test";

/** The colours the app hands to the browser for its own bars, and the surface they should match. */
const chromeColors = (page: Page) =>
  page.evaluate(() => {
    const surface = document.querySelector(".mobile-header") ?? document.querySelector(".arc-app");
    return {
      meta: document.querySelector('meta[name="theme-color"]')?.getAttribute("content") ?? "",
      body: getComputedStyle(document.body).backgroundColor,
      root: getComputedStyle(document.documentElement).backgroundColor,
      surface: surface === null ? "" : getComputedStyle(surface).backgroundColor,
    };
  });

const expectChromeToMatchSurface = async (page: Page): Promise<string> => {
  const colors = await chromeColors(page);
  expect(await resolveColor(page, colors.meta)).toBe(colors.surface);
  expect(colors.body).toBe(colors.surface);
  expect(colors.root).toBe(colors.surface);
  return colors.surface;
};

test("the browser bar colour follows the theme and dims under a sheet", async ({ page }) => {
  await openApp(page);
  const initial = await expectChromeToMatchSurface(page);

  await openPopover(page, "Theme");
  const dimmed = await chromeColors(page);
  expect(rgbChannels(await resolveColor(page, dimmed.meta)), "dimmed with the sheet open").toEqual(
    dimmedBySheet(initial),
  );
  expect(dimmed.body).toBe(await resolveColor(page, dimmed.meta));

  await page.locator(".theme-swatch-btn:not(.is-active)").first().click();
  await page.locator(".mode-seg-btn").filter({ hasText: "Light" }).click();
  await closePopover(page);
  const themed = await expectChromeToMatchSurface(page);
  expect(themed).not.toBe(initial);
});

test.describe("phone layout", () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!isMobileLayout(page), "phone layout only");
    await openApp(page);
  });

  // iOS 26 Safari tints its status bar and toolbar from fixed elements at the screen edges, once, and never
  // refreshes them. Chromium cannot show that, so guard the cause instead.
  test("nothing is position: fixed at the top or bottom edge", async ({ page }) => {
    const pinned = () =>
      page.evaluate(() =>
        [...document.querySelectorAll("body *")]
          .filter((el) => {
            const position = getComputedStyle(el).position;
            if (position !== "fixed" && position !== "sticky") return false;
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && (rect.top <= 0 || rect.bottom >= window.innerHeight);
          })
          .map((el) => el.className),
      );
    expect(await pinned()).toEqual([]);
    await openPopover(page, "Examples");
    expect(await pinned()).toEqual([]);
  });

  test("the examples sheet stays on screen with a full-height search box", async ({ page }) => {
    const viewport = page.viewportSize()!;
    await openPopover(page, "Examples");
    const sheet = (await page.locator(".popover-card").boundingBox())!;
    const search = (await page.locator(".example-search").boundingBox())!;
    expect(search.height).toBeGreaterThanOrEqual(40);
    expect(sheet.y).toBeGreaterThanOrEqual(0);
    expect(sheet.y + sheet.height).toBeLessThanOrEqual(viewport.height);
    const backdrop = (await page.locator(".popover-backdrop").boundingBox())!;
    expect(backdrop).toEqual({ x: 0, y: 0, width: viewport.width, height: viewport.height });
  });

  // Chromium has no on-screen keyboard, so these set the values trackVisualViewport publishes on iOS.
  test("the examples sheet lifts above the on-screen keyboard", async ({ page }) => {
    const viewport = page.viewportSize()!;
    const keyboard = 300;
    await openPopover(page, "Examples");
    await page.evaluate(
      ({ inset, visible }) => {
        document.documentElement.style.setProperty("--keyboard-inset", `${inset}px`);
        document.documentElement.style.setProperty("--visual-height", `${visible}px`);
      },
      { inset: keyboard, visible: viewport.height - keyboard },
    );
    const sheet = (await page.locator(".popover-card").boundingBox())!;
    const search = (await page.locator(".example-search").boundingBox())!;
    expect(sheet.y).toBeGreaterThanOrEqual(0);
    expect(sheet.y + sheet.height).toBeLessThanOrEqual(viewport.height - keyboard);
    expect(search.y).toBeGreaterThanOrEqual(sheet.y);
    expect(search.height).toBeGreaterThanOrEqual(40);
  });

  test("the status bar stays covered when the keyboard scrolls the page", async ({ page }) => {
    const scrolled = 300;
    await page.evaluate((top) => {
      document.documentElement.style.setProperty("--visual-top", `${top}px`);
    }, scrolled);
    const strip = await page.evaluate(() => {
      const style = getComputedStyle(document.querySelector(".mobile-shell")!, "::before");
      return {
        top: Number.parseFloat(style.top),
        height: Number.parseFloat(style.height),
        color: style.backgroundColor,
        header: getComputedStyle(document.querySelector(".mobile-header")!).backgroundColor,
      };
    });
    // The strip ends where the visible area starts and is taller than any status bar.
    expect(strip.top + strip.height).toBe(scrolled);
    expect(strip.height).toBeGreaterThanOrEqual(100);
    expect(strip.color).toBe(strip.header);
  });

  test("the toast does not cover the zoom control", async ({ page }) => {
    await selectExample(page, "Shop orders schema");
    await openPopover(page, "Export");
    const pending = page.waitForEvent("download");
    await page.locator(".menu-item").filter({ hasText: "Mermaid source" }).click();
    await pending;
    const toast = (await page.locator(".toast-pill").boundingBox())!;
    const zoom = (await page.locator(".mobile-canvas-zoom").boundingBox())!;
    const overlaps =
      toast.x < zoom.x + zoom.width &&
      zoom.x < toast.x + toast.width &&
      toast.y < zoom.y + zoom.height &&
      zoom.y < toast.y + toast.height;
    expect(overlaps).toBe(false);
  });
});
