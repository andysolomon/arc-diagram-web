import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { openDatabase } from "../scripts/local-server.ts";
import { handle, type Services } from "../src/server/api.ts";
import type { Created, LinkUpload, ReviewBody } from "../src/server/contract.ts";

const PAGE = "<!doctype html><html><head><title>arc-diagram</title></head><body><div id=app></div></body></html>";
const ORIGIN = "https://arc.test";

const start = (extra: Partial<Services> = {}) => {
  const services: Services = { db: openDatabase(), assets: { fetch: async () => new Response(PAGE) }, ...extra };
  const call = (method: string, path: string, body?: unknown, token?: string) =>
    handle(
      new Request(`${ORIGIN}${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
          ...(token !== undefined ? { authorization: `Bearer ${token}` } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      services,
    );
  const make = async (path: string, body: unknown): Promise<Created> => {
    const res = await call("POST", path, body);
    assert.equal(res.status, 201, await res.clone().text());
    return (await res.json()) as Created;
  };
  return { call, make };
};

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64");
const LINK: LinkUpload = {
  title: 'Checkout & "queue" $& <b>',
  description: "8 boxes",
  source: "flowchart LR\n  A --> B",
  theme: "arc",
  mode: "auto",
  svg: '<svg xmlns="http://www.w3.org/2000/svg"><text aria-label="one = 1">say onload = 1</text></svg>',
  text: "A -> B",
  png: PNG,
};
const REVIEW: ReviewBody = { file: "checkout.mmd", from: "Claude", before: "flowchart LR\n  A --> B", after: "flowchart LR\n  A --> C", theme: "arc" };

test("server: a shared diagram is served as data, a page and every picture", async () => {
  const { call, make } = start();
  const link = await make("/api/links", LINK);
  assert.equal(link.url, `${ORIGIN}/d/${link.id}`);

  const data = (await (await call("GET", `/api/links/${link.id}`)).json()) as Record<string, unknown>;
  assert.equal(data["source"], LINK.source);
  assert.equal(data["token"], undefined);
  assert.equal(data["token_hash"], undefined);

  const page = await (await call("GET", `/d/${link.id}`)).text();
  assert.ok(page.includes("<title>Checkout &amp; &quot;queue&quot; $&amp; &lt;b&gt;</title>"), page);
  assert.ok(page.includes(`<meta property="og:image" content="${ORIGIN}/d/${link.id}.png?v=`));
  assert.ok(!page.includes("<b>"));

  const svg = await call("GET", `/d/${link.id}.svg`);
  assert.equal(await svg.text(), LINK.svg);
  assert.match(svg.headers.get("content-security-policy")!, /sandbox/);
  const png = await call("GET", `/d/${link.id}.png`);
  assert.equal(Buffer.from(await png.arrayBuffer()).toString("base64"), PNG);
  assert.equal(await (await call("GET", `/d/${link.id}.txt`)).text(), "A -> B");
  assert.equal(await (await call("GET", `/d/${link.id}.mmd`)).text(), LINK.source);
});

test("server: the script written into the page itself may run on shared pages, and no other", async () => {
  const { call, make } = start();
  const link = await make("/api/links", LINK);
  const rules = (await call("GET", `/d/${link.id}`)).headers.get("content-security-policy")!;
  const script = /<script>([^]*?)<\/script>/.exec(readFileSync("index.html", "utf8"))![1]!;
  const fingerprint = createHash("sha256").update(script).digest("base64");
  assert.ok(rules.startsWith(`script-src 'self' 'sha256-${fingerprint}';`), `START_SCRIPT in src/server/api.ts should be 'sha256-${fingerprint}'`);
});

test("server: only whoever made a link can change or delete it", async () => {
  const { call, make } = start();
  const link = await make("/api/links", LINK);
  const changed = { ...LINK, title: "Renamed" };
  assert.equal((await call("PUT", `/api/links/${link.id}`, changed)).status, 403);
  assert.equal((await call("PUT", `/api/links/${link.id}`, changed, "wrong")).status, 403);
  assert.equal((await call("DELETE", `/api/links/${link.id}`, undefined, "wrong")).status, 403);
  assert.equal((await call("PUT", `/api/links/${link.id}`, changed, link.token)).status, 200);
  assert.ok((await (await call("GET", `/d/${link.id}`)).text()).includes("<title>Renamed</title>"));
  assert.equal((await call("DELETE", `/api/links/${link.id}`, undefined, link.token)).status, 200);
  assert.equal((await call("GET", `/api/links/${link.id}`)).status, 404);
  assert.equal((await call("GET", `/d/${link.id}.svg`)).status, 404);
  assert.equal((await call("GET", `/d/${link.id}`)).status, 404);
});

test("server: pictures that could run code, or aren't pictures, are turned away", async () => {
  const { call } = start();
  const svgs = [
    "<svg><script>alert(1)</script></svg>",
    '<svg onload="alert(1)"></svg>',
    "<svg><g a='x' onclick=alert(1)></g></svg>",
    '<svg><a href="javascript:alert(1)">x</a></svg>',
    "<html></html>",
  ];
  for (const svg of svgs) assert.equal((await call("POST", "/api/links", { ...LINK, svg })).status, 400, svg);
  assert.equal((await call("POST", "/api/links", { ...LINK, png: Buffer.from("<html>").toString("base64") })).status, 400);
});

test("server: a request that isn't JSON, isn't complete or comes too often is refused", async () => {
  const { call } = start();
  const form = await handle(new Request(`${ORIGIN}/api/links`, { method: "POST", body: JSON.stringify(LINK) }), {
    db: openDatabase(),
    assets: { fetch: async () => new Response(PAGE) },
  });
  assert.equal(form.status, 415);
  assert.equal((await call("POST", "/api/links", { ...LINK, source: "" })).status, 400);
  assert.equal((await call("POST", "/api/links", { ...LINK, source: "x".repeat(64_001) })).status, 400);
  assert.equal((await call("POST", "/api/links", { ...LINK, theme: "nope" })).status, 400);
  assert.equal((await start({ allow: async () => false }).call("POST", "/api/links", LINK)).status, 429);
});

test("server: an agent gets the answer to its review, once, and nobody else does", async () => {
  const { call, make } = start();
  const review = await make("/api/reviews", REVIEW);
  assert.equal(review.url, `${ORIGIN}/r/${review.id}`);
  assert.deepEqual(await (await call("GET", `/api/reviews/${review.id}`)).json(), { review: REVIEW, decided: false });

  const answer = `/api/reviews/${review.id}/decision`;
  assert.equal((await call("GET", answer)).status, 403);
  assert.deepEqual(await (await call("GET", answer, undefined, review.token)).json(), { decision: null });

  const decision = { source: "flowchart LR\n  A --> C", message: "Kept: 1", kept: 1, dropped: 0 };
  assert.equal((await call("POST", answer, decision)).status, 200);
  assert.equal((await call("POST", answer, { ...decision, message: "Second thoughts" })).status, 409);
  assert.deepEqual(await (await call("GET", answer, undefined, review.token)).json(), { decision });
  assert.deepEqual(await (await call("GET", `/api/reviews/${review.id}`)).json(), { review: REVIEW, decided: true });
});

test("server: a review is gone after a week", async () => {
  let now = 1_000;
  const { call, make } = start({ now: () => now });
  const review = await make("/api/reviews", REVIEW);
  now += 8 * 24 * 60 * 60 * 1000;
  assert.equal((await call("GET", `/api/reviews/${review.id}`)).status, 404);
});

test("server: anything else is the app", async () => {
  const { call } = start();
  assert.equal(await (await call("GET", "/")).text(), PAGE);
  assert.equal((await call("GET", "/api/other")).status, 404);
  assert.equal((await call("GET", "/r/whatever")).status, 200);
});
