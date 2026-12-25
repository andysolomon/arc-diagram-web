import "./app/fonts/fonts.css";
import "./app/styles.css";
import "./app/views.css";
import { Effect, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";
import { trackVisualViewport } from "./app/browser-chrome.ts";
import { loadPage } from "./app/recovery.ts";

const container = document.getElementById("app");
if (container === null) {
  throw new Error("Missing #app mount container");
}

const [, page, id = ""] = /^\/(d|r)\/([\w-]+)\/?$/.exec(window.location.pathname) ?? [];
// These two scroll like any page. The editor fills the window and never does
if (page !== undefined) document.documentElement.classList.add("is-page");

if (page === "d") {
  const page = await loadPage(() => import("./app/link-page.ts"));
  if (page !== undefined) Effect.runFork(Layer.launch(BrowserHost.mount(page.LinkPage, { id }, container)));
} else if (page === "r") {
  const page = await loadPage(() => import("./app/review-page.ts"));
  if (page !== undefined) Effect.runFork(Layer.launch(BrowserHost.mount(page.ReviewPage, { id }, container)));
} else {
  trackVisualViewport();
  const page = await loadPage(() => import("./app/App.ts"));
  if (page !== undefined) Effect.runFork(Layer.launch(BrowserHost.mount(page.ArcDiagramApp, {}, container)));
}
