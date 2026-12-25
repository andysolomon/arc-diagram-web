import { Effect, Schema, Stream } from "effect";
import { Component, Mount } from "effect/ui";

/**
 * Paints what the browser draws around the page (status bar and toolbar areas) in the active theme.
 * Browsers read `theme-color` and the root background for this, and both sit outside the app root.
 */
export const SyncBrowserChrome = Mount.make(
  "SyncBrowserChrome",
  { args: { color: Schema.String } },
  (_host: HTMLElement, _args, changes) =>
    Stream.runForEach(changes, ({ color }) =>
      Effect.sync(() => {
        document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
        document.documentElement.style.backgroundColor = color;
        document.body.style.backgroundColor = color;
      }),
    ).pipe(Effect.as(Component.noop)),
);

/** Anything smaller is a browser toolbar resizing, not a keyboard. */
const MIN_KEYBOARD_HEIGHT = 80;

/**
 * Publishes `--keyboard-inset`, `--visual-height` and `--visual-top` on the root element. An on-screen
 * keyboard covers the bottom of the layout viewport without resizing it, and iOS Safari scrolls the page
 * up to reveal the focused field. Bottom sheets use these to stay visible; the mobile shell uses
 * `--visual-top` to keep the status bar area covered while the page is scrolled.
 */
export const trackVisualViewport = (): void => {
  const viewport = window.visualViewport;
  if (viewport === null || viewport === undefined) return;
  const root = document.documentElement;
  const update = (): void => {
    const pinchZoomed = Math.abs(viewport.scale - 1) > 0.01;
    const covered = root.clientHeight - viewport.height - viewport.offsetTop;
    const inset = !pinchZoomed && covered >= MIN_KEYBOARD_HEIGHT ? Math.round(covered) : 0;
    root.style.setProperty("--keyboard-inset", `${inset}px`);
    root.style.setProperty("--visual-height", `${Math.round(viewport.height)}px`);
    root.style.setProperty("--visual-top", `${Math.max(0, Math.round(viewport.pageTop))}px`);
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  update();
};
