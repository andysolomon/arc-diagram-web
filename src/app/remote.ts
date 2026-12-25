/** Talks to the Worker, and remembers on this device which links it may change. */
import { Data, Effect, Schema } from "effect";
import { renderSvgToPngBlob } from "../engine/export/png-browser.ts";
import { buildExportArtifacts, renderDiagramText, renderLiveDiagram, type RenderedDiagram } from "../engine/pipeline.ts";
import type { ThemeName } from "../engine/themes.ts";
import { MAX_PNG, MAX_SVG, MAX_TEXT, type LinkUpload } from "../server/contract.ts";
import type { Polarity } from "./persistence.ts";

/** `status` is 0 when no answer came at all. */
export class RemoteError extends Data.TaggedError("RemoteError")<{ readonly status: number; readonly message: string }> {}

export const request = <A>(
  path: string,
  answer: Schema.Codec<A, unknown>,
  options: { readonly method?: string; readonly body?: unknown; readonly token?: string } = {},
): Effect.Effect<A, RemoteError> =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(path, {
        method: options.method ?? "GET",
        signal,
        headers: {
          ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
          ...(options.token !== undefined ? { authorization: `Bearer ${options.token}` } : {}),
        },
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      });
      const json = (await response.json().catch(() => undefined)) as { readonly error?: unknown } | undefined;
      if (!response.ok || json === undefined) {
        throw new RemoteError({
          status: response.ok ? 0 : response.status,
          message: typeof json?.error === "string" ? json.error : "The server didn’t answer as expected.",
        });
      }
      return Schema.decodeUnknownSync(answer)(json);
    },
    catch: (cause) => (cause instanceof RemoteError ? cause : new RemoteError({ status: 0, message: "The server can’t be reached." })),
  });

export const CreatedSchema = Schema.Struct({ id: Schema.String, url: Schema.String, token: Schema.String });

/** What the author says a diagram shows, or else what is in it. */
export const describeDiagram = (rendered: RenderedDiagram, source: string): string =>
  /^\s*%%\s*@arc\s+(?:subtitle|eyebrow)\s*:\s*(.+?)\s*$/im.exec(source)?.[1] ??
  (rendered.kind === "fallback" ? "" : rendered.model.description);

const toBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error("The picture can't be read"));
    reader.readAsDataURL(blob);
  });

/** Draws everything a link serves. A picture that is too big to keep is left out: the page still draws the diagram. */
export const drawForLink = (source: string, theme: ThemeName, mode: Polarity, dots: boolean, showLegend: boolean) =>
  Effect.gen(function* () {
    const options = { theme, mode: mode === "dark" ? ("dark" as const) : ("light" as const), dots, showLegend };
    const rendered = yield* renderLiveDiagram(source, options);
    const drawn = yield* buildExportArtifacts(source, rendered, options);
    const svg = mode === "auto" ? drawn.autoSvg : drawn.svg;
    const text = renderDiagramText(rendered, { charset: "unicode", color: false });
    const scale = Math.min(2, 2400 / Math.max(drawn.width, drawn.height));
    const png = yield* renderSvgToPngBlob(drawn.svg, drawn.width, drawn.height, scale).pipe(
      Effect.flatMap((blob) => (blob.size > MAX_PNG ? Effect.succeed(undefined) : Effect.promise(() => toBase64(blob)))),
      Effect.catchCause(() => Effect.succeed(undefined)),
    );
    return {
      title: rendered.title.slice(0, 300),
      description: describeDiagram(rendered, source).slice(0, 300),
      source,
      theme,
      mode,
      ...(svg.length <= MAX_SVG ? { svg } : {}),
      ...(text !== undefined && text.length <= MAX_TEXT ? { text } : {}),
      ...(png !== undefined ? { png } : {}),
    } satisfies LinkUpload;
  });

const OwnLinkSchema = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  token: Schema.String,
  title: Schema.String,
  /** What the link shows now, to tell whether the diagram has moved on. */
  shows: Schema.String,
});
export type OwnLink = typeof OwnLinkSchema.Type;
export { OwnLinkSchema };

const LINKS_KEY = "arc-diagram-web:v1:links";
const readLinks = (): ReadonlyArray<OwnLink> => {
  try {
    return Schema.decodeUnknownSync(Schema.Array(OwnLinkSchema))(JSON.parse(localStorage.getItem(LINKS_KEY) ?? "[]"));
  } catch {
    return [];
  }
};
export const ownLink = (id: string | undefined): OwnLink | undefined => readLinks().find((l) => l.id === id);
export const rememberLink = (link: OwnLink): void => writeLinks([link, ...readLinks().filter((l) => l.id !== link.id)].slice(0, 50));
export const forgetLink = (id: string): void => writeLinks(readLinks().filter((l) => l.id !== id));
const writeLinks = (links: ReadonlyArray<OwnLink>): void => {
  try {
    localStorage.setItem(LINKS_KEY, JSON.stringify(links));
  } catch {
    // Without storage the link still works. It just can't be changed later
  }
};

/** What a link shows, as one string, so two states can be compared. */
export const linkFingerprint = (s: { readonly source: string; readonly theme: string; readonly polarity: string }): string => {
  let hash = 5381;
  for (const c of `${s.theme}\n${s.polarity}\n${s.source}`) hash = (Math.imul(hash, 33) ^ c.codePointAt(0)!) >>> 0;
  return `${s.source.length}-${hash.toString(36)}`;
};

export const readmeSnippet = (title: string, url: string): string => `[![${title.replace(/[[\]\\]/g, "\\$&")}](${url}.svg)](${url})`;
