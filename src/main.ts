import "./app/styles.css";
import "./app/views.css";
import { Effect, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";
import { trackVisualViewport } from "./app/browser-chrome.ts";

const container = document.getElementById("app");
if (container === null) {
  throw new Error("Missing #app mount container");
}

const [, page, id = ""] = /^\/(d|r)\/([\w-]+)\/?$/.exec(window.location.pathname) ?? [];
// These two scroll like any page. The editor fills the window and never does
if (page !== undefined) document.documentElement.classList.add("is-page");

if (page === "d") {
  const { LinkPage } = await import("./app/link-page.ts");
  Effect.runFork(Layer.launch(BrowserHost.mount(LinkPage, { id }, container)));
} else if (page === "r") {
  const { ReviewPage } = await import("./app/review-page.ts");
  Effect.runFork(Layer.launch(BrowserHost.mount(ReviewPage, { id }, container)));
} else {
  trackVisualViewport();
  const { ArcDiagramApp } = await import("./app/App.ts");
  Effect.runFork(Layer.launch(BrowserHost.mount(ArcDiagramApp, {}, container)));
}
