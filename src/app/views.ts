/** Walk, Compare and Text: the other three ways to look at the diagram on the canvas. */
import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { isLoadFailure } from "../engine/load-failure.ts";
import { renderDiagramText, renderLiveDiagram } from "../engine/pipeline.ts";
import { cannotCompare, compareDiagrams } from "../story/compare.ts";
import { drawPlaced } from "../story/draw.ts";
import { isCurated } from "../story/elements.ts";
import { showParts, type Showing } from "../story/show.ts";
import { walkSteps } from "../story/steps.ts";
import { CopyText, markBadge, plainText, plural, segmented, TEXT_CHARSETS, textDrawing } from "./kit.ts";
import { DiagramStage, ElementKeySchema, noPicks, PLAIN_STAGE } from "./stage.ts";
import { LOAD_FAILED } from "./recovery.ts";

export const ViewSchema = Schema.Literals(["edit", "walk", "compare", "text"]);
export type View = typeof ViewSchema.Type;
export const VIEWS: ReadonlyArray<readonly [View, string]> = [
  ["edit", "Edit"],
  ["walk", "Walk"],
  ["compare", "Compare"],
  ["text", "Text"],
];

const Theme = Schema.Literals(["arc", "chalk", "amber", "cobalt", "ink"]);
const Mode = Schema.Literals(["dark", "light"]);
const Mark = Schema.Literals(["added", "removed", "changed"]);

export const StepSchema = Schema.Struct({
  title: Schema.String,
  detail: Schema.String,
  active: Schema.Array(ElementKeySchema),
  along: Schema.optional(ElementKeySchema),
});
export const PartSchema = Schema.Struct({
  key: ElementKeySchema,
  mark: Mark,
  name: Schema.String,
  detail: Schema.optional(Schema.String),
  ids: Schema.Array(Schema.String),
});

const Opened = UiSchema.TaggedEnum({
  Nothing: { why: Schema.String },
  Walk: { svg: Schema.String, steps: Schema.Array(StepSchema) },
  Compare: { beforeSvg: Schema.String, afterSvg: Schema.String, parts: Schema.Array(PartSchema) },
  Text: { colour: Schema.String, unicode: Schema.String, ascii: Schema.String },
});

const Props = Schema.Struct({
  view: Schema.Literals(["walk", "compare", "text"]),
  source: Schema.String,
  /** The version to compare with: the one that was opened. */
  baseline: Schema.String,
  theme: Theme,
  mode: Mode,
});

const Message = UiSchema.TaggedEnum({
  Changed: {},
  Opened: { opened: Opened },
  Stepped: { by: Schema.Number },
  Showed: { showing: Schema.Literals(["before", "changes", "after"]) },
  Pointed: { key: Schema.optional(ElementKeySchema) },
  ChoseCharset: { charset: Schema.Literals(["colour", "unicode", "ascii"]) },
  ClickedCopy: {},
  Copied: { said: Schema.String },
  ClickedCompareFromHere: {},
});

export const ViewsEvents = UiSchema.TaggedEnum({
  Said: { text: Schema.String },
  /** Compare with how the diagram is now from here on. */
  ComparedFromHere: {},
});

const Open = Command.make("OpenView", { mode: "switch", args: Props.fields }, ({ view, source, baseline, theme, mode }) =>
  Effect.gen(function* () {
    const options = { theme, mode, dots: false, showLegend: false };
    const now = yield* renderLiveDiagram(source, options);
    if (!isCurated(now)) {
      const why = {
        walk: "This type of diagram has no steps to walk through yet.",
        compare: "This type of diagram can only be compared as Mermaid.",
        text: "This type of diagram has no text version yet.",
      }[view];
      return Opened.Nothing({ why });
    }
    if (view === "text") {
      const draw = (charset: "unicode" | "ascii", color: boolean) => renderDiagramText(now, { charset, color }) ?? "";
      return Opened.Text({ colour: draw("unicode", true), unicode: draw("unicode", false), ascii: draw("ascii", false) });
    }
    if (view === "walk") {
      const steps = walkSteps(now, source);
      if (steps.length === 0) return Opened.Nothing({ why: "Connect two boxes and there will be something to walk through." });
      return Opened.Walk({ svg: yield* drawPlaced(now, now.engine, now.theme, source), steps });
    }
    if (source === baseline) {
      return Opened.Nothing({ why: "Nothing has changed since you opened this diagram. Edit it, then come back to see what is different." });
    }
    const was = yield* renderLiveDiagram(baseline, options).pipe(Effect.option);
    if (was._tag === "None") return Opened.Nothing({ why: "The version you started from has a mistake in it, so it can’t be drawn." });
    const reason = cannotCompare(was.value, now);
    if (reason !== undefined || !isCurated(was.value)) return Opened.Nothing({ why: reason ?? "These versions can’t be compared." });
    const comparison = yield* compareDiagrams(was.value, now, source).pipe(Effect.option);
    if (comparison._tag === "None") return Opened.Nothing({ why: "The two versions don’t fit in one drawing." });
    const { beforeSvg, afterSvg, parts } = comparison.value;
    if (parts.length === 0) return Opened.Nothing({ why: "Only the Mermaid text is different. The drawing is the same." });
    return Opened.Compare({ beforeSvg, afterSvg, parts });
  }).pipe(
    Effect.catch((e) => Effect.succeed(Opened.Nothing({ why: isLoadFailure(e) ? LOAD_FAILED : `The Mermaid has a mistake in it: ${e.message}` }))),
    Effect.map((opened) => Message.Opened({ opened })),
  ),
);

const SHOWINGS: ReadonlyArray<readonly [Showing, string]> = [
  ["before", "Before"],
  ["changes", "Changes"],
  ["after", "After"],
];

export const DiagramViews = Html.component({
  name: "DiagramViews",
  props: Props,
  model: Schema.Struct({
    opened: Schema.optional(Opened),
    step: Schema.Number,
    showing: Schema.Literals(["before", "changes", "after"]),
    pointed: Schema.optional(ElementKeySchema),
    charset: Schema.Literals(["colour", "unicode", "ascii"]),
  }),
  message: Message,
  events: ViewsEvents,
}).make({
  init: ($) =>
    $.set({ opened: undefined, step: 0, showing: "changes", pointed: undefined, charset: "colour" }).run(Open.make($.props)),
  onPropsChange: () => Message.Changed(),
  update: {
    Changed: ($) => $.run(Open.make($.props)),
    Opened: ($, { opened }) =>
      $.evolve({
        opened,
        pointed: undefined,
        step: opened._tag === "Walk" ? Math.min($.model.step, opened.steps.length - 1) : $.model.step,
      }),
    Stepped: ($, { by }) =>
      $.model.opened?._tag === "Walk"
        ? $.evolve({ step: Math.max(0, Math.min($.model.opened.steps.length - 1, $.model.step + by)) })
        : $.model,
    Showed: ($, { showing }) => $.evolve({ showing }),
    Pointed: ($, { key }) => $.evolve({ pointed: key }),
    ChoseCharset: ($, { charset }) => $.evolve({ charset }),
    ClickedCopy: ($) =>
      $.model.opened?._tag === "Text"
        ? $.run(
            CopyText.make({
              text: $.model.opened[$.model.charset === "ascii" ? "ascii" : "unicode"].replace(/\n+$/, ""),
              done: "Text copied",
            }).pipe(Command.map((said) => Message.Copied({ said }))),
          )
        : $.model,
    Copied: ($, { said }) => $.emit(ViewsEvents.Said({ text: said })),
    ClickedCompareFromHere: ($) => $.emit(ViewsEvents.ComparedFromHere()),
  },
  subscriptions: ({ props }) =>
    props.view === "walk"
      ? [
          HtmlSubscription.onDocument("keydown", ({ key, editable, meta, ctrl, alt, modal }) =>
            editable || meta || ctrl || alt || modal
              ? undefined
              : key === "ArrowRight"
                ? Message.Stepped({ by: 1 })
                : key === "ArrowLeft"
                  ? Message.Stepped({ by: -1 })
                  : undefined,
          ),
        ]
      : [],
  view: (h, model) => {
    const { opened } = model;
    const { view } = h.props;
    if (opened === undefined || (opened._tag !== "Nothing" && opened._tag.toLowerCase() !== view)) {
      return h.div.class("views").attr("aria-busy", "true");
    }
    if (opened._tag === "Nothing") {
      return h.div.class("views").children(h.p.class("views-empty").attr("role", "status").children(opened.why));
    }

    if (opened._tag === "Walk") {
      const step = opened.steps[model.step]!;
      const arrow = (by: -1 | 1) =>
        h.button
          .class("round-btn")
          .attrs({ type: "button", "aria-label": by < 0 ? "Previous step" : "Next step" })
          .disabled(by < 0 ? model.step === 0 : model.step === opened.steps.length - 1)
          .on("click", Message.Stepped({ by }))
          .children(by < 0 ? "←" : "→");
      return h.div.class("views").children(
        h.div
          .class("stage")
          .onMount(DiagramStage({ ...PLAIN_STAGE, svg: opened.svg, active: step.active, along: step.along ?? "" }).pipe(noPicks)),
        h.div.class("views-bar walk-card").children(
          arrow(-1),
          h.div.attr("aria-live", "polite").children(
            h.p.class("walk-count").children(`Step ${model.step + 1} of ${opened.steps.length}`),
            h.h2.children(step.title),
            step.detail.length > 0 ? h.p.children(step.detail) : undefined,
          ),
          arrow(1),
        ),
      );
    }

    if (opened._tag === "Compare") {
      const shown = showParts(opened.parts, model.showing);
      const named = opened.parts.filter((p) => p.name.length > 0);
      const count = (mark: (typeof named)[number]["mark"]) => named.filter((p) => p.mark === mark).length;
      return h.div.class("views has-list").children(
        h.div.class("stage").onMount(
          DiagramStage({
            ...PLAIN_STAGE,
            ...shown,
            svg: model.showing === "before" ? opened.beforeSvg : opened.afterSvg,
            old: [],
            outlined: model.pointed !== undefined ? [model.pointed] : [],
          }).pipe(noPicks),
        ),
        h.aside.class("change-list").attr("aria-label", "What is different").children(
          h.ul.children(
            ...named.map((p) =>
              h.li
                .class(model.pointed === p.key && "is-on")
                .on("pointerenter", ({ pointerType }) => (pointerType === "mouse" ? Message.Pointed({ key: p.key }) : undefined))
                .on("pointerleave", ({ pointerType }) => (pointerType === "mouse" ? Message.Pointed({ key: undefined }) : undefined))
                .on("click", ({ pointerType }) =>
                  pointerType === "mouse" ? undefined : Message.Pointed({ key: model.pointed === p.key ? undefined : p.key }),
                )
                .children(
                  markBadge(h, p.mark),
                  h.div.children(
                    h.b.children(p.name),
                    p.detail !== undefined ? h.p.children(p.detail) : undefined,
                  ),
                ),
            ),
          ),
        ),
        h.div.class("views-bar").children(
          segmented(h, "Version", SHOWINGS, model.showing, (showing) => Message.Showed({ showing })),
          h.p
            .class("views-count")
            .children(
              [
                count("added") > 0 ? `${count("added")} added` : "",
                count("removed") > 0 ? `${count("removed")} removed` : "",
                count("changed") > 0 ? `${count("changed")} changed` : "",
              ]
                .filter((t) => t.length > 0)
                .join(", "),
            ),
          h.button
            .class("btn")
            .attrs({ type: "button", title: "Treat the diagram as it is now as the old version" })
            .on("click", Message.ClickedCompareFromHere())
            .children("Compare from here"),
        ),
      );
    }

    return h.div.class("views").children(
      h.div
        .class("text-scroll")
        .attrs({ tabindex: "0", role: "region", "aria-label": "Diagram as text" })
        .children(textDrawing(h, opened[model.charset], `The diagram drawn in ${plural(plainText(opened.unicode).split("\n").length, "line")} of text`)),
      h.div.class("views-bar").children(
        segmented(h, "Characters", TEXT_CHARSETS, model.charset, (charset) => Message.ChoseCharset({ charset })),
        h.button.class("btn is-main").attr("type", "button").on("click", Message.ClickedCopy()).children("Copy text"),
      ),
    );
  },
});
