import type { Locator, Page } from "@playwright/test";
import { expect, isMobileLayout, openApp, readSource, selectExample, test } from "./helpers.ts";

/** Overlay hit targets can sit under one another, so they are clicked directly, not by position. */
const pick = (page: Page, selector: string): Promise<void> => page.locator(selector).dispatchEvent("click");

const toolButton = (page: Page, desktopTitle: string, mobileLabel: string): Locator =>
  isMobileLayout(page)
    ? page.getByRole("button", { name: mobileLabel, exact: true })
    : page.locator(`.tool-btn[title="${desktopTitle}"]`);

const typeInto = async (field: Locator, text: string): Promise<void> => {
  await field.fill(text);
  await field.press("Enter");
};

test("a Flowchart node can change shape, join a new group and be deleted", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Event ingest & DLQ");

  await pick(page, '[data-curated-node="DLQ"]');
  await page.getByLabel("Node shape").selectOption("hexagon");
  await expect.poll(() => readSource(page)).toMatch(/DLQ\{\{Dead letters\}\}/);

  await pick(page, '[data-curated-node="Done"]');
  await page.getByLabel("Group", { exact: true }).selectOption("new");
  await expect.poll(() => readSource(page)).toMatch(/^\s*subgraph Group1 \[Group\]\n\s*Done\n\s*end$/m);
  // The new group is selected and can be named straight away.
  await typeInto(page.getByLabel("Group title"), "Search index");
  await expect.poll(() => readSource(page)).toMatch(/^\s*subgraph Group1 \[Search index\]$/m);
  await expect(page.locator('[data-curated-cluster="Group1"]')).toHaveCount(1);

  // A node moves between groups, and out of them, from the same picker.
  await pick(page, '[data-curated-node="DLQ"]');
  await expect(page.getByLabel("Group", { exact: true })).toHaveValue("core");
  await page.getByLabel("Group", { exact: true }).selectOption("Group1");
  await expect.poll(() => readSource(page)).toMatch(/^\s*subgraph Group1 \[Search index\]\n\s*Done\n\s*DLQ\n\s*end$/m);
  await expect(page.getByLabel("Group", { exact: true })).toHaveValue("Group1");
  await page.getByLabel("Group", { exact: true }).selectOption("");
  await expect.poll(() => readSource(page)).toMatch(/^\s*subgraph Group1 \[Search index\]\n\s*Done\n\s*end$/m);
  await expect(page.locator('[data-curated-node="DLQ"]')).toHaveCount(1);

  await pick(page, '[data-curated-node="Store"]');
  await page.getByRole("button", { name: "Delete node" }).click();
  await expect.poll(() => readSource(page)).not.toMatch(/Store/);
  const source = await readSource(page);
  // Done was declared on the edge from Store and must keep its label.
  expect(source).toMatch(/Done\(\(Indexed\)\)/);
  expect(source).not.toMatch(/focal-edge/);
  await expect(page.locator('[data-curated-node="Store"]')).toHaveCount(0);
  await expect(page.locator('[data-curated-node="Done"]')).toHaveCount(1);
});

test("a subgraph can be renamed and ungrouped from its title", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Event ingest & DLQ");

  await pick(page, '[data-curated-cluster="core"]');
  await typeInto(page.getByLabel("Group title"), "Ingest core");
  await expect.poll(() => readSource(page)).toMatch(/^\s*subgraph core \[Ingest core\]$/m);

  await pick(page, '[data-curated-cluster="core"]');
  await page.getByRole("button", { name: "Ungroup (keeps the nodes)" }).click();
  await expect.poll(() => readSource(page)).not.toMatch(/subgraph/);
  await expect(page.locator("[data-curated-cluster]")).toHaveCount(0);
  await expect(page.locator('[data-curated-node="Validate"]')).toHaveCount(1);
});

test("a State and its transitions can be deleted, and a composite state renamed", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Order lifecycle state");

  await pick(page, '[data-curated-cluster="Fulfil"]');
  await typeInto(page.getByLabel("Composite state name"), "Shipping");
  await expect.poll(() => readSource(page)).toMatch(/^\s*state "Shipping" as Fulfil \{$/m);

  await pick(page, '[data-curated-node="Pending"]');
  await page.getByRole("button", { name: "Delete state" }).click();
  await expect.poll(() => readSource(page)).not.toMatch(/Pending/);
  await expect(page.locator('[data-curated-node="Pending"]')).toHaveCount(0);
  await expect(page.locator('[data-curated-node="Cart"]')).toHaveCount(1);
  await expect(page.locator('[data-curated-node="Paid"]')).toHaveCount(1);
});

test("an ER entity can be added, renamed, given fields and deleted", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Shop orders schema");

  await toolButton(page, "Add entity (A)", "Add entity").click();
  await expect.poll(() => readSource(page)).toMatch(/^\s*ENTITY_1 \{\n\s*uuid id PK\n\s*\}$/m);
  await expect(page.locator('[data-curated-entity="ENTITY_1"]')).toHaveCount(1);

  // The new entity is selected: name it, then add and edit a field.
  await typeInto(page.getByLabel("Entity name"), "gift card");
  await expect.poll(() => readSource(page)).toMatch(/^\s*gift_card \{$/m);
  await expect(page.locator('[data-curated-entity="gift_card"]')).toHaveCount(1);

  await page.getByRole("button", { name: "Field" }).click();
  await expect.poll(() => readSource(page)).toMatch(/^\s*text field_1$/m);
  await typeInto(page.getByLabel("Field: type, name, then keys"), "integer balance_cents");
  await expect.poll(() => readSource(page)).toMatch(/^\s*integer balance_cents$/m);

  // A row of the selected entity can be picked and removed.
  await pick(page, '[data-curated-field="gift_card:0"]');
  await expect(page.getByLabel("Field: type, name, then keys")).toHaveValue("uuid id PK");
  await page.getByRole("button", { name: "Delete field" }).click();
  await expect.poll(() => readSource(page)).toMatch(/^\s*gift_card \{\n\s*integer balance_cents\n\s*\}$/m);

  await pick(page, '[data-curated-entity="ORDER_ITEM"]');
  await page.getByRole("button", { name: "Delete entity" }).click();
  await expect.poll(() => readSource(page)).not.toMatch(/ORDER_ITEM/);
  await expect(page.locator('[data-curated-entity="ORDER_ITEM"]')).toHaveCount(0);
  await expect(page.locator('[data-curated-entity="PRODUCT"]')).toHaveCount(1);
});

test("two ER entities can be related, and the relationship changed and deleted", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Shop orders schema");

  await toolButton(page, "Relate two entities (C)", "Connect arrow").click();
  await pick(page, '[data-curated-entity="PRODUCT"]');
  await pick(page, '[data-curated-entity="PAYMENT"]');
  await expect.poll(() => readSource(page)).toMatch(/^\s*PRODUCT \|\|--o\{ PAYMENT : relates$/m);

  // The new relationship is selected once it is drawn.
  await page.getByLabel("How many PAYMENT").selectOption("oneOrMore");
  await expect.poll(() => readSource(page)).toMatch(/^\s*PRODUCT \|\|--\|\{ PAYMENT : relates$/m);
  await page.getByLabel("How many PRODUCT").selectOption("zeroOrOne");
  await expect.poll(() => readSource(page)).toMatch(/^\s*PRODUCT \|o--\|\{ PAYMENT : relates$/m);
  await page.getByRole("button", { name: "Non-identifying relationship" }).click();
  await expect.poll(() => readSource(page)).toMatch(/^\s*PRODUCT \|o\.\.\|\{ PAYMENT : relates$/m);

  await page.getByRole("button", { name: "Delete relationship" }).click();
  await expect.poll(() => readSource(page)).not.toMatch(/relates/);
  const source = await readSource(page);
  expect(source).toMatch(/^\s*PRODUCT \{$/m);
  expect(source).toMatch(/^\s*PAYMENT \{$/m);
});
