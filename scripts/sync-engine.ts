/**
 * Copies the shared diagram engine out of an `arc-skills` checkout, so the web app and the
 * `arc-diagram` skill draw the same picture.
 *
 *   npm run engine:sync -- ../arc-skills
 *
 * `engine-manifest.json` records the hash of every shared file. `test/engine.test.ts` fails when one
 * is edited here: change it in the skill and sync instead.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const ENGINE_DIR = join(ROOT, "src", "engine");
export const MANIFEST_PATH = join(ENGINE_DIR, "engine-manifest.json");

/** Files of the skill that need Node, or that the web app has its own version of. */
const NOT_SHARED: ReadonlySet<string> = new Set([
  "cli.ts",
  "index.ts",
  "pipeline.ts",
  "export/fonts.ts",
  "export/png.ts",
]);

/** Only the skill's command line uses these. */
const isShared = (file: string): boolean => !NOT_SHARED.has(file) && !file.startsWith("remote/");

export interface EngineManifest {
  /** The arc-skills commit the files came from. */
  readonly commit: string;
  readonly files: Readonly<Record<string, string>>;
}

export const hashOf = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 16);

const sourceFiles = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => f.endsWith(".ts"))
    .sort();

const sync = (checkout: string): void => {
  const from = join(checkout, "arc-diagram", "src");
  if (!existsSync(from)) throw new Error(`${from} not found. Pass the path of an arc-skills checkout.`);
  const git = (...args: ReadonlyArray<string>): string =>
    execFileSync("git", ["-C", checkout, ...args], { encoding: "utf8" }).trim();
  if (git("status", "--porcelain", "--", "arc-diagram/src") !== "") {
    throw new Error("arc-diagram/src has uncommitted changes. Commit them first, so the manifest names a real commit.");
  }

  const files: Record<string, string> = {};
  for (const file of sourceFiles(from).filter(isShared)) {
    const text = readFileSync(join(from, file), "utf8");
    const to = join(ENGINE_DIR, file);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, text);
    files[file] = hashOf(text);
  }

  const before: EngineManifest | undefined = existsSync(MANIFEST_PATH)
    ? (JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as EngineManifest)
    : undefined;
  for (const gone of Object.keys(before?.files ?? {}).filter((f) => files[f] === undefined)) {
    rmSync(join(ENGINE_DIR, gone), { force: true });
  }
  const manifest: EngineManifest = { commit: git("rev-parse", "HEAD"), files };
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Synced ${Object.keys(files).length} files from ${relative(process.cwd(), from)} at ${manifest.commit.slice(0, 7)}`);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const checkout = process.argv[2];
  if (checkout === undefined) {
    console.error("Usage: npm run engine:sync -- <path to an arc-skills checkout>");
    process.exitCode = 1;
  } else {
    sync(checkout);
  }
}
