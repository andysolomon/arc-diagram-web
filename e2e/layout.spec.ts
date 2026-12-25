import { exampleNames, expect, expectDiagramToFit, isMobileLayout, openApp, selectExample, test } from "./helpers.ts";

test("every example fits the canvas", async ({ page }) => {
  await openApp(page);
  const names = await exampleNames(page);
  expect(names.length).toBeGreaterThan(10);
  for (const name of names) {
    await selectExample(page, name);
    await expectDiagramToFit(page, name);
  }
});

test("a curated diagram fully replaces a fallback diagram", async ({ page }) => {
  await openApp(page);
  const fallback = "Renderer pipeline";
  for (const curated of ["Shop orders schema", "Event ingest & DLQ", "Order lifecycle state", "Webhook delivery"]) {
    await selectExample(page, fallback);
    await expect(page.locator(".canvas-frame .fallback-svg-host svg")).toHaveCount(1);
    await selectExample(page, curated);
    // A curated canvas layers its SVGs over one another; a leftover fallback SVG would sit above them.
    const tops = await page
      .locator(".canvas-frame svg")
      .evaluateAll((svgs) =>
        svgs
          .filter((svg) => svg.parentElement?.closest("svg") === null)
          .map((svg) => Math.round(svg.getBoundingClientRect().top)),
      );
    expect(new Set(tops).size, `${fallback} -> ${curated}`).toBe(1);
    await expect(page.locator(".canvas-frame .fallback-svg-host")).toHaveCount(0);
  }
});

test("the diagram refits when the phone rotates", async ({ page }) => {
  test.skip(!isMobileLayout(page), "rotation only applies to phones");
  const portrait = page.viewportSize()!;
  const zoom = (): Promise<number> =>
    page
      .locator(".canvas-transform")
      .evaluate((el) => Number(getComputedStyle(el).getPropertyValue("--canvas-zoom")));
  await openApp(page);
  // A square quadrant chart: at its portrait zoom it is taller than a landscape phone screen.
  const name = "Diagramming landscape";
  await selectExample(page, name);
  await expectDiagramToFit(page, name);
  const portraitZoom = await zoom();

  await page.setViewportSize({ width: portrait.height, height: portrait.width });
  await expectDiagramToFit(page, `${name} in landscape`);
  expect(await zoom()).toBeLessThan(portraitZoom);

  await page.setViewportSize(portrait);
  await expect.poll(zoom, { message: "zooms back in for portrait" }).toBe(portraitZoom);
  await expectDiagramToFit(page, `${name} back in portrait`);
});

test("the mobile header keeps every action on screen", async ({ page }) => {
  test.skip(!isMobileLayout(page), "mobile header only");
  await openApp(page);
  const { width } = page.viewportSize()!;
  let previousRight = 0;
  for (const name of ["Diagram", "Mermaid"]) {
    const box = (await page.getByRole("tab", { name }).boundingBox())!;
    expect(box.x, `${name} tab`).toBeGreaterThanOrEqual(previousRight - 0.5);
    previousRight = box.x + box.width;
  }
  for (const name of ["Examples", "Theme", "Export"]) {
    const box = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
    expect(box.x, `${name} starts after the previous control`).toBeGreaterThanOrEqual(previousRight - 0.5);
    expect(box.x + box.width, `${name} ends on screen`).toBeLessThanOrEqual(width);
    previousRight = box.x + box.width;
  }
});

test("the highlighted ER relationship is at least 1px wide on screen", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Shop orders schema");
  await expectDiagramToFit(page, "Shop orders schema");
  const widths = await page
    .locator(".canvas-frame [data-relationship-index] > .arc-edge-accent")
    .evaluateAll((edges) =>
      edges.map((edge) => {
        const zoom = Number(getComputedStyle(edge).getPropertyValue("--canvas-zoom"));
        return Number.parseFloat(getComputedStyle(edge).strokeWidth) * zoom;
      }),
    );
  expect(widths.length).toBeGreaterThan(0);
  for (const width of widths) expect(width).toBeGreaterThanOrEqual(0.99);
});
