import { Schema } from "effect";
import {
  DecisionSchema,
  LinkUploadSchema,
  LinkBodySchema,
  MAX_PNG,
  REVIEW_DAYS,
  ReviewBodySchema,
  type Created,
  type LinkBody,
  type LinkUpload,
  type ReviewState,
} from "./contract.ts";

/** The parts of a D1 database this uses, so tests can stand in SQLite for it. */
export interface Statement {
  bind(...values: ReadonlyArray<unknown>): Statement;
  first<T>(): Promise<T | null>;
  run(): Promise<{ readonly meta: { readonly changes?: number } }>;
}
export interface Database {
  prepare(sql: string): Statement;
}

export interface Services {
  readonly db: Database;
  /** Serves the built app. */
  readonly assets: { fetch(request: Request): Promise<Response> };
  /** Limits how many links and reviews one address can make. */
  readonly allow?: ((who: string) => Promise<boolean>) | undefined;
  readonly now?: (() => number) | undefined;
}

const DAY = 24 * 60 * 60 * 1000;
const MAX_BODY = 2_600_000;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
const problem = (status: number, error: string): Response => json({ error }, status);
const notFound = (what: string): Response => problem(404, `This ${what} doesn't exist, or it has been deleted.`);

/** Enough random bits that nobody finds a link by guessing. */
const randomId = (bytes: number): string => {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};

const hash = async (token: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

const bearer = (request: Request): string => /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";

type Read<A> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly response: Response };

const readBody = async <A>(request: Request, schema: Schema.Codec<A, unknown>): Promise<Read<A>> => {
  // A form on another site can't send JSON without asking first, so this also keeps those out.
  if (!(request.headers.get("content-type") ?? "").startsWith("application/json")) {
    return { ok: false, response: problem(415, "Send JSON.") };
  }
  const text = await request.text();
  if (text.length > MAX_BODY) return { ok: false, response: problem(413, "That diagram is too large to share.") };
  try {
    return { ok: true, value: Schema.decodeUnknownSync(schema)(JSON.parse(text)) };
  } catch (cause) {
    return { ok: false, response: problem(400, `Not understood: ${cause instanceof Error ? cause.message.split("\n")[0] : "bad JSON"}`) };
  }
};

/**
 * Scripts have no place in a drawing. They can't run where it is served either, but it may be
 * copied from there. Only tags are looked at, so a label is free to say `one = 1`.
 */
const TAG = /<([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/gi;
const isSafeSvg = (svg: string): boolean =>
  /^\s*<svg[\s>]/i.test(svg) &&
  [...svg.matchAll(TAG)].every(
    ([, name = "", attributes = ""]) =>
      !/^(?:script|iframe|object|embed|handler|listener)$/i.test(name) &&
      !/href\s*=\s*["']?\s*(?:javascript|vbscript|data:text)/i.test(attributes) &&
      !/(?:^|\s)on[a-z]+\s*=/i.test(attributes.replace(/"[^"]*"|'[^']*'/g, '""')),
  );

const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const decodePng = (base64: string): Uint8Array | undefined => {
  try {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return bytes.length <= MAX_PNG && PNG_START.every((b, i) => bytes[i] === b) ? bytes : undefined;
  } catch {
    return undefined;
  }
};

const picturesOf = (upload: LinkUpload): Read<{ readonly svg: string | null; readonly text: string | null; readonly png: Uint8Array | null }> => {
  if (upload.svg !== undefined && !isSafeSvg(upload.svg)) return { ok: false, response: problem(400, "That isn't an SVG this can share.") };
  const png = upload.png === undefined ? null : decodePng(upload.png);
  if (png === undefined) return { ok: false, response: problem(400, "That isn't a PNG this can share.") };
  return { ok: true, value: { svg: upload.svg ?? null, text: upload.text ?? null, png } };
};

const linkBody = ({ title, description, source, theme, mode }: LinkBody): string => JSON.stringify({ title, description, source, theme, mode });

const escapeHtml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

interface LinkRow {
  readonly token_hash: string;
  readonly body: string;
  readonly svg: string | null;
  readonly text: string | null;
  readonly has_png: number;
  readonly updated_at: number;
}
const findLink = (db: Database, id: string): Promise<LinkRow | null> =>
  db.prepare("SELECT token_hash, body, svg, text, png IS NOT NULL AS has_png, updated_at FROM links WHERE id = ?").bind(id).first<LinkRow>();

/** The one script written into index.html itself, by its fingerprint. test/server.test.ts says what it should be. */
const START_SCRIPT = "'sha256-7TaJPNhjqEHtdMOlEQzQM+fr+RY1SWkmCrFyS08siHo='";

/** The app's page with a title, a description and a picture for wherever the link is pasted. */
const pageFor = async (services: Services, url: URL, link: LinkRow | null): Promise<Response> => {
  const page = await services.assets.fetch(new Request(new URL("/", url)));
  let html = await page.text();
  const headers = new Headers({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-cache",
    "x-content-type-options": "nosniff",
    // The address is the only key to a link, so it isn't told to other sites or to search engines.
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex",
    // These pages draw what a stranger wrote. Only the app's own scripts may run here, whatever is in a diagram.
    // A review can't be framed either, so another site can't trick anyone into answering it.
    "content-security-policy": `script-src 'self' ${START_SCRIPT}; object-src 'none'; base-uri 'none'${url.pathname.startsWith("/r/") ? "; frame-ancestors 'none'" : ""}`,
  });
  if (link !== null) {
    const body = Schema.decodeUnknownSync(LinkBodySchema)(JSON.parse(link.body));
    const title = escapeHtml(body.title);
    const tags = [
      ["og:type", "article"],
      ["og:title", title],
      ...(body.description.length > 0 ? [["og:description", escapeHtml(body.description)]] : []),
      ["og:url", escapeHtml(`${url.origin}${url.pathname}`)],
      ...(link.has_png === 1 ? [["og:image", escapeHtml(`${url.origin}${url.pathname}.png?v=${link.updated_at}`)]] : []),
    ].map(([name, content]) => `<meta property="${name}" content="${content}" />`);
    tags.push(`<meta name="twitter:card" content="${link.has_png === 1 ? "summary_large_image" : "summary"}" />`);
    // A function, so a `$` in a title is only a `$`
    html = html.replace(/<title>[^<]*<\/title>/i, () => `<title>${title}</title>`).replace("</head>", () => `${tags.join("\n")}\n</head>`);
  }
  return new Response(html, { status: link === null && url.pathname.startsWith("/d/") ? 404 : 200, headers });
};

const serveFile = async (services: Services, id: string, type: string): Promise<Response> => {
  const link = await findLink(services.db, id);
  if (link === null) return new Response("Not found", { status: 404 });
  const headers = (contentType: string): HeadersInit => ({
    "content-type": contentType,
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex",
    // Sites that show the picture keep it for a while, and a changed diagram still gets through.
    "cache-control": "public, max-age=300",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; sandbox",
    "access-control-allow-origin": "*",
  });
  if (type === "svg" && link.svg !== null) return new Response(link.svg, { headers: headers("image/svg+xml; charset=utf-8") });
  if (type === "txt" && link.text !== null) return new Response(link.text, { headers: headers("text/plain; charset=utf-8") });
  if (type === "mmd") return new Response((JSON.parse(link.body) as LinkBody).source, { headers: headers("text/plain; charset=utf-8") });
  if (type === "png" && link.has_png === 1) {
    const row = await services.db.prepare("SELECT png FROM links WHERE id = ?").bind(id).first<{ readonly png: ArrayLike<number> }>();
    // D1 hands a blob back as an array of numbers
    if (row !== null) return new Response(Uint8Array.from(row.png), { headers: headers("image/png") });
  }
  return new Response("Not found", { status: 404 });
};

const links = async (request: Request, services: Services, url: URL, id: string | undefined): Promise<Response> => {
  const { db } = services;
  const now = (services.now ?? Date.now)();
  if (id === undefined) {
    if (request.method !== "POST") return problem(405, "Send a POST to share a diagram.");
    const body = await readBody(request, LinkUploadSchema);
    if (!body.ok) return body.response;
    const pictures = picturesOf(body.value);
    if (!pictures.ok) return pictures.response;
    const newId = randomId(16);
    const token = randomId(24);
    await db
      .prepare("INSERT INTO links (id, token_hash, body, svg, text, png, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(newId, await hash(token), linkBody(body.value), pictures.value.svg, pictures.value.text, pictures.value.png, now, now)
      .run();
    return json({ id: newId, token, url: `${url.origin}/d/${newId}` } satisfies Created, 201);
  }
  const link = await findLink(db, id);
  if (link === null) return notFound("link");
  if (request.method === "GET") return json({ ...(JSON.parse(link.body) as LinkBody), updatedAt: link.updated_at });
  if (request.method !== "PUT" && request.method !== "DELETE") return problem(405, "Links can be read, changed or deleted.");
  if ((await hash(bearer(request))) !== link.token_hash) return problem(403, "Only whoever made this link can change it.");
  if (request.method === "DELETE") {
    await db.prepare("DELETE FROM links WHERE id = ?").bind(id).run();
    return json({ deleted: true });
  }
  const body = await readBody(request, LinkUploadSchema);
  if (!body.ok) return body.response;
  const pictures = picturesOf(body.value);
  if (!pictures.ok) return pictures.response;
  await db
    .prepare("UPDATE links SET body = ?, svg = ?, text = ?, png = ?, updated_at = ? WHERE id = ?")
    .bind(linkBody(body.value), pictures.value.svg, pictures.value.text, pictures.value.png, now, id)
    .run();
  return json({ id, url: `${url.origin}/d/${id}` });
};

interface ReviewRow {
  readonly token_hash: string;
  readonly body: string;
  readonly decision: string | null;
}

const reviews = async (request: Request, services: Services, url: URL, id: string | undefined, rest: string | undefined): Promise<Response> => {
  const { db } = services;
  const now = (services.now ?? Date.now)();
  if (id === undefined) {
    if (request.method !== "POST") return problem(405, "Send a POST to ask for a review.");
    const body = await readBody(request, ReviewBodySchema);
    if (!body.ok) return body.response;
    const newId = randomId(16);
    const token = randomId(24);
    await db.prepare("DELETE FROM reviews WHERE expires_at < ?").bind(now).run();
    await db
      .prepare("INSERT INTO reviews (id, token_hash, body, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(newId, await hash(token), JSON.stringify(body.value), now, now + REVIEW_DAYS * DAY)
      .run();
    return json({ id: newId, token, url: `${url.origin}/r/${newId}` } satisfies Created, 201);
  }
  const row = await db
    .prepare("SELECT token_hash, body, decision FROM reviews WHERE id = ? AND expires_at >= ?")
    .bind(id, now)
    .first<ReviewRow>();
  if (row === null) return notFound("review");
  const mine = async (): Promise<boolean> => (await hash(bearer(request))) === row.token_hash;

  if (rest === undefined && request.method === "GET") {
    return json({ review: JSON.parse(row.body) as ReviewState["review"], decided: row.decision !== null } satisfies ReviewState);
  }
  if (rest === undefined && request.method === "DELETE") {
    if (!(await mine())) return problem(403, "Only whoever asked for this review can delete it.");
    await db.prepare("DELETE FROM reviews WHERE id = ?").bind(id).run();
    return json({ deleted: true });
  }
  if (rest === "decision" && request.method === "GET") {
    if (!(await mine())) return problem(403, "Only whoever asked for this review can read the answer.");
    return json({ decision: row.decision === null ? null : JSON.parse(row.decision) });
  }
  if (rest === "decision" && request.method === "POST") {
    const body = await readBody(request, DecisionSchema);
    if (!body.ok) return body.response;
    // The first answer stands: the agent may have acted on it already.
    const { meta } = await db
      .prepare("UPDATE reviews SET decision = ? WHERE id = ? AND decision IS NULL")
      .bind(JSON.stringify(body.value), id)
      .run();
    return meta.changes === 0 ? problem(409, "This review has already been answered.") : json({ sent: true });
  }
  return problem(405, "That can't be done with a review.");
};

/** Answers every request: the API, shared diagrams in each format, and the app itself. */
export const handle = async (request: Request, services: Services): Promise<Response> => {
  const url = new URL(request.url);
  const api = /^\/api\/(links|reviews)(?:\/([\w-]+)(?:\/(decision))?)?$/.exec(url.pathname);
  if (api !== null) {
    const [, what, id, rest] = api;
    const who = request.headers.get("cf-connecting-ip") ?? "local";
    if (request.method !== "GET" && services.allow !== undefined && !(await services.allow(who))) {
      return problem(429, "Too many at once. Wait a minute and try again.");
    }
    return what === "links" ? (rest === undefined ? links(request, services, url, id) : notFound("page")) : reviews(request, services, url, id, rest);
  }
  if (url.pathname.startsWith("/api/")) return notFound("page");
  const page = /^\/(d|r)\/([\w-]+)(?:\.(svg|png|txt|mmd))?$/.exec(url.pathname);
  if (page !== null) {
    const [, what, id, type] = page;
    if (what === "d" && type !== undefined) return serveFile(services, id!, type);
    if (type === undefined) return pageFor(services, url, what === "d" ? await findLink(services.db, id!) : null);
  }
  return services.assets.fetch(request);
};
