import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { isLoadFailure, retryLoadFailure } from "../src/engine/load-failure.ts";
import { MermaidParseError } from "../src/engine/errors.ts";
import { renderLiveDiagram } from "../src/engine/pipeline.ts";

const CHROME = "Failed to fetch dynamically imported module: https://example.com/assets/dist-YlVClIMe.js";
const failure = (message: string) => new MermaidParseError({ message, cause: new TypeError(message) });

test("load failure: every browser's wording is told apart from a fault in the diagram", async () => {
  for (const message of [
    CHROME,
    "error loading dynamically imported module: https://example.com/assets/a.js",
    "Importing a module script failed.",
    "'text/html' is not a valid JavaScript MIME type for module script 'https://example.com/assets/a.js'.",
  ]) {
    assert.equal(isLoadFailure(new TypeError(message)), true, message);
    assert.equal(isLoadFailure(new MermaidParseError({ message: "Could not draw", cause: new TypeError(message) })), true);
  }
  assert.equal(isLoadFailure(undefined), false);
  const broken = await Effect.runPromise(
    Effect.flip(renderLiveDiagram("sequenceDiagram\n  A->>", { theme: "arc", mode: "dark", dots: true })),
  );
  assert.equal(isLoadFailure(broken), false);
});

test("load failure: it is tried again, and gives up after three more tries", async () => {
  let tries = 0;
  const after = (good: number, message = CHROME) =>
    retryLoadFailure(Effect.suspend(() => ((tries += 1) < good ? Effect.fail(failure(message)) : Effect.succeed("drawn"))));
  assert.equal(await Effect.runPromise(after(3)), "drawn");
  assert.equal(tries, 3);
  tries = 0;
  assert.equal((await Effect.runPromise(Effect.flip(after(99)))).message, CHROME);
  assert.equal(tries, 4);
  tries = 0;
  await Effect.runPromise(Effect.flip(after(99, "Parse error on line 2")));
  assert.equal(tries, 1, "a fault in the diagram is not tried again");
});
