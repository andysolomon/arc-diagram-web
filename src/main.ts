import "./app/styles.css";
import { Effect, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";
import { ArcDiagramApp } from "./app/App.ts";

const container = document.getElementById("app");
if (container === null) {
  throw new Error("Missing #app mount container");
}

Effect.runFork(Layer.launch(BrowserHost.mount(ArcDiagramApp, {}, container)));
