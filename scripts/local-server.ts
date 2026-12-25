/**
 * Runs the real Worker code on this machine: the built app from `dist`, and SQLite where the Worker
 * has D1. The browser tests use it, and `npm run serve` gives an address an agent can send reviews to.
 *
 *   npm run serve                      keeps links and reviews in memory
 *   npm run serve -- --db shared.db    keeps them in a file
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { handle, type Database, type Statement } from "../src/server/api.ts";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const MIGRATIONS = join(ROOT, "cloudflare", "migrations");

/** SQLite behind the parts of D1 the Worker uses. */
export const openDatabase = (path = ":memory:"): Database => {
  const db = new DatabaseSync(path);
  const { user_version: done } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .slice(done)
    .forEach((file, i) => {
      db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
      db.exec(`PRAGMA user_version = ${done + i + 1}`);
    });
  const statement = (sql: string, values: ReadonlyArray<SQLInputValue>): Statement => ({
    bind: (...next) => statement(sql, next as ReadonlyArray<SQLInputValue>),
    first: async <T>() => {
      const row = db.prepare(sql).get(...values);
      if (row === undefined) return null;
      // D1 gives a blob back as an array of numbers
      return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? [...v] : v])) as T;
    },
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...values).changes) } }),
  });
  return { prepare: (sql) => statement(sql, []) };
};

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

/** The build, with the page itself for any address that isn't a file, as the deployed app does. */
export const serveBuild = async (request: Request): Promise<Response> => {
  const path = join(DIST, normalize(decodeURIComponent(new URL(request.url).pathname)));
  const file = path.startsWith(DIST) && statSync(path, { throwIfNoEntry: false })?.isFile() === true ? path : join(DIST, "index.html");
  return new Response(new Uint8Array(readFileSync(file)), { headers: { "content-type": TYPES[extname(file)] ?? "application/octet-stream" } });
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const option = (name: string): string | undefined => {
    const at = process.argv.indexOf(`--${name}`);
    return at < 0 ? undefined : process.argv[at + 1];
  };
  const port = Number(option("port") ?? 4317);
  const db = openDatabase(option("db"));
  createServer((req, res) => {
    void (async () => {
      const chunks: Array<Buffer> = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const headers = new Headers(Object.entries(req.headers).flatMap(([k, v]) => (typeof v === "string" ? [[k, v] as [string, string]] : [])));
      const answer = await handle(
        new Request(`http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`, {
          method: req.method ?? "GET",
          headers,
          ...(chunks.length > 0 ? { body: new Uint8Array(Buffer.concat(chunks)) } : {}),
        }),
        { db, assets: { fetch: serveBuild } },
      );
      res.writeHead(answer.status, Object.fromEntries(answer.headers));
      res.end(Buffer.from(await answer.arrayBuffer()));
    })().catch((cause: unknown) => {
      console.error(cause);
      res.writeHead(500).end();
    });
  }).listen(port, "127.0.0.1", () => console.log(`arc-diagram-web on http://127.0.0.1:${port}`));
}
