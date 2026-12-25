/** What the app, the Worker and the `arc-diagram` command say to each other. */
import { Schema } from "effect";
import { THEME_NAMES, type ThemeName } from "../engine/themes.ts";

export const MAX_SOURCE = 64_000;
/** D1 holds two megabytes in a row, so a link's pictures and source have to fit in that together. */
export const MAX_SVG = 700_000;
export const MAX_PNG = 700_000;
export const MAX_TEXT = 200_000;
export const REVIEW_DAYS = 7;

const Source = Schema.String.pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_SOURCE)));
const Short = Schema.String.pipe(Schema.check(Schema.isMaxLength(300)));
const Prose = Schema.String.pipe(Schema.check(Schema.isMaxLength(20_000)));
const Theme = Schema.Literals(THEME_NAMES as readonly [ThemeName, ...Array<ThemeName>]);
const Mode = Schema.Literals(["dark", "light", "auto"]);

export const LinkBodySchema = Schema.Struct({
  title: Short,
  description: Short,
  source: Source,
  theme: Theme,
  mode: Mode,
});
export type LinkBody = typeof LinkBodySchema.Type;

/** A link and the pictures of it, drawn by whoever makes it: a Worker has no room for a layout engine. */
export const LinkUploadSchema = Schema.Struct({
  ...LinkBodySchema.fields,
  svg: Schema.optional(Schema.String.pipe(Schema.check(Schema.isMaxLength(MAX_SVG)))),
  text: Schema.optional(Schema.String.pipe(Schema.check(Schema.isMaxLength(MAX_TEXT)))),
  /** Base64. */
  png: Schema.optional(Schema.String.pipe(Schema.check(Schema.isMaxLength(Math.ceil(MAX_PNG / 3) * 4)))),
});
export type LinkUpload = typeof LinkUploadSchema.Type;

export const ReviewBodySchema = Schema.Struct({
  /** The file under review, by name only. */
  file: Short,
  /** Who drew the proposal, such as `Claude`. */
  from: Short,
  /** The version in the file now. Empty for a new diagram. */
  before: Schema.String.pipe(Schema.check(Schema.isMaxLength(MAX_SOURCE))),
  after: Source,
  theme: Theme,
});
export type ReviewBody = typeof ReviewBodySchema.Type;

export const DecisionSchema = Schema.Struct({
  /** The diagram as it should be saved. */
  source: Schema.String.pipe(Schema.check(Schema.isMaxLength(MAX_SOURCE))),
  /** What was kept, dropped and said, in words for the agent. */
  message: Prose,
  kept: Schema.Number,
  dropped: Schema.Number,
});
export type Decision = typeof DecisionSchema.Type;

/** What making a link or a review answers with. The token is shown once and only its hash is stored. */
export interface Created {
  readonly id: string;
  readonly url: string;
  readonly token: string;
}

export interface ReviewState {
  readonly review: ReviewBody;
  readonly decided: boolean;
}
