import type { Locator, Page } from "@playwright/test";
import { expect, isMobileLayout, openApp, readSource, selectExample, test } from "./helpers.ts";

interface At {
  readonly x: number;
  readonly y: number;
}

const EXAMPLE = "Order lifecycle state";
const PAD = /^\s*%% @arc pad Fulfil( -?\d+(\.\d+)?){4}$/m;

const box = async (locator: Locator) => (await locator.boundingBox())!;
const node = (page: Page, id: string): Locator => page.locator(`[data-curated-node="${id}"]`);
/** The outline of the group as it is drawn: the widest part of what can be clicked to select it. */
const group = (page: Page): Locator => page.locator('[data-curated-cluster="Fulfil"] rect[fill="transparent"]').first();
const handle = (page: Page, dir: string): Locator => page.locator(`[data-group-handle="${dir}"] .ia-resize-shape`);
const middle = async (locator: Locator): Promise<At> => {
  const b = await box(locator);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** Clicks the group between its title and its right side, where nothing is drawn. */
const selectGroup = async (page: Page): Promise<void> => {
  const b = await box(group(page));
  await page.mouse.click(b.x + b.width - 6, b.y + 8);
  await expect(page.locator("[data-group-handle]").first()).toBeVisible();
};

const drag = async (page: Page, from: At, by: At): Promise<void> => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x / 2, from.y + by.y / 2, { steps: 4 });
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 4 });
};
const drop = async (page: Page): Promise<void> => {
  await page.mouse.up();
  await expect(page.locator(".curated-svg-host.is-moving")).toHaveCount(0);
};

test("a composite state is resized from its corner, and fitted to its contents again", async ({ page }) => {
  await openApp(page);
  await selectExample(page, EXAMPLE);
  await selectGroup(page);
  const before = await box(group(page));
  const picking = await middle(node(page, "Picking"));
  const by = isMobileLayout(page) ? { x: 30, y: 24 } : { x: 90, y: 50 };

  await drag(page, await middle(handle(page, "se")), by);
  const during = await box(group(page));
  expect(Math.abs(during.width - before.width - by.x), "the side follows the pointer").toBeLessThanOrEqual(3);
  await drop(page);

  await expect.poll(() => readSource(page)).toMatch(PAD);
  if (!isMobileLayout(page)) {
    // The editor still points at the group, not at the end of the text that was just changed.
    await expect(page.locator(".code-backdrop .is-synced")).toContainText('as Fulfil {');
  }
  const after = await box(group(page));
  expect(Math.abs(after.width - before.width - by.x), "it is as wide as it was made").toBeLessThanOrEqual(3);
  expect(Math.abs(after.height - before.height - by.y), "and as tall").toBeLessThanOrEqual(3);
  expect(Math.hypot(after.x - before.x, after.y - before.y), "its other corner has not moved").toBeLessThanOrEqual(2);
  const pickingAfter = await middle(node(page, "Picking"));
  expect(Math.hypot(pickingAfter.x - picking.x, pickingAfter.y - picking.y), "nor have its states").toBeLessThanOrEqual(2);

  // It stays selected, so it can be resized again; the same line in the source is changed.
  await drag(page, await middle(handle(page, "nw")), { x: -by.x / 2, y: -by.y / 2 });
  await drop(page);
  const again = await box(group(page));
  expect(Math.abs(again.width - after.width - by.x / 2)).toBeLessThanOrEqual(3);
  expect((await readSource(page)).match(/@arc pad Fulfil/g)).toHaveLength(1);

  await page.getByRole("button", { name: "Fit to contents" }).click();
  await expect.poll(() => readSource(page)).not.toMatch(/@arc pad/);
  await expect.poll(async () => Math.abs((await box(group(page))).width - before.width)).toBeLessThanOrEqual(2);
});

test("a group does not get smaller than its contents, and a press on a handle changes nothing", async ({ page }) => {
  await openApp(page);
  await selectExample(page, EXAMPLE);
  await selectGroup(page);
  const before = await box(group(page));
  const source = await readSource(page);
  await drag(page, await middle(handle(page, "se")), { x: -40, y: -40 });
  await drop(page);
  const at = await middle(handle(page, "se"));
  await page.mouse.click(at.x, at.y);
  expect(Math.abs((await box(group(page))).width - before.width)).toBeLessThanOrEqual(1);
  expect(await readSource(page)).toBe(source);
  // The states inside a selected group can still be picked.
  await node(page, "Packed").click();
  await expect(page.locator("[data-group-handle]")).toHaveCount(0);
});

test("a Flowchart subgraph is resized too, and Re-layout undoes it", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Event ingest & DLQ");
  const core = page.locator('[data-curated-cluster="core"] rect[fill="transparent"]').first();
  const before = await box(core);
  await page.mouse.click(before.x + before.width - 6, before.y + 8);
  await drag(page, await middle(handle(page, "se")), { x: 24, y: 30 });
  await drop(page);
  await expect.poll(() => readSource(page)).toMatch(/@arc pad core/);
  expect(Math.abs((await box(core)).height - before.height - 30)).toBeLessThanOrEqual(3);
  await page.getByRole("button", { name: "Re-layout" }).click();
  await expect.poll(() => readSource(page)).not.toMatch(/@arc pad/);
});

test("a finger can resize a group", async ({ page }) => {
  test.skip(!isMobileLayout(page), "touch input is tested on the phone sizes");
  await openApp(page);
  await selectExample(page, EXAMPLE);
  const before = await box(group(page));
  await page.touchscreen.tap(before.x + before.width - 6, before.y + 8);
  await expect(page.locator("[data-group-handle]").first()).toBeVisible();
  const from = await middle(handle(page, "se"));
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: At) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [at] });
  // A fingertip lands near a handle this small, not on it.
  await touch("touchStart", { x: from.x + 9, y: from.y + 9 });
  for (const t of [0.3, 0.6, 1]) await touch("touchMove", { x: from.x + 9 + 28 * t, y: from.y + 9 + 28 * t });
  await touch("touchEnd");
  await expect.poll(() => readSource(page)).toMatch(PAD);
  expect(Math.abs((await box(group(page))).width - before.width - 28)).toBeLessThanOrEqual(3);
});

test("a group follows the pointer in a Safari that leaves the zoom out of getScreenCTM", async ({ page }) => {
  await page.addInitScript(() => {
    const real = SVGGraphicsElement.prototype.getScreenCTM;
    SVGGraphicsElement.prototype.getScreenCTM = function () {
      const { e, f } = real.call(this)!;
      return new DOMMatrix([1, 0, 0, 1, e, f]);
    };
  });
  await openApp(page);
  await selectExample(page, EXAMPLE);
  await selectGroup(page);
  const before = await box(group(page));
  await drag(page, await middle(handle(page, "se")), { x: 30, y: 24 });
  await drop(page);
  await expect.poll(() => readSource(page)).toMatch(PAD);
  expect(Math.abs((await box(group(page))).width - before.width - 30)).toBeLessThanOrEqual(3);
});
