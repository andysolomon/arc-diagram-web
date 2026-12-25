import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, isMobileLayout, openApp, readSource, selectExample, test } from "./helpers.ts";

const TODAY = `flowchart LR
  %% @arc title: Checkout with a payment queue
  Web([Web checkout]) --> API[Orders API<br/>no retry key]
  API -->|charges inline| Stripe[Stripe]
  API -->|pending| DB[(Orders DB)]
  Cron[Nightly reconcile] --> DB
`;
const PROPOSED = `flowchart LR
  %% @arc title: Checkout with a payment queue
  %% @arc change "A queue takes over the Stripe call": Queue, API->Stripe | Checkout waits on Stripe today.
  Web([Web checkout]) --> API[Orders API<br/>idempotency key]
  API --> Queue[[Payment queue]]
  Queue -->|charge| Stripe[Stripe]
  API -->|pending| DB[(Orders DB)]
`;

const switchTo = (page: Page, view: "Edit" | "Walk" | "Compare" | "Text"): Promise<void> =>
  page.getByRole("navigation", { name: "View" }).getByRole("button", { name: view }).click();

/** Opens the app as it was left on this device: one version opened, another since typed. */
const openEdited = async (page: Page, before: string, after: string): Promise<void> => {
  await page.addInitScript(
    ([s, b]) => localStorage.setItem("arc-diagram-web:v1:state", JSON.stringify({ s, b, e: "custom", t: "arc", p: "dark", d: true, l: true })),
    [after, before] as const,
  );
  await openApp(page);
};

const press = (target: Locator, page: Page): Promise<void> => (isMobileLayout(page) ? target.tap() : target.click());
const noSidewaysScroll = async (page: Page): Promise<void> =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test("walk goes through the diagram with the buttons and the arrow keys", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Shop orders schema");
  await switchTo(page, "Walk");
  const count = page.locator(".walk-count");
  await expect(count).toHaveText(/^Step 1 of \d+$/);
  await expect(page.getByRole("button", { name: "Previous step" })).toBeDisabled();
  await page.getByRole("button", { name: "Next step" }).click();
  await expect(count).toHaveText(/^Step 2 /);
  await expect(page.locator(".stage-svg .is-dim").first()).toBeAttached();
  await expect(page.locator(".stage-dot")).toHaveCount(1);
  await page.keyboard.press("ArrowLeft");
  await expect(count).toHaveText(/^Step 1 /);
  await page.keyboard.press("1");
  await expect(page.locator(".canvas-frame svg").first()).toBeVisible();
});

test("compare marks what changed since the diagram was opened", async ({ page }) => {
  await openEdited(page, TODAY, PROPOSED);
  await switchTo(page, "Compare");
  const list = page.locator(".change-list li");
  await expect(list.filter({ hasText: "Payment queue" }).first()).toBeVisible();
  await expect(list.filter({ hasText: "“no retry key” is now “idempotency key”" })).toHaveCount(1);
  const node = (id: string) => page.locator(`.stage-svg [data-node-id="${id}"]`);
  await expect(node("Queue")).toHaveClass(/is-added/);
  await expect(node("Cron")).toHaveClass(/is-removed/);
  await page.getByRole("button", { name: "Before", exact: true }).click();
  await expect(node("Queue")).toHaveClass(/is-hidden/);
  await expect(node("API")).toContainText("no retry key");
  await page.getByRole("button", { name: "After", exact: true }).click();
  await expect(node("Cron")).toHaveClass(/is-hidden/);
  await expect(node("API")).toContainText("idempotency key");
  await page.getByRole("button", { name: "Compare from here" }).click();
  await expect(page.locator(".views-empty")).toContainText("Nothing has changed");
});

test("every view fits a tablet and a phone on its side", async ({ page }) => {
  const controls = ".view-switch button, .mobile-header button, .mobile-views button, .top-right-bar button, .views-bar button, .change-list";
  await openEdited(page, TODAY, PROPOSED);
  for (const size of isMobileLayout(page) ? [{ width: 568, height: 320 }, { width: 667, height: 375 }] : [{ width: 820, height: 1180 }, { width: 1024, height: 768 }]) {
    await page.setViewportSize(size);
    for (const view of ["Edit", "Walk", "Compare", "Text"] as const) {
      await switchTo(page, view);
      if (view !== "Edit") await expect(page.locator(".views-bar")).toBeVisible();
      const hidden = await page.locator(controls).evaluateAll((all) =>
        all.flatMap((el) => {
          const box = el.getBoundingClientRect();
          if (box.width === 0) return [];
          const inside = box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
          const on = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return inside && on !== null && (el.contains(on) || on.contains(el)) ? [] : [el.getAttribute("aria-label") ?? el.textContent];
        }),
      );
      expect(hidden, `${view} at ${size.width}×${size.height}`).toEqual([]);
      if (view === "Compare") expect((await page.locator(".stage").boundingBox())!.height).toBeGreaterThan(130);
    }
  }
});

test("text copies the drawing in characters", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openEdited(page, TODAY, TODAY);
  await switchTo(page, "Text");
  await expect(page.locator(".text-drawing")).toContainText("Orders API");
  await page.getByRole("button", { name: "ASCII only" }).click();
  await page.getByRole("button", { name: "Copy text" }).click();
  await expect(page.locator(".toast-pill")).toHaveText("Text copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("Orders API");
  expect(copied).toMatch(/^[\x20-\x7e\n]+$/);
});

test("each view says so when a diagram type can't do it", async ({ page }) => {
  await openApp(page);
  await selectExample(page, "Export format share");
  await switchTo(page, "Walk");
  await expect(page.locator(".views-empty")).toContainText("no steps");
  await switchTo(page, "Text");
  await expect(page.locator(".views-empty")).toContainText("no text version");
});

test("a shared link opens as a page, can be updated, and can be taken back", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openEdited(page, TODAY, TODAY);
  const share = page.getByRole("button", { name: "Share", exact: true });
  await share.click();
  await page.getByRole("button", { name: "Make a link" }).click();
  await page.getByRole("button", { name: "Copy link" }).click();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toMatch(/\/d\/[\w-]{20,}$/);
  await page.getByRole("button", { name: "README" }).click();
  await expect(page.locator(".share-code")).toHaveText(`[![Checkout with a payment queue](${url}.svg)](${url})`);

  const reader = await context.newPage();
  await reader.goto(url);
  await expect(reader).toHaveTitle("Checkout with a payment queue");
  await expect(reader.getByRole("heading", { level: 1 })).toHaveText("Checkout with a payment queue");
  await noSidewaysScroll(reader);
  const on = reader.locator(".story-steps li.is-on h2");
  await reader.locator(".story-steps li").nth(2).scrollIntoViewIfNeeded();
  await reader.keyboard.press("ArrowRight");
  await expect(reader.locator('.story-steps li[aria-current="step"]')).toHaveCount(1);
  await expect(on).not.toHaveText("");
  await expect(reader.locator(".stage-svg .is-dim").first()).toBeAttached();
  const picture = await reader.request.get(`${url}.svg`);
  expect(picture.headers()["content-type"]).toContain("image/svg+xml");
  expect(await picture.text()).toContain("Orders API");
  expect((await reader.request.get(`${url}.png`)).headers()["content-type"]).toBe("image/png");
  expect(await (await reader.request.get(`${url}.txt`)).text()).toContain("Orders API");
  await reader.getByRole("link", { name: "Open in the editor" }).click();
  await expect(reader.locator(".canvas-frame svg").first()).toBeVisible();
  expect(await readSource(reader)).toBe(TODAY);

  await page.getByRole("button", { name: "Link", exact: true }).click();
  await page.getByRole("button", { name: "Close" }).click();
  if (isMobileLayout(page)) await page.getByRole("tab", { name: "Mermaid" }).click();
  await page.getByLabel("Mermaid diagram source").fill(PROPOSED);
  await share.click();
  await page.getByRole("button", { name: "Update the link" }).click();
  await expect(page.locator(".share-stale")).toHaveCount(0);
  expect(await (await page.request.get(`${url}.mmd`)).text()).toBe(PROPOSED);
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("button", { name: "Make a link" })).toBeVisible();
  expect((await page.request.get(`${url}.svg`)).status()).toBe(404);
});

const askForReview = async (request: APIRequestContext, before: string, after: string) => {
  const made = await request.post("/api/reviews", { data: { file: "checkout.mmd", from: "Claude", before, after, theme: "chalk" } });
  expect(made.status()).toBe(201);
  const { id, url, token } = (await made.json()) as { id: string; url: string; token: string };
  return {
    url,
    answer: async () =>
      ((await (await request.get(`/api/reviews/${id}/decision`, { headers: { authorization: `Bearer ${token}` } })).json()) as { decision: { source: string; message: string } | null })
        .decision,
  };
};

test("a reviewer keeps some changes, comments, and the agent gets exactly that", async ({ page, request }) => {
  const review = await askForReview(request, TODAY, PROPOSED);
  await page.goto(review.url);
  await expect(page.getByText("Claude suggests 3 changes to checkout.mmd")).toBeVisible();
  await noSidewaysScroll(page);
  expect(await review.answer()).toBeNull();

  await press(page.getByRole("button", { name: "Drop: Remove Nightly reconcile" }), page);
  const node = (id: string) => page.locator(`.stage-svg [data-node-id="${id}"]`);
  await expect(node("Cron")).not.toHaveClass(/is-removed|is-hidden/);

  await node("Queue").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.type("Name it after the payments team");
  await page.keyboard.press("Enter");
  await expect(page.locator(".stage-badge.is-pin")).toHaveCount(1);
  await page.getByLabel("Tell Claude anything else").fill("Thanks");

  await press(page.getByRole("button", { name: "Mermaid", exact: true }), page);
  await expect(page.locator(".review-source .is-added").filter({ hasText: "Payment queue" }).first()).toBeAttached();
  await press(page.getByRole("button", { name: "Apply 2 changes" }), page);
  await expect(page.getByText("Sent to Claude")).toBeVisible();

  const answer = await review.answer();
  expect(answer?.source).toContain("Cron[Nightly reconcile]");
  expect(answer?.source).toContain("Queue[[Payment queue]]");
  expect(answer?.source).not.toContain("@arc change");
  expect(answer?.message).toContain("Dropped:\n  Remove Nightly reconcile");
  expect(answer?.message).toContain("Payment queue (Queue): Name it after the payments team");
  expect(answer?.message).toContain("Also:\n  Thanks");

  // What was just sent stays on the page
  await expect(page.getByRole("button", { name: "Drop: Remove Nightly reconcile" })).toHaveAttribute("aria-pressed", "true");

  // Opened again the page does not know the answer, so it shows no choices that could pass for it.
  await page.reload();
  await expect(page.getByText("This review has been answered")).toBeVisible();
  await expect(page.getByText("This shows what Claude suggested, not what was kept.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Remove Nightly reconcile" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Keep|Drop)/ })).toHaveCount(0);
  await expect(page.getByLabel("Tell Claude anything else")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Result", exact: true })).toHaveCount(0);
  await press(page.getByRole("button", { name: "Suggested", exact: true }), page);
  await expect(node("Queue")).toBeVisible();
});

test("a new diagram, and one with no curated drawing, can be reviewed too", async ({ page, request }) => {
  const fresh = await askForReview(request, "", TODAY);
  await page.goto(fresh.url);
  await expect(page.getByText("Claude drew this for checkout.mmd")).toBeVisible();
  await expect(page.locator('.stage-svg [data-node-id="API"]')).toBeVisible();
  await press(page.getByRole("button", { name: "Save as checkout.mmd" }), page);
  await expect(page.getByText("Sent to Claude")).toBeVisible();
  expect((await fresh.answer())?.source).toBe(TODAY);

  const pie = await askForReview(request, 'pie title Pets\n  "Dogs" : 3\n  "Cats" : 1\n', 'pie title Pets\n  "Dogs" : 3\n  "Cats" : 5\n');
  await page.goto(pie.url);
  await expect(page.getByText("This type of diagram can only be compared as Mermaid.")).toBeVisible();
  await expect(page.locator(".stage-svg")).toBeVisible();
  await press(page.getByRole("button", { name: "Drop all" }), page);
  await press(page.getByRole("button", { name: "Keep today’s version" }), page);
  await expect(page.getByText("Sent to Claude")).toBeVisible();
  expect((await pie.answer())?.source).toContain('"Cats" : 1');
});

test("only the app's own scripts run on a shared page and a review", async ({ page, request }) => {
  const blocked: Array<string> = [];
  page.on("console", (m) => m.text().includes("Content Security Policy") && blocked.push(m.text()));
  const review = await askForReview(request, TODAY, PROPOSED);
  const made = await request.post("/api/links", { data: { title: "T", description: "", source: TODAY, theme: "arc", mode: "dark" } });
  for (const url of [review.url, ((await made.json()) as { url: string }).url]) {
    await page.goto(url);
    await expect(page.locator(".stage-svg")).toBeVisible();
    expect(blocked).toEqual([]);
    await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<img src="data:," onerror="window.ran = true">'));
    await expect.poll(() => blocked.length).toBeGreaterThan(0);
    expect(await page.evaluate(() => "ran" in window)).toBe(false);
    blocked.length = 0;
  }
});

test("a shared page starts over when its own script is not there yet", async ({ page, request }) => {
  const made = await request.post("/api/links", { data: { title: "T", description: "", source: TODAY, theme: "arc", mode: "dark" } });
  let asked = 0;
  await page.route(/\/assets\/index-[^/]*\.js$/, (route) =>
    (asked += 1) <= 2 ? route.fulfill({ status: 200, contentType: "text/html", body: "<!DOCTYPE html>" }) : route.continue(),
  );
  await page.goto(((await made.json()) as { url: string }).url);
  await expect(page.locator(".stage-svg")).toBeVisible({ timeout: 15_000 });
  expect(asked).toBeGreaterThan(2);
});

test("links and reviews that don't exist say so", async ({ page }) => {
  await page.goto("/d/doesnotexist");
  await expect(page.getByRole("alert")).toContainText("There is no diagram here");
  await page.goto("/r/doesnotexist");
  await expect(page.getByRole("alert")).toContainText("There is no review here");
});

test("a file dropped on the page opens", async ({ page }) => {
  test.skip(isMobileLayout(page), "phones have nothing to drag from");
  await openApp(page);
  const drop = (name: string, text: string) =>
    page.evaluate(
      ([n, t]) => {
        const data = new DataTransfer();
        data.items.add(new File([t], n));
        window.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
      },
      [name, text] as const,
    );
  await drop("checkout.mmd", TODAY);
  await expect(page.locator(".toast-pill")).toHaveText("Opened checkout.mmd");
  await expect.poll(() => readSource(page)).toBe(TODAY);
  await drop("photo.svg", "<svg></svg>");
  await expect(page.locator(".toast-pill")).toHaveText("There’s no Mermaid source in photo.svg");
});

/** Fails the files a page asks for once it knows what to draw, for as many of its loads as given. */
const failDrawingFiles = async (page: Page, forLoads: number) => {
  const state = { loads: 0, knows: false, broken: true };
  page.on("request", (request) => {
    if (request.isNavigationRequest()) Object.assign(state, { loads: state.loads + 1, knows: false });
    if (/\/api\/(links|reviews)\//.test(request.url())) state.knows = true;
  });
  await page.route(/\/assets\/.*\.js$/, (route) =>
    state.broken && state.knows && state.loads <= forLoads
      ? route.fulfill({ status: 200, contentType: "text/html", body: "<!DOCTYPE html>" })
      : route.continue(),
  );
  return state;
};

for (const kind of ["review", "shared diagram"] as const) {
  const make = async (request: APIRequestContext): Promise<string> => {
    if (kind === "review") return (await askForReview(request, TODAY, PROPOSED)).url;
    const made = await request.post("/api/links", { data: { title: "T", description: "", source: TODAY, theme: "arc", mode: "dark" } });
    return ((await made.json()) as { url: string }).url;
  };

  test(`a ${kind} starts over when the files that draw it are not there yet`, async ({ page, request }) => {
    const files = await failDrawingFiles(page, 2);
    await page.goto(await make(request));
    await expect(page.locator(".stage-svg")).toBeVisible({ timeout: 25_000 });
    expect(files.loads).toBe(3);
  });

  test(`a ${kind} whose files never come says so, and Reload works`, async ({ page, request }) => {
    const files = await failDrawingFiles(page, Infinity);
    await page.goto(await make(request));
    await expect(page.getByRole("heading", { name: /^This (review|diagram) didn’t load$/ })).toBeVisible({ timeout: 25_000 });
    await expect(page.getByRole("alert")).toContainText("Part of the app didn't load");
    expect(files.loads).toBe(3);
    files.broken = false;
    await page.getByRole("button", { name: "Reload" }).click();
    await expect(page.locator(".stage-svg")).toBeVisible();
  });
}
