/** What an agent opens when it wants to change a diagram: its changes, to keep or drop one by one. */
import { Effect, Schema } from "effect";
import { Command, Mount, UiSchema } from "effect/ui";
import { Html, HtmlCommand, HtmlSubscription } from "effect/ui/html";
import { isLoadFailure } from "../engine/load-failure.ts";
import { renderLiveDiagram, type RenderedDiagram } from "../engine/pipeline.ts";
import type { ColorMode } from "../engine/themes.ts";
import { ReviewBodySchema, type ReviewBody } from "../server/contract.ts";
import { decisionMessage } from "../story/decision.ts";
import { drawPlaced } from "../story/draw.ts";
import { isCurated, keyOf, nodeName, oneLine, type ElementKey } from "../story/elements.ts";
import { openReview } from "../story/open.ts";
import { applyReview, decide, reviewLines, type ReviewPlan } from "../story/review.ts";
import { keptPart, showParts } from "../story/show.ts";
import { SyncBrowserChrome } from "./browser-chrome.ts";
import { markBadge, plural, segmented } from "./kit.ts";
import { request } from "./remote.ts";
import { LOAD_FAILED, reloadWithFreshFiles, startOver } from "./recovery.ts";
import { DiagramStage, ElementKeySchema, PLAIN_STAGE } from "./stage.ts";
import { themeCssVars } from "./ui-theme.ts";
import { PartSchema } from "./views.ts";

const Mode = Schema.Literals(["dark", "light"]);
const Tab = Schema.Literals(["before", "changes", "after", "source"]);
const Named = Schema.Struct({ key: ElementKeySchema, name: Schema.String });
const Comment = Schema.Struct({ ...Named.fields, text: Schema.String });
const Plan = Schema.declare<ReviewPlan>((u): u is ReviewPlan => typeof u === "object" && u !== null && "changes" in u);

const OpenedSchema = Schema.Struct({
  plan: Plan,
  title: Schema.String,
  isNew: Schema.Boolean,
  beforeSvg: Schema.String,
  afterSvg: Schema.String,
  /** What differs, when both versions share one drawing. */
  parts: Schema.optional(Schema.Array(PartSchema)),
  /** Why they don't. */
  reason: Schema.optional(Schema.String),
  /** What can be commented on. */
  things: Schema.Array(Named),
});

const Message = UiSchema.TaggedEnum({
  Loaded: { review: ReviewBodySchema, decided: Schema.Boolean },
  Failed: { why: Schema.String },
  FilesMissing: {},
  ClickedReload: {},
  Opened: { opened: OpenedSchema },
  SystemChanged: { dark: Schema.Boolean },
  ChoseTab: { tab: Tab },
  Decided: { id: Schema.String, keep: Schema.Boolean },
  ClickedAll: {},
  DrewResult: { source: Schema.String, svg: Schema.String },
  Pointed: { id: Schema.optional(Schema.String) },
  Picked: { key: ElementKeySchema },
  TypedComment: { text: Schema.String },
  ClosedComment: { save: Schema.Boolean },
  RemovedComment: { at: Schema.Number },
  TypedMore: { text: Schema.String },
  ClickedApply: {},
  Sent: { message: Schema.String },
  NotSent: { why: Schema.String },
  Ignored: {},
});

const LoadReview = Command.make("LoadReview", { args: { id: Schema.String } }, ({ id }) =>
  request(`/api/reviews/${id}`, Schema.Struct({ review: ReviewBodySchema, decided: Schema.Boolean })).pipe(
    Effect.map((state) => Message.Loaded(state)),
    Effect.catch((e) =>
      Effect.succeed(
        Message.Failed({ why: e.status === 404 ? "There is no review here. Reviews are kept for a week." : `The review can’t be opened. ${e.message}` }),
      ),
    ),
  ),
);

/** The boxes of a diagram, which are what people have something to say about. */
const thingsIn = (d: RenderedDiagram | undefined): ReadonlyArray<{ readonly key: ElementKey; readonly name: string }> => {
  if (d === undefined || !isCurated(d)) return [];
  if (d.kind === "sequence") return d.model.actors.map((a) => ({ key: keyOf("actor", a.id), name: oneLine(a.label) }));
  if (d.kind === "er") return d.model.entities.map((e) => ({ key: keyOf("entity", e.id), name: oneLine(e.label) }));
  return d.model.nodes.filter((n) => n.label.trim() !== "").map((n) => ({ key: keyOf("node", n.id), name: nodeName(n, n.id) }));
};

const draw = (d: RenderedDiagram, source: string) =>
  isCurated(d) ? drawPlaced(d, d.engine, d.theme, source) : Effect.succeed(d.svg);

const OpenReview = Command.make(
  "OpenReview",
  { mode: "switch", args: { review: ReviewBodySchema, mode: Mode } },
  ({ review, mode }) =>
    Effect.gen(function* () {
      const options = { theme: review.theme, mode, dots: false, showLegend: false };
      const { plan, before, after, comparison, reason } = yield* openReview(review.before, review.after, options);
      const things = thingsIn(after);
      return Message.Opened({
        opened: {
          plan,
          title: after.title,
          isNew: before === undefined,
          beforeSvg: comparison?.beforeSvg ?? (before === undefined ? "" : yield* draw(before, plan.before)),
          afterSvg: comparison?.afterSvg ?? (yield* draw(after, plan.after)),
          parts: comparison?.parts,
          reason,
          things: [...things, ...thingsIn(before).filter((t) => !things.some((x) => x.key === t.key))],
        },
      });
    }).pipe(Effect.catch((e) => Effect.succeed(isLoadFailure(e) ? Message.FilesMissing() : Message.Failed({ why: `The proposed diagram can’t be drawn. ${e.message}` })))),
);

const StartOver = Command.make("StartOver", {}, () => Effect.promise(startOver).pipe(Effect.as(Message.Failed({ why: LOAD_FAILED }))));

const Reload = Command.make("Reload", {}, () => Effect.promise(reloadWithFreshFiles).pipe(Effect.as(Message.Ignored())));

/** Draws the mix that was chosen, for versions that can't share one drawing. */
const DrawResult = Command.make(
  "DrawResult",
  { mode: "switch", args: { source: Schema.String, theme: ReviewBodySchema.fields.theme, mode: Mode } },
  ({ source, theme, mode }) =>
    renderLiveDiagram(source, { theme, mode, dots: false, showLegend: false }).pipe(
      Effect.flatMap((d) => draw(d, source)),
      Effect.catch(() => Effect.succeed("")),
      Effect.map((svg) => Message.DrewResult({ source, svg })),
    ),
);

const SendDecision = Command.make(
  "SendDecision",
  { args: { id: Schema.String, source: Schema.String, message: Schema.String, kept: Schema.Number, dropped: Schema.Number, theme: ReviewBodySchema.fields.theme } },
  ({ id, theme, ...body }) =>
    Effect.gen(function* () {
      if (body.source.trim() !== "") {
        // Whatever was chosen gets saved over the file, so it has to be a diagram
        yield* renderLiveDiagram(body.source, { theme, mode: "light", dots: false, showLegend: false }).pipe(
          Effect.mapError((e) => ({ message: `The changes you kept don’t make a diagram together. ${e.message}` })),
        );
      }
      yield* request(`/api/reviews/${id}/decision`, Schema.Unknown, { method: "POST", body });
      return Message.Sent({ message: body.message });
    }).pipe(Effect.catch((e) => Effect.succeed(Message.NotSent({ why: e.message })))),
);

const drawMix = (
  { opened, review, mode }: { readonly opened?: typeof OpenedSchema.Type | undefined; readonly review?: ReviewBody | undefined; readonly mode: ColorMode },
  kept: ReadonlyArray<string>,
) =>
  opened === undefined || review === undefined || opened.parts !== undefined || kept.length === opened.plan.changes.length
    ? undefined
    : DrawResult.make({ source: applyReview(opened.plan, new Set(kept)), theme: review.theme, mode });

const CommentField = Html.ref("CommentField", "textarea");

export const ReviewPage = Html.component({
  name: "ReviewPage",
  props: Schema.Struct({ id: Schema.String }),
  model: Schema.Struct({
    review: Schema.optional(ReviewBodySchema),
    failure: Schema.optional(Schema.String),
    opened: Schema.optional(OpenedSchema),
    mode: Mode,
    tab: Tab,
    kept: Schema.Array(Schema.String),
    /** The chosen mix, drawn on its own, when the two versions can't share a drawing. */
    result: Schema.optional(Schema.Struct({ source: Schema.String, svg: Schema.String })),
    pointed: Schema.optional(Schema.String),
    draft: Schema.optional(Comment),
    comments: Schema.Array(Comment),
    more: Schema.String,
    /** What was sent. Empty when it was answered before this page opened. */
    sent: Schema.optional(Schema.String),
    problem: Schema.optional(Schema.String),
  }),
  message: Message,
}).make({
  init: ($) =>
    $.set({
      review: undefined,
      failure: undefined,
      opened: undefined,
      mode: window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
      tab: "changes",
      kept: [],
      result: undefined,
      pointed: undefined,
      draft: undefined,
      comments: [],
      more: "",
      sent: undefined,
      problem: undefined,
    }).run(LoadReview.make({ id: $.props.id })),
  update: {
    Loaded: ($, { review, decided }) =>
      $.evolve({ review, sent: decided ? "" : undefined }).run(OpenReview.make({ review, mode: $.model.mode })),
    Failed: ($, { why }) => $.evolve({ failure: why }),
    // A review that is open may have comments on it, so that one is never reloaded or taken away.
    FilesMissing: ($) => ($.model.opened === undefined ? $.run(StartOver.make()) : $.evolve({ problem: "Part of the app didn’t load. Your comments are still here." })),
    ClickedReload: ($) => $.run(Reload.make()),
    Opened: ($, { opened }) =>
      $.model.opened !== undefined
        ? $.evolve({ opened })
        : $.evolve({
            opened,
            kept: opened.plan.changes.map((c) => c.id),
            tab: opened.parts !== undefined ? "changes" : "after",
          }),
    SystemChanged: ($, { dark }) => {
      const mode = dark ? "dark" : "light";
      const { review } = $.model;
      if (mode === $.model.mode) return $.model;
      const next = $.evolve({ mode, result: undefined });
      return review === undefined ? next : next.run(OpenReview.make({ review, mode }));
    },
    ChoseTab: ($, { tab }) => $.evolve({ tab }),
    Decided: ($, { id, keep }) => {
      const { opened } = $.model;
      if (opened === undefined) return $.model;
      const kept = [...decide(opened.plan, new Set($.model.kept), id, keep)];
      const mix = drawMix($.model, kept);
      return mix === undefined ? $.evolve({ kept }) : $.evolve({ kept }).run(mix);
    },
    ClickedAll: ($) => {
      const kept = $.model.kept.length > 0 ? [] : ($.model.opened?.plan.changes ?? []).map((c) => c.id);
      const mix = drawMix($.model, kept);
      return mix === undefined ? $.evolve({ kept }) : $.evolve({ kept }).run(mix);
    },
    DrewResult: ($, result) => $.evolve({ result: { source: result.source, svg: result.svg } }),
    Pointed: ($, { id }) => $.evolve({ pointed: id }),
    Picked: ($, { key }) => {
      const thing = $.model.opened?.things.find((t) => t.key === key);
      if (thing === undefined || $.model.sent !== undefined) return $.model;
      return $.evolve({ draft: { ...thing, text: "" } }).run(HtmlCommand.focus(CommentField, () => Message.Ignored()));
    },
    TypedComment: ($, { text }) => ($.model.draft === undefined ? $.model : $.evolve({ draft: { ...$.model.draft, text } })),
    ClosedComment: ($, { save }) => {
      const { draft, comments } = $.model;
      const text = draft?.text.trim() ?? "";
      return $.evolve({ draft: undefined, comments: save && draft !== undefined && text !== "" ? [...comments, { ...draft, text }] : comments });
    },
    RemovedComment: ($, { at }) => $.evolve({ comments: $.model.comments.filter((_, i) => i !== at) }),
    TypedMore: ($, { text }) => $.evolve({ more: text }),
    ClickedApply: ($) => {
      const { opened, review, comments, more } = $.model;
      if (opened === undefined || review === undefined) return $.model;
      const kept = new Set($.model.kept);
      return $.evolve({ problem: undefined }).run(
        SendDecision.make({
          id: $.props.id,
          source: applyReview(opened.plan, kept),
          message: decisionMessage(opened.plan, kept, comments, more),
          kept: kept.size,
          dropped: opened.plan.changes.length - kept.size,
          theme: review.theme,
        }),
      );
    },
    Sent: ($, { message }) => $.evolve({ sent: message }),
    NotSent: ($, { why }) => $.evolve({ problem: why }),
    Ignored: ($) => $.model,
  },
  subscriptions: () => [HtmlSubscription.onMediaQuery("(prefers-color-scheme: dark)", (dark) => Message.SystemChanged({ dark }))],
  view: (h, model) => {
    const { review, opened, failure, tab, sent } = model;
    const vars = themeCssVars(review?.theme ?? "arc", model.mode);
    const page = h.div.class("review-page").style(vars).onMount(SyncBrowserChrome({ color: vars["--ui-canvas"]! }));
    if (failure !== undefined) {
      return page.children(
        h.main.class("story-problem").children(
          h.h1.children(failure === LOAD_FAILED ? "This review didn’t load" : "Nothing to review"),
          h.p.attr("role", "alert").children(failure),
          failure === LOAD_FAILED ? h.button.class("btn is-main").attr("type", "button").on("click", Message.ClickedReload()).children("Reload") : undefined,
        ),
      );
    }
    if (review === undefined || opened === undefined) return page.children(h.main.class("story-problem").attr("aria-busy", "true"));

    const { plan, parts } = opened;
    const kept = new Set(model.kept);
    const from = review.from.trim() || "Your agent";
    const answered = sent !== undefined;
    /** Answered before this page opened. What was chosen is only told to the agent, so nothing here may look like a choice. */
    const unknown = sent === "";
    const shown = parts === undefined || tab === "source" ? undefined : showParts(parts, tab, keptPart(plan.changes, kept));
    const pointed = plan.changes.find((c) => c.id === model.pointed);
    const resultSvg = kept.size === plan.changes.length ? opened.afterSvg : (model.result?.svg ?? "");
    const svg = tab === "before" ? opened.beforeSvg : parts !== undefined ? opened.afterSvg : resultSvg;
    const tabs = (
      [
        ["before", "Today"],
        ["changes", "Changes"],
        ["after", unknown ? "Suggested" : "Result"],
        ["source", "Mermaid"],
      ] as const
    ).filter(([t]) => (t === "before" ? !opened.isNew : t === "changes" ? parts !== undefined : true));

    const picture = () =>
      tab === "source"
        ? h.div
            .class("review-source")
            .attrs({ tabindex: "0", role: "region", "aria-label": "Mermaid, with the changes marked" })
            .children(
              ...reviewLines(plan, kept).map((line) =>
                h.div
                  .class(`is-${line.mark}`)
                  .children(line.mark === "added" ? "+ " : line.mark === "removed" ? "− " : "  ", line.text),
              ),
            )
        : svg === ""
          ? h.p.class("views-empty").attr("role", "status").children(kept.size === 0 && opened.isNew ? "Nothing will be saved." : "The changes you kept don’t make a diagram together.")
          : h.div.class("stage").onMount(
              DiagramStage({
                ...PLAIN_STAGE,
                ...(shown ?? {}),
                svg,
                oldSvg: opened.beforeSvg,
                outlined: pointed !== undefined && shown !== undefined ? pointed.parts : [],
                pins: model.comments.map((c, i) => ({ key: c.key, text: String(i + 1) })),
                pickable: answered ? [] : opened.things.map((t) => ({ key: t.key, name: `Comment on ${t.name}` })),
              }).pipe(Mount.map((event) => Message.Picked({ key: event.key }))),
            );

    return page.children(
      h.header.children(
        h.h1.children(opened.title),
        h.p.children(
          opened.isNew
            ? `${from} drew this for ${review.file}`
            : `${from} suggests ${plural(plan.changes.length, "change")} to ${review.file}`,
        ),
      ),
      h.main.children(
        segmented(h, "Show", tabs, tab, (t) => Message.ChoseTab({ tab: t })),
        picture(),
        h.p
          .class("review-tip")
          .children(opened.reason ?? (tab !== "source" && opened.things.length > 0 && !answered ? "Select a box to comment on it." : "")),
      ),
      h.aside.attr("aria-label", unknown ? "Suggested changes" : "Your decision").children(
        h.ol.class("review-changes").children(
          ...plan.changes.map((c) => {
            const keeps = kept.has(c.id);
            const missing = c.needs.map((id) => plan.changes.find((x) => x.id === id)).find((x) => x !== undefined && !kept.has(x.id));
            const why = !keeps && missing !== undefined ? `Can’t stand without “${missing.title}”.` : c.why;
            const choice = (keep: boolean) =>
              h.button
                .attrs({ type: "button", "aria-pressed": `${keeps === keep}`, "aria-label": `${keep ? "Keep" : "Drop"}: ${c.title}` })
                .disabled(answered)
                .on("click", Message.Decided({ id: c.id, keep }))
                .children(keep ? "Keep" : "Drop");
            return h.li
              .class(!keeps && "is-dropped")
              .on("pointerenter", ({ pointerType }) => (pointerType === "mouse" ? Message.Pointed({ id: c.id }) : undefined))
              .on("pointerleave", ({ pointerType }) => (pointerType === "mouse" ? Message.Pointed({ id: undefined }) : undefined))
              .on("click", ({ pointerType }) =>
                pointerType === "mouse" ? undefined : Message.Pointed({ id: model.pointed === c.id ? undefined : c.id }),
              )
              .children(
                markBadge(h, c.mark),
                h.div.children(
                  h.h2.children(c.title),
                  why !== "" ? h.p.children(why) : undefined,
                  unknown ? undefined : h.div.class("keep-drop").children(choice(true), choice(false)),
                ),
              );
          }),
        ),
        unknown ? undefined : h.section.class("review-notes").children(
          h.h2.children(h.label.attr("for", "review-more").children(`Tell ${from} anything else`)),
          model.comments.length > 0
            ? h.ol.children(
                ...model.comments.map((c, at) =>
                  h.li.children(
                    h.b.children(`${c.name}: `),
                    c.text,
                    answered
                      ? undefined
                      : h.button
                          .attrs({ type: "button", "aria-label": `Remove the comment on ${c.name}` })
                          .on("click", Message.RemovedComment({ at }))
                          .children("Remove"),
                  ),
                ),
              )
            : undefined,
          h.textarea
            .attrs({ id: "review-more", placeholder: "For example: name the queue after the team that owns it", maxlength: "4000" })
            .disabled(answered)
            .value(model.more)
            .on("input", ({ value }) => Message.TypedMore({ text: value })),
        ),
        h.footer.children(
          model.problem !== undefined ? h.p.class("share-failure").attr("role", "alert").children(model.problem) : undefined,
          answered
            ? h.div.class("review-done").attr("role", "status").children(
                h.h2.children(unknown ? "This review has been answered" : `Sent to ${from}`),
                h.p.children(
                  unknown
                    ? `This shows what ${from} suggested, not what was kept. Only the first answer counts, so nothing here can be changed any more.`
                    : kept.size === 0
                      ? `${review.file} stays as it is. You can close this page.`
                      : `${from} saves ${review.file} and carries on. You can close this page.`,
                ),
                unknown ? undefined : h.pre.children(sent),
              )
            : h.div.class("review-buttons").children(
                h.button.class("btn").attr("type", "button").on("click", Message.ClickedAll()).children(kept.size > 0 ? "Drop all" : "Keep all"),
                h.button
                  .class("btn is-main")
                  .attr("type", "button")
                  .disabled(h.isRunning(SendDecision))
                  .on("click", Message.ClickedApply())
                  .children(
                    kept.size === 0
                      ? opened.isNew ? "Don’t save it" : "Keep today’s version"
                      : opened.isNew ? `Save as ${review.file}` : `Apply ${plural(kept.size, "change")}`,
                  ),
              ),
        ),
      ),
      h.dialog
        .class("review-ask")
        .attr("aria-label", model.draft !== undefined ? `Comment on ${model.draft.name}` : "Comment")
        .modal(model.draft !== undefined)
        .on("cancel", Message.ClosedComment({ save: false }))
        .children(
          h.label.attr("for", "review-comment").children(`Comment on ${model.draft?.name ?? ""}`),
          h.textarea
            .ref(CommentField)
            .attrs({ id: "review-comment", maxlength: "1000" })
            .value(model.draft?.text ?? "")
            .on("input", ({ value }) => Message.TypedComment({ text: value }))
            .on("keydown", ({ key, shift, composing }) => (key === "Enter" && !shift && !composing ? Message.ClosedComment({ save: true }) : undefined), {
              preventDefault: true,
            }),
          h.div.children(
            h.button.class("btn").attr("type", "button").on("click", Message.ClosedComment({ save: false })).children("Cancel"),
            h.button.class("btn is-main").attr("type", "button").on("click", Message.ClosedComment({ save: true })).children("Add comment"),
          ),
        ),
    );
  },
});
