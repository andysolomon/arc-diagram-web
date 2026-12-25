import type { Locator, Page } from "@playwright/test";
import { expect, isMobileLayout, openApp, readSource, selectExample, test } from "./helpers.ts";

interface At {
  readonly x: number;
  readonly y: number;
}

const center = async (locator: Locator): Promise<At> => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

const flowNode = (page: Page, id: string): Locator => page.locator(`[data-curated-node="${id}"]`);
const entity = (page: Page, id: string): Locator => page.locator(`[data-curated-entity="${id}"]`);
const relayout = (page: Page): Locator => page.getByRole("button", { name: "Re-layout" });
const toolButton = (page: Page, desktopTitle: string, mobileLabel: string): Locator =>
  isMobileLayout(page)
    ? page.getByRole("button", { name: mobileLabel, exact: true })
    : page.locator(`.tool-btn[title="${desktopTitle}"]`);

const PIN = (id: string): RegExp => new RegExp(`^\\s*%% @arc pos ${id} -?\\d+(\\.\\d+)? -?\\d+(\\.\\d+)?$`, "m");

/** Presses on `from` and moves to `to`, leaving the button down so the drag can be looked at before the drop. */
const dragTo = async (page: Page, from: At, to: At): Promise<void> => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
};

/** The drop is done once the diagram has been drawn again from the new source. */
const drop = async (page: Page): Promise<void> => {
  await page.mouse.up();
  await expect(page.locator(".curated-svg-host.is-moving")).toHaveCount(0);
};

const touchDrag = async (page: Page, from: At, to: At): Promise<void> => {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: At) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [{ x: at.x, y: at.y }] });
  await touch("touchStart", from);
  for (const t of [0.25, 0.5, 0.75, 1]) {
    await touch("touchMove", { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t });
  }
  await touch("touchEnd");
  await expect(page.locator(".curated-svg-host.is-moving")).toHaveCount(0);
};

const expectNear = (actual: At, expected: At, within: number, what: string): void => {
  expect(Math.hypot(actual.x - expected.x, actual.y - expected.y), what).toBeLessThanOrEqual(within);
};

/** How far a drag goes: a good part of a node at every size, and well inside the canvas. */
const reach = (page: Page): At => (isMobileLayout(page) ? { x: -30, y: 44 } : { x: -70, y: 90 });

test("dragging a Flowchart node pins it where it is dropped, and Re-layout clears the pin", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Event ingest & DLQ");
  expect(await readSource(page)).not.toMatch(/@arc pos/);
  await expect(relayout(page)).toHaveCount(0);

  const before = await center(flowNode(page, "Alert"));
  const apiBefore = await center(flowNode(page, "API"));
  const to = { x: before.x + reach(page).x, y: before.y + reach(page).y };
  await dragTo(page, before, to);
  // The node is under the pointer while it is dragged, before anything is written.
  expectNear(await center(flowNode(page, "Alert")), to, 8, "the node follows the pointer");
  await drop(page);

  await expect.poll(() => readSource(page)).toMatch(PIN("Alert"));
  // It stays where it was dropped, and so does everything else.
  expectNear(await center(flowNode(page, "Alert")), to, 8, "the node stays where it was dropped");
  expectNear(await center(flowNode(page, "API")), apiBefore, 3, "the other nodes do not move");
  await expect(flowNode(page, "Alert").locator("[data-curated-pin]")).toHaveCount(1);
  // The dropped node is selected, with a way to unpin it.
  await expect(page.getByRole("button", { name: "Unpin" })).toBeVisible();

  // Dragging it again moves the pin and adds no second one.
  const again = { x: to.x + 24, y: to.y - 20 };
  await dragTo(page, to, again);
  await drop(page);
  expectNear(await center(flowNode(page, "Alert")), again, 8, "the node moved again");
  expect((await readSource(page)).match(/@arc pos Alert/g)).toHaveLength(1);

  await expect(relayout(page)).toBeVisible();
  await relayout(page).click();
  await expect.poll(() => readSource(page)).not.toMatch(/@arc pos/);
  await expect(relayout(page)).toHaveCount(0);
  await expect(page.locator("[data-curated-pin]")).toHaveCount(0);
  await expect.poll(async () => {
    const now = await center(flowNode(page, "Alert"));
    return Math.hypot(now.x - before.x, now.y - before.y);
  }, { message: "the node is back where the automatic layout puts it" }).toBeLessThanOrEqual(3);
});

test("a finger can drag a node to pin it", async ({ page }) => {
  test.skip(!isMobileLayout(page), "touch input is tested on the phone sizes");
  await openApp(page);
  await selectExample(page, "Event ingest & DLQ");
  const before = await center(flowNode(page, "Alert"));
  const to = { x: before.x - 26, y: before.y + 48 };
  await touchDrag(page, before, to);
  await expect.poll(() => readSource(page)).toMatch(PIN("Alert"));
  expectNear(await center(flowNode(page, "Alert")), to, 8, "the node stays where the finger left it");
  await expect(relayout(page)).toBeVisible();
});

test("a drag on empty canvas still pans, and a click on a node still selects it", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Event ingest & DLQ");
  const source = await readSource(page);

  // The corner of the sheet is clear of every node, line and label.
  const sheet = (await page.locator(".ia-overlay-svg").boundingBox())!;
  const corner = { x: sheet.x + 6, y: sheet.y + 6 };
  const before = await center(flowNode(page, "Alert"));
  await dragTo(page, corner, { x: corner.x + 34, y: corner.y + 22 });
  await page.mouse.up();
  expectNear(await center(flowNode(page, "Alert")), { x: before.x + 34, y: before.y + 22 }, 2, "the whole diagram moved with the pointer");
  expect(await readSource(page)).toBe(source);

  // A press and release without moving is a click.
  const at = await center(flowNode(page, "Alert"));
  await expect(page.getByLabel("Node label")).toHaveCount(0);
  await page.mouse.click(at.x, at.y);
  await expect(page.getByLabel("Node label")).toHaveValue("Page on-call");
  expectNear(await center(flowNode(page, "Alert")), at, 1, "a click does not move the node");
  expect(await readSource(page)).toBe(source);
  await expect(page.locator("[data-curated-pin]")).toHaveCount(0);
});

test("a finger on empty canvas still pans, and a tap on a node still selects it", async ({ page }) => {
  test.skip(!isMobileLayout(page), "touch input is tested on the phone sizes");
  await openApp(page);
  await selectExample(page, "Event ingest & DLQ");
  const source = await readSource(page);
  const sheet = (await page.locator(".ia-overlay-svg").boundingBox())!;
  const corner = { x: sheet.x + 6, y: sheet.y + 6 };
  const before = await center(flowNode(page, "Alert"));
  await touchDrag(page, corner, { x: corner.x + 30, y: corner.y + 26 });
  const after = await center(flowNode(page, "Alert"));
  // The first few pixels of a touch decide whether it is a tap, so the pan is a little short of the finger's travel.
  expect(after.x - before.x).toBeGreaterThan(15);
  expect(after.y - before.y).toBeGreaterThan(12);
  expect(await readSource(page)).toBe(source);

  await page.touchscreen.tap(after.x, after.y);
  await expect(page.getByLabel("Node label")).toHaveValue("Page on-call");
  expect(await readSource(page)).toBe(source);
});

test("dropping a Flowchart node on a subgraph moves it into the group, and dragging it out takes it out", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Event ingest & DLQ");

  // Under the queue and left of the dead letters there is room inside `core`.
  const inside = { x: (await center(flowNode(page, "Q"))).x, y: (await center(flowNode(page, "DLQ"))).y };
  await dragTo(page, await center(flowNode(page, "Done")), inside);
  // The group it would join is marked before the drop.
  await expect(page.locator('[data-curated-cluster="core"] [data-curated-drop]')).toHaveCount(1);
  await drop(page);
  await expect.poll(() => readSource(page)).toMatch(/^\s*Done\n\s*end$/m);
  expect(await readSource(page)).toMatch(PIN("Done"));
  await expect(page.getByLabel("Group", { exact: true })).toHaveValue("core");

  // Out again: to the left of the group, under the API.
  const outside = { x: (await center(flowNode(page, "API"))).x, y: (await center(flowNode(page, "Done"))).y };
  await dragTo(page, await center(flowNode(page, "Done")), outside);
  await expect(page.locator("[data-curated-drop]")).toHaveCount(0);
  await drop(page);
  await expect.poll(() => readSource(page)).not.toMatch(/^\s*Done\n\s*end$/m);
  await expect(page.getByLabel("Group", { exact: true })).toHaveValue("");
  await expect(flowNode(page, "Done")).toHaveCount(1);
  expect(await readSource(page)).toMatch(PIN("Done"));
});

test("a State and an ER entity can be dragged, and one node can be unpinned on its own", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Order lifecycle state");
  const paid = await center(flowNode(page, "Paid"));
  const paidTo = { x: paid.x + (isMobileLayout(page) ? 40 : 110), y: paid.y + 6 };
  await dragTo(page, paid, paidTo);
  await drop(page);
  await expect.poll(() => readSource(page)).toMatch(PIN("Paid"));
  expectNear(await center(flowNode(page, "Paid")), paidTo, 8, "the state stays where it was dropped");
  // A note has no place of its own to pin: it goes with its state.
  await expect(page.locator('[data-curated-node="note:1"][data-curated-drag]')).toHaveCount(0);

  await page.getByRole("button", { name: "Unpin" }).click();
  await expect.poll(() => readSource(page)).not.toMatch(/@arc pos/);
  await expect(page.getByRole("button", { name: "Unpin" })).toHaveCount(0);
  await expect(relayout(page)).toHaveCount(0);

  await selectExample(page, "Shop orders schema");
  // Up and to the left of where it starts there is nothing in the way.
  const payment = await center(entity(page, "PAYMENT"));
  const paymentTo = { x: payment.x - (isMobileLayout(page) ? 10 : 30), y: payment.y - (isMobileLayout(page) ? 30 : 60) };
  await dragTo(page, payment, paymentTo);
  await drop(page);
  await expect.poll(() => readSource(page)).toMatch(PIN("PAYMENT"));
  expectNear(await center(entity(page, "PAYMENT")), paymentTo, 8, "the entity stays where it was dropped");
  await expect(page.getByRole("button", { name: "Unpin" })).toBeVisible();

  // Dropped on top of another card, it lands beside it and not on it.
  const pinnedOnce = await readSource(page);
  await dragTo(page, await center(entity(page, "PAYMENT")), await center(entity(page, "ORDER_ITEM")));
  await drop(page);
  await expect.poll(() => readSource(page)).not.toBe(pinnedOnce);
  const dropped = (await entity(page, "PAYMENT").boundingBox())!;
  const under = (await entity(page, "ORDER_ITEM").boundingBox())!;
  const apart =
    dropped.x >= under.x + under.width || under.x >= dropped.x + dropped.width ||
    dropped.y >= under.y + under.height || under.y >= dropped.y + dropped.height;
  expect(apart, "the two cards do not overlap").toBe(true);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => readSource(page)).toBe(pinnedOnce);
  await expect(relayout(page)).toBeVisible();
  // Undo takes the move back in one step.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => readSource(page)).not.toMatch(/@arc pos/);
});

test("a node added after a pinned one is placed beside it, clear of the others", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Event ingest & DLQ");
  const alert = await center(flowNode(page, "Alert"));
  await dragTo(page, alert, { x: alert.x + reach(page).x, y: alert.y + reach(page).y });
  await drop(page);
  await expect.poll(() => readSource(page)).toMatch(PIN("Alert"));

  // The new node is joined to the last one, which is the one that was just placed by hand.
  await toolButton(page, "Add node (A)", "Add node").click();
  await expect.poll(() => readSource(page)).toMatch(/^\s*Alert --> (\w+)\[New Step\]$/m);
  const id = (await readSource(page)).match(/Alert --> (\w+)\[New Step\]/)![1]!;
  expect(await readSource(page)).toMatch(PIN(id));
  await expect(flowNode(page, id)).toHaveCount(1);
  // This chart reads left to right, so the new node is to the right of the one it follows, on its level.
  const after = await center(flowNode(page, "Alert"));
  const placed = await center(flowNode(page, id));
  expect(placed.x).toBeGreaterThan(after.x);
  expect(Math.abs(placed.y - after.y)).toBeLessThanOrEqual(3);

  const boxes = await page.locator("[data-curated-node]").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.getAttribute("data-curated-node")!, x: r.x, y: r.y, right: r.right, bottom: r.bottom };
    }),
  );
  const fresh = boxes.find((b) => b.id === id)!;
  for (const other of boxes.filter((b) => b.id !== id)) {
    const apart = fresh.x >= other.right || other.x >= fresh.right || fresh.y >= other.bottom || other.y >= fresh.bottom;
    expect(apart, `the new node is clear of ${other.id}`).toBe(true);
  }
});
