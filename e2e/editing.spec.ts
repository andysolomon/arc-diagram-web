import type { Locator, Page } from "@playwright/test";
import { expect, isMobileLayout, openApp, selectExample, test } from "./helpers.ts";

/** The Mermaid source as the editor shows it. On a phone the editor is its own tab. */
const readSource = async (page: Page): Promise<string> => {
  const editor = page.getByLabel("Mermaid diagram source");
  if (!isMobileLayout(page)) return editor.inputValue();
  await page.getByRole("tab", { name: "Mermaid" }).click();
  const source = await editor.inputValue();
  await page.getByRole("tab", { name: "Diagram" }).click();
  return source;
};

const center = async (locator: Locator): Promise<{ readonly x: number; readonly y: number }> => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

const drag = async (
  page: Page,
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
): Promise<void> => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
};

const handleDot = (page: Page, end: "from" | "to"): Locator =>
  page.locator(`[data-curated-endpoint="${end}"] .ia-handle-dot`);

test("dragging a Flowchart edge end onto another node reconnects it", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Event ingest & DLQ");
  expect(await readSource(page)).toMatch(/^\s*Validate -->\|yes\| Store\[\(/m);

  // Edge 2 is Validate -> Store.
  await page.locator('[data-curated-edge="2"]').dispatchEvent("click");
  await expect(handleDot(page, "to")).toBeVisible();

  await drag(page, await center(handleDot(page, "to")), await center(page.locator('[data-curated-node="Done"]')));
  // The drop target is marked before the drop.
  await expect(page.locator('[data-curated-node="Done"] rect[stroke-dasharray]')).toHaveCount(1);
  await page.mouse.up();

  await expect.poll(() => readSource(page)).toMatch(/^\s*Validate -->\|yes\| Done$/m);
  const source = await readSource(page);
  // Store was declared on that edge; it keeps its label and shape, and the highlight follows the edge.
  expect(source).toMatch(/^\s*Store\[\(Events DB<br\/>Postgres\)\]$/m);
  expect(source).toMatch(/^\s*%% @arc focal-edge: Validate->Done$/m);
  // The edge stays selected, with its handles, once the new layout arrives.
  await expect(handleDot(page, "to")).toBeVisible();
});

test("dropping an edge end on empty canvas changes nothing", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Event ingest & DLQ");
  const before = await readSource(page);
  await page.locator('[data-curated-edge="2"]').dispatchEvent("click");
  const overlay = (await page.locator(".ia-overlay-svg").boundingBox())!;
  await drag(page, await center(handleDot(page, "to")), { x: overlay.x + 3, y: overlay.y + 3 });
  await page.mouse.up();
  await expect(page.locator('[data-curated-endpoint="to"]')).toHaveCount(1);
  expect(await readSource(page)).toBe(before);
});

test("dragging a State transition end onto another state reconnects it", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Order lifecycle state");
  // Transition 1 is Cart -> Pending.
  await page.locator('[data-curated-edge="1"]').dispatchEvent("click");
  await drag(page, await center(handleDot(page, "to")), await center(page.locator('[data-curated-node="Paid"]')));
  await page.mouse.up();
  await expect.poll(() => readSource(page)).toMatch(/^\s*Cart --> Paid : checkout$/m);
});

test("dragging an ER relationship end onto another entity reconnects it", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Shop orders schema");
  expect(await readSource(page)).toMatch(/^\s*CUSTOMER \|\|--o\{ ORDER : places$/m);

  // Relationship 0 is CUSTOMER - ORDER. Pick whichever handle sits on ORDER.
  await page.locator('[data-curated-relationship="0"]').dispatchEvent("click");
  await expect(handleDot(page, "to")).toBeVisible();
  const order = await center(page.locator('[data-curated-entity="ORDER"]'));
  const distance = async (end: "from" | "to"): Promise<number> => {
    const at = await center(handleDot(page, end));
    return Math.hypot(at.x - order.x, at.y - order.y);
  };
  const orderEnd = (await distance("from")) < (await distance("to")) ? "from" : "to";

  await drag(page, await center(handleDot(page, orderEnd)), await center(page.locator('[data-curated-entity="PRODUCT"]')));
  await expect(page.locator('[data-curated-entity="PRODUCT"] rect[stroke-dasharray]')).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(() => readSource(page)).toMatch(/^\s*CUSTOMER \|\|--o\{ PRODUCT : places$/m);
});

test("a finger can drag an edge end to reconnect it", async ({ page }) => {
  test.skip(!isMobileLayout(page), "touch input is tested on the phone sizes");
  await openApp(page);
  await selectExample(page, "Event ingest & DLQ");
  await page.locator('[data-curated-edge="2"]').dispatchEvent("click");
  const from = await center(handleDot(page, "to"));
  const to = await center(page.locator('[data-curated-node="Done"]'));

  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: { readonly x: number; readonly y: number }) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [{ x: at.x, y: at.y }] });
  await touch("touchStart", from);
  await touch("touchMove", { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
  await touch("touchMove", to);
  await touch("touchEnd");

  await expect.poll(() => readSource(page)).toMatch(/^\s*Validate -->\|yes\| Done$/m);
});
