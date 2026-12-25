import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, openApp, openPopover, selectExample, test } from "./helpers.ts";

const download = async (page: Page, menuItem: string): Promise<{ readonly name: string; readonly bytes: Buffer }> => {
  await openPopover(page, "Export");
  const pending = page.waitForEvent("download");
  await page.locator(".menu-item").filter({ hasText: menuItem }).click();
  const file = await pending;
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
};

test("Mermaid source downloads as .mmd with a Mermaid MIME type", async ({ page }) => {
  // iOS Safari appends .txt to downloads served as text/plain, so the type matters as much as the name.
  await page.addInitScript(() => {
    const types: Array<string> = [];
    Object.assign(window, { __blobTypes: types });
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (source: Blob | MediaSource) => {
      if (source instanceof Blob) types.push(source.type);
      return createObjectURL(source);
    };
  });
  await openApp(page);
  await selectExample(page, "Shop orders schema");
  const file = await download(page, "Mermaid source");
  expect(file.name).toBe("er-shop-orders.mmd");
  expect(file.bytes.toString("utf8")).toContain("erDiagram");
  const types = await page.evaluate(() => (window as unknown as { __blobTypes: Array<string> }).__blobTypes);
  expect(types).toEqual(["text/vnd.mermaid;charset=utf-8"]);
});

test("a fallback diagram exports a PNG at exactly twice its SVG size", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Renderer pipeline");
  const svg = (await download(page, "Download SVG")).bytes.toString("utf8");
  const root = /<svg\b[^>]*>/.exec(svg)?.[0] ?? "";
  const svgWidth = Number(/\swidth="([\d.]+)"/.exec(root)?.[1]);
  const svgHeight = Number(/\sheight="([\d.]+)"/.exec(root)?.[1]);
  expect(svgWidth).toBeGreaterThan(0);
  expect(svgHeight).toBeGreaterThan(0);

  const png = (await download(page, "Retina PNG")).bytes;
  expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
  // IHDR: width and height are the two big-endian integers after the 8-byte signature and chunk header.
  expect(png.readUInt32BE(16)).toBe(Math.round(svgWidth * 2));
  expect(png.readUInt32BE(20)).toBe(Math.round(svgHeight * 2));
});
