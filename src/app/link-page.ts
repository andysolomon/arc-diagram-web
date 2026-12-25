/** What a shared link opens: the diagram beside its story, for someone who has never seen this app. */
import { Effect, Queue, Schema, Stream } from "effect";
import { Command, Component, Mount, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { isLoadFailure } from "../engine/load-failure.ts";
import { renderDiagramText, renderLiveDiagram } from "../engine/pipeline.ts";
import type { ColorMode, ThemeName } from "../engine/themes.ts";
import { LinkBodySchema } from "../server/contract.ts";
import { drawPlaced } from "../story/draw.ts";
import { isCurated } from "../story/elements.ts";
import { walkSteps } from "../story/steps.ts";
import { SyncBrowserChrome } from "./browser-chrome.ts";
import { CopyText, textDrawing } from "./kit.ts";
import { encodeStateToHash } from "./persistence.ts";
import { readmeSnippet, request } from "./remote.ts";
import { LOAD_FAILED, reloadWithFreshFiles, startOver } from "./recovery.ts";
import { DiagramStage, noPicks, PLAIN_STAGE } from "./stage.ts";
import { themeCssVars } from "./ui-theme.ts";
import { StepSchema } from "./views.ts";

const Mode = Schema.Literals(["dark", "light"]);
const Drawn = Schema.Struct({
  mode: Mode,
  svg: Schema.String,
  /** The same drawing for the other kind of reader. */
  otherSvg: Schema.String,
  steps: Schema.Array(StepSchema),
  text: Schema.String,
});

const Message = UiSchema.TaggedEnum({
  Loaded: { link: LinkBodySchema },
  Failed: { why: Schema.String },
  ClickedReload: {},
  Drew: { drawn: Drawn },
  Reached: { step: Schema.Number },
  Asked: { step: Schema.Number },
  ClickedMode: {},
  SystemChanged: { dark: Schema.Boolean },
  ClickedCopy: { text: Schema.String, done: Schema.String },
  Copied: { said: Schema.String },
  ToastEnded: {},
});

const LoadLink = Command.make("LoadLink", { args: { id: Schema.String } }, ({ id }) =>
  request(`/api/links/${id}`, LinkBodySchema).pipe(
    Effect.map((link) => Message.Loaded({ link })),
    Effect.catch((e) =>
      Effect.succeed(
        Message.Failed({ why: e.status === 404 ? "There is no diagram here. The link may have been deleted." : `The diagram can’t be opened. ${e.message}` }),
      ),
    ),
  ),
);

const DrawLink = Command.make(
  "DrawLink",
  { mode: "switch", args: { source: Schema.String, theme: LinkBodySchema.fields.theme, mode: Mode } },
  ({ source, theme, mode }) =>
    Effect.gen(function* () {
      const drawIn = (as: ColorMode) =>
        Effect.gen(function* () {
          const drawn = yield* renderLiveDiagram(source, { theme, mode: as, dots: false, showLegend: false });
          return { drawn, svg: isCurated(drawn) ? yield* drawPlaced(drawn, drawn.engine, drawn.theme, source) : drawn.svg };
        });
      const { drawn, svg } = yield* drawIn(mode);
      const other = yield* drawIn(mode === "dark" ? "light" : "dark");
      return Message.Drew({
        drawn: {
          mode,
          svg,
          otherSvg: other.svg,
          steps: isCurated(drawn) ? walkSteps(drawn, source) : [],
          text: renderDiagramText(drawn, { charset: "unicode", color: false })?.replace(/\n+$/, "") ?? "",
        },
      });
    }).pipe(
      Effect.catch((e) =>
        isLoadFailure(e)
          ? Effect.promise(startOver).pipe(Effect.as(Message.Failed({ why: LOAD_FAILED })))
          : Effect.succeed(Message.Failed({ why: `The diagram can’t be drawn. ${e.message}` })),
      ),
    ),
);

const Reload = Command.make("Reload", {}, () => Effect.promise(reloadWithFreshFiles).pipe(Effect.as(Component.noop)));

const isNarrow = (): boolean => window.innerWidth <= 860;
/** How far down the window a step has to be to count as the one being read. On a phone the drawing covers the top. */
const readingLine = (): number => window.innerHeight * (isNarrow() ? 0.62 : 0.4);

/** Says which step is being read as the page scrolls: -1 before the first is reached. */
const WatchSteps = Mount.makeStream("WatchSteps", {}, (list: HTMLElement) =>
  Stream.callback<number>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const off = new AbortController();
        const look = () => {
          const items = [...list.children];
          const line = readingLine();
          const near = items.map((li) => Math.abs(li.getBoundingClientRect().top + 24 - line));
          const above = (items[0]?.getBoundingClientRect().top ?? 0) + 24 > line + 40;
          Queue.offerUnsafe(queue, above ? -1 : near.indexOf(Math.min(...near)));
        };
        window.addEventListener("scroll", look, { passive: true, signal: off.signal });
        window.addEventListener("resize", look, { signal: off.signal });
        look();
        return off;
      }),
      (off) => Effect.sync(() => off.abort()),
    ),
  ),
);

const ScrollToStep = Command.make("ScrollToStep", { args: { step: Schema.Number } }, ({ step }) =>
  Effect.sync(() => {
    const li = document.querySelectorAll(".story-steps > li")[step];
    if (li === undefined) return Component.noop;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({
      top: window.scrollY + li.getBoundingClientRect().top + 24 - readingLine(),
      behavior: still ? "auto" : "smooth",
    });
    return Component.noop;
  }),
);

const EndToast = Command.make("EndToast", { mode: "switch" }, () => Effect.sleep("2400 millis").pipe(Effect.as(Message.ToastEnded())));

const asImage = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export const LinkPage = Html.component({
  name: "LinkPage",
  props: Schema.Struct({ id: Schema.String }),
  model: Schema.Struct({
    link: Schema.optional(LinkBodySchema),
    failure: Schema.optional(Schema.String),
    drawn: Schema.optional(Drawn),
    mode: Mode,
    /** Whether the reader chose the mode, which then no longer follows their system. */
    chosen: Schema.Boolean,
    step: Schema.Number,
    toast: Schema.optional(Schema.String),
  }),
  message: Message,
}).make({
  init: ($) =>
    $.set({
      link: undefined,
      failure: undefined,
      drawn: undefined,
      mode: window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
      chosen: false,
      step: -1,
      toast: undefined,
    }).run(LoadLink.make({ id: $.props.id })),
  update: {
    Loaded: ($, { link }) => {
      const mode = link.mode === "auto" ? $.model.mode : link.mode;
      return $.evolve({ link, mode, chosen: link.mode !== "auto" }).run(DrawLink.make({ source: link.source, theme: link.theme, mode }));
    },
    Failed: ($, { why }) => $.evolve({ failure: why }),
    ClickedReload: ($) => $.run(Reload.make()),
    Drew: ($, { drawn }) => $.evolve({ drawn }),
    Reached: ($, { step }) => (step === $.model.step ? $.model : $.evolve({ step })),
    Asked: ($, { step }) => $.run(ScrollToStep.make({ step })),
    ClickedMode: ($) => {
      const mode = $.model.mode === "dark" ? "light" : "dark";
      const { link } = $.model;
      const next = $.evolve({ mode, chosen: true });
      return link === undefined ? next : next.run(DrawLink.make({ source: link.source, theme: link.theme, mode }));
    },
    SystemChanged: ($, { dark }) => {
      const mode = dark ? "dark" : "light";
      const { link } = $.model;
      if ($.model.chosen || mode === $.model.mode) return $.model;
      const next = $.evolve({ mode });
      return link === undefined ? next : next.run(DrawLink.make({ source: link.source, theme: link.theme, mode }));
    },
    ClickedCopy: ($, args) => $.run(CopyText.make(args).pipe(Command.map((said) => Message.Copied({ said })))),
    Copied: ($, { said }) => $.evolve({ toast: said }).run(EndToast.make()),
    ToastEnded: ($) => $.evolve({ toast: undefined }),
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.onMediaQuery("(prefers-color-scheme: dark)", (dark) => Message.SystemChanged({ dark })),
    HtmlSubscription.onDocument("keydown", ({ key, editable, meta, ctrl, alt }) => {
      const last = (model.drawn?.steps.length ?? 0) - 1;
      if (editable || meta || ctrl || alt || last < 0) return undefined;
      if (key === "ArrowRight") return Message.Asked({ step: Math.min(last, model.step + 1) });
      if (key === "ArrowLeft") return Message.Asked({ step: Math.max(0, model.step - 1) });
      return undefined;
    }),
  ],
  view: (h, model) => {
    const { link, drawn, failure } = model;
    const theme: ThemeName = link?.theme ?? "arc";
    const vars = themeCssVars(theme, model.mode);
    const page = h.div.class("story-page").style(vars).onMount(SyncBrowserChrome({ color: vars["--ui-canvas"]! }));

    if (failure !== undefined) {
      return page.children(
        h.main.class("story-problem").children(
          h.h1.children(failure === LOAD_FAILED ? "This diagram didn’t load" : "Nothing to show"),
          h.p.attr("role", "alert").children(failure),
          failure === LOAD_FAILED
            ? h.button.class("btn is-main").attr("type", "button").on("click", Message.ClickedReload()).children("Reload")
            : h.a.class("btn is-main").attr("href", "/").children("Draw a diagram"),
        ),
      );
    }
    if (link === undefined || drawn === undefined) {
      return page.children(h.main.class("story-problem").attr("aria-busy", "true").children(link !== undefined ? h.h1.children(link.title) : undefined));
    }

    const url = `${location.origin}/d/${h.props.id}`;
    const step = drawn.steps[model.step];
    const copy = (label: string, text: string, done: string) =>
      h.button.class("btn").attr("type", "button").on("click", Message.ClickedCopy({ text, done })).children(label);
    const editor = `/${encodeStateToHash({
      source: link.source,
      activeExampleId: "custom",
      theme: link.theme,
      polarity: link.mode,
      dots: true,
      showLegend: true,
    })}`;
    const [light, dark] = drawn.mode === "light" ? [drawn.svg, drawn.otherSvg] : [drawn.otherSvg, drawn.svg];

    return page.children(
      h.nav.class("story-top").attr("aria-label", "Page").children(
        h.button
          .class("btn")
          .attr("type", "button")
          .on("click", Message.ClickedMode())
          .children(model.mode === "dark" ? "Light" : "Dark"),
        h.a.class("btn is-main").attr("href", editor).children("Open in the editor"),
      ),
      h.main.class("story-read", drawn.steps.length === 0 && "is-whole").children(
        h.header.class("story-head").children(
          h.h1.children(link.title),
          link.description !== "" ? h.p.children(link.description) : undefined,
          drawn.steps.length > 0 ? h.p.children("Scroll to follow it", h.span.class("story-keys").children(", or use the arrow keys"), ".") : undefined,
        ),
        drawn.steps.length > 0
          ? h.ol
              .class("story-steps")
              .onMount(WatchSteps().pipe(Mount.map((at) => Message.Reached({ step: at }))))
              .children(
                ...drawn.steps.map((s, i) =>
                  h.li
                    .class(i === Math.max(0, model.step) && "is-on")
                    .attr("aria-current", i === model.step ? "step" : undefined)
                    .on("click", Message.Asked({ step: i }))
                    .children(h.h2.children(s.title), s.detail.length > 0 ? h.p.children(s.detail) : undefined),
                ),
              )
          : undefined,
        h.div
          .class("story-pic stage")
          .onMount(
            DiagramStage({
              ...PLAIN_STAGE,
              svg: drawn.svg,
              active: step?.active ?? [],
              along: step?.along ?? "",
              gestures: drawn.steps.length === 0,
            }).pipe(noPicks),
          ),
      ),
      h.section.class("story-any").children(
        h.h2.children("Paste the link and the drawing comes with it"),
        h.p.children("One diagram, redrawn to suit wherever it lands."),
        h.div.class("story-places").children(
          h.figure.style(themeCssVars(theme, "light")).children(
            h.div.class("place-chat").children(
              h.span.class("place-url").children(url.replace(/^https?:\/\//, "")),
              h.div.class("place-card").children(
                h.img.attrs({ src: asImage(light), alt: "" }),
                h.p.children(h.b.children(link.title), h.small.children(link.description)),
              ),
            ),
            h.figcaption.children(h.b.children("In a chat"), copy("Copy link", url, "Link copied")),
          ),
          h.figure.style(themeCssVars(theme, link.mode === "light" ? "light" : "dark")).children(
            h.div.class("place-readme").children(
              h.h3.children("README"),
              h.img.attrs({ src: asImage(link.mode === "light" ? light : dark), alt: link.title }),
            ),
            h.figcaption.children(
              h.b.children(link.mode === "auto" ? "In a README, in the reader’s own mode" : "In a README"),
              copy("Copy snippet", readmeSnippet(link.title, url), "Snippet copied"),
            ),
          ),
          drawn.text !== ""
            ? h.figure.class("is-wide").children(
                h.div.class("place-text").children(textDrawing(h, drawn.text, "The diagram as text")),
                h.figcaption.children(
                  h.b.children("In a commit, a code comment or a terminal"),
                  copy("Copy text", drawn.text, "Text copied"),
                ),
              )
            : undefined,
        ),
      ),
      model.toast !== undefined ? h.div.class("toast-pill").attr("role", "status").children(model.toast) : undefined,
    );
  },
});
