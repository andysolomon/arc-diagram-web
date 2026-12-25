import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ENGINE_DIR, hashOf, MANIFEST_PATH, type EngineManifest } from "../scripts/sync-engine.ts";

test("engine: the files shared with the arc-diagram skill are exactly what was synced", () => {
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as EngineManifest;
  const edited = Object.entries(manifest.files)
    .filter(([file, hash]) => hashOf(readFileSync(join(ENGINE_DIR, file), "utf8")) !== hash)
    .map(([file]) => file);
  assert.deepEqual(edited, [], "edit these in arc-skills/arc-diagram/src, then run `npm run engine:sync`");
});
