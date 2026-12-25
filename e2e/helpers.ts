import { expect, test as base, type Page } from "@playwright/test";

/** What the server answers when a link or a review is made. */
interface Made {
  readonly id: string;
  readonly url: string;
  readonly token: string;
}

/** Makes a link or a review straight from the server. */
export type Make = (kind: "links" | "reviews", data: object) => Promise<Made>;

interface Fixtures {
  readonly pageErrors: ReadonlyArray<string>;
  readonly make: Make;
}

/**
 * Fails any test whose page throws an uncaught error, and deletes every link and review a test
 * made, whether it passed or not: the suite can run against the live site, where links stay.
 */
export const test = base.extend<Fixtures>({
  make: [
    async ({ context, playwright, baseURL }, use) => {
      const made: Array<Promise<{ readonly kind: string; readonly made: Made }>> = [];
      context.on("response", (response) => {
        const kind = /\/api\/(links|reviews)$/.exec(new URL(response.url()).pathname)?.[1];
        if (kind === undefined || response.request().method() !== "POST" || response.status() !== 201) return;
        made.push(response.json().then((body: Made) => ({ kind, made: body })));
      });
      const server = await playwright.request.newContext(baseURL === undefined ? {} : { baseURL });
      await use(async (kind, data) => {
        const response = await server.post(`/api/${kind}`, { data });
        expect(response.status()).toBe(201);
        const body = (await response.json()) as Made;
        made.push(Promise.resolve({ kind, made: body }));
        return body;
      });
      for (const { kind, made: { id, token } } of await Promise.all(made)) {
        const gone = await server.delete(`/api/${kind}/${id}`, { headers: { authorization: `Bearer ${token}` } });
        // 404: the test deleted it itself.
        expect([200, 404], `delete /api/${kind}/${id}`).toContain(gone.status());
      }
      await server.dispose();
    },
    { auto: true },
  ],
  pageErrors: [
    async ({ page }, use) => {
      const errors: Array<string> = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await use(errors);
      expect(errors, "uncaught page errors").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** The app switches to its single-pane mobile layout at this width and below. */
export const isMobileLayout = (page: Page): boolean => (page.viewportSize()?.width ?? 0) <= 768;

/** The app bumps this each time a render finishes. */
const renderRev = (page: Page): Promise<number> =>
  page.locator(".canvas-frame").evaluate((frame) => Number(frame.getAttribute("data-render-rev")));

export const openApp = async (page: Page): Promise<void> => {
  await page.goto("/");
  await expect(page.locator(".canvas-frame svg").first()).toBeVisible();
};

export const openPopover = async (page: Page, popover: "Examples" | "Theme" | "Export"): Promise<void> => {
  if (isMobileLayout(page)) {
    await page.getByRole("button", { name: popover, exact: true }).click();
  } else if (popover === "Examples") {
    await page.locator(".example-trigger").click();
  } else if (popover === "Theme") {
    await page.locator('.icon-btn[title="Theme & polarity"]').click();
  } else {
    await page.locator(".top-right-bar .icon-btn.is-accent").click();
  }
  await expect(page.locator(".popover-card")).toBeVisible();
};

export const closePopover = async (page: Page): Promise<void> => {
  await page.locator(".popover-title .icon-btn").click();
  await expect(page.locator(".popover-card")).toHaveCount(0);
};

export const exampleNames = async (page: Page): Promise<ReadonlyArray<string>> => {
  await openPopover(page, "Examples");
  const names = await page.locator(".example-item-title").allTextContents();
  await closePopover(page);
  return names;
};

/** Picks an example and waits until its diagram has replaced the previous one. */
export const selectExample = async (page: Page, name: string): Promise<void> => {
  const before = await renderRev(page);
  await openPopover(page, "Examples");
  await page
    .locator(".example-item")
    .filter({ has: page.getByText(name, { exact: true }) })
    .click();
  await expect(page.locator(".popover-card")).toHaveCount(0);
  await expect.poll(() => renderRev(page), { message: `${name} should render` }).toBeGreaterThan(before);
};

export interface FitReport {
  readonly fits: boolean;
  readonly frame: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
  readonly bounds: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
}

/** Whether the diagram sits wholly inside the visible canvas (clear of the desktop editor sheet). */
export const measureFit = (page: Page): Promise<FitReport> =>
  page.evaluate(() => {
    const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
    const frame = rect(".canvas-frame");
    const stage = rect(".mobile-canvas-stage") ?? rect(".canvas-stage");
    if (frame === undefined || stage === undefined) throw new Error("canvas not mounted");
    const sheet = rect(".editor-sheet");
    const bounds = {
      left: Math.max(stage.left, sheet?.right ?? stage.left),
      top: stage.top,
      right: stage.right,
      bottom: stage.bottom,
    };
    const slack = 1;
    return {
      fits:
        frame.width > 0 &&
        frame.height > 0 &&
        frame.left >= bounds.left - slack &&
        frame.top >= bounds.top - slack &&
        frame.right <= bounds.right + slack &&
        frame.bottom <= bounds.bottom + slack,
      frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
      bounds,
    };
  });

export const expectDiagramToFit = async (page: Page, label: string): Promise<void> => {
  await expect
    .poll(async () => (await measureFit(page)).fits, { message: `${label} should fit the canvas` })
    .toBe(true);
};

/** Resolves a CSS colour the way the browser paints it, so `#0b0f0e` and `rgb(11, 15, 14)` compare equal. */
export const resolveColor = (page: Page, color: string): Promise<string> =>
  page.evaluate((value) => {
    const probe = document.createElement("span");
    probe.style.color = value;
    document.body.append(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    return resolved;
  }, color);

/** `rgb(r, g, b)` under the 25% black backdrop that sits behind an open sheet. */
export const dimmedBySheet = (rgb: string): ReadonlyArray<number> =>
  (rgb.match(/\d+/g) ?? []).slice(0, 3).map((channel) => Math.round(Number(channel) * 0.75));

export const rgbChannels = (rgb: string): ReadonlyArray<number> => (rgb.match(/\d+/g) ?? []).slice(0, 3).map(Number);

/** The Mermaid source as the editor shows it. On a phone the editor is its own tab. */
export const readSource = async (page: Page): Promise<string> => {
  const editor = page.getByLabel("Mermaid diagram source");
  if (!isMobileLayout(page)) return editor.inputValue();
  await page.getByRole("tab", { name: "Mermaid" }).click();
  const source = await editor.inputValue();
  await page.getByRole("tab", { name: "Diagram" }).click();
  return source;
};
