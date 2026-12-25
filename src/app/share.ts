/** The Share panel: a link to a page anyone can open, a picture for a README, and text for everywhere else. */
import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { renderDiagramText, renderLiveDiagram } from "../engine/pipeline.ts";
import * as Icons from "./icons.ts";
import { CopyText, segmented, textDrawing } from "./kit.ts";
import { encodeStateToHash } from "./persistence.ts";
import {
  CreatedSchema,
  drawForLink,
  forgetLink,
  linkFingerprint,
  ownLink,
  OwnLinkSchema,
  readmeSnippet,
  rememberLink,
  RemoteError,
  request,
} from "./remote.ts";

const TabSchema = Schema.Literals(["link", "readme", "text"]);
const Props = Schema.Struct({
  source: Schema.String,
  theme: Schema.Literals(["arc", "chalk", "amber", "cobalt", "ink"]),
  polarity: Schema.Literals(["dark", "light", "auto"]),
  dots: Schema.Boolean,
  showLegend: Schema.Boolean,
  exampleId: Schema.String,
  /** The link this diagram was last shared as, if any. */
  linkId: Schema.optional(Schema.String),
});

const Message = UiSchema.TaggedEnum({
  ChoseTab: { tab: TabSchema },
  ClickedMake: {},
  Made: { link: OwnLinkSchema },
  ClickedDelete: {},
  Deleted: { id: Schema.String },
  Failed: { why: Schema.String },
  GotText: { text: Schema.String },
  ClickedCopy: { text: Schema.String, done: Schema.String },
  Copied: { said: Schema.String },
  ClickedClose: {},
});

export const ShareEvents = UiSchema.TaggedEnum({
  Said: { text: Schema.String },
  /** The link this diagram now goes by, or none once it is deleted. */
  LinkChanged: { id: Schema.optional(Schema.String) },
  Closed: {},
});

const failed = (e: { readonly message: string }) => Effect.succeed(Message.Failed({ why: e.message }));

/** Makes a link, or brings an existing one up to date. */
const MakeLink = Command.make("MakeLink", { mode: "switch", args: Props.fields }, (props) =>
  Effect.gen(function* () {
    const body = yield* drawForLink(props.source, props.theme, props.polarity, props.dots, props.showLegend);
    const mine = ownLink(props.linkId);
    const create = request("/api/links", CreatedSchema, { method: "POST", body });
    const made =
      mine === undefined
        ? yield* create
        : yield* request(`/api/links/${mine.id}`, Schema.Unknown, { method: "PUT", body, token: mine.token }).pipe(
            Effect.as(mine),
            // Deleted from another device: start again
            Effect.catchIf((e: RemoteError) => e.status === 404 || e.status === 403, () => create),
          );
    const link = { id: made.id, url: made.url, token: made.token, title: body.title, shows: linkFingerprint(props) };
    rememberLink(link);
    return Message.Made({ link });
  }).pipe(Effect.catch(failed)),
);

const DeleteLink = Command.make("DeleteLink", { args: { id: Schema.String, token: Schema.String } }, ({ id, token }) =>
  request(`/api/links/${id}`, Schema.Unknown, { method: "DELETE", token }).pipe(
    Effect.catchIf((e) => e.status === 404, () => Effect.void),
    Effect.map(() => {
      forgetLink(id);
      return Message.Deleted({ id });
    }),
    Effect.catch(failed),
  ),
);

const DrawText = Command.make("DrawText", { mode: "switch", args: { source: Schema.String } }, ({ source }) =>
  renderLiveDiagram(source, { theme: "arc", mode: "dark", dots: false, showLegend: false }).pipe(
    Effect.map((d) => renderDiagramText(d, { charset: "unicode", color: false }) ?? ""),
    Effect.catch(() => Effect.succeed("")),
    Effect.map((text) => Message.GotText({ text: text.replace(/\n+$/, "") })),
  ),
);

export const SharePanel = Html.component({
  name: "SharePanel",
  props: Props,
  model: Schema.Struct({
    tab: TabSchema,
    link: Schema.optional(OwnLinkSchema),
    failure: Schema.optional(Schema.String),
    text: Schema.optional(Schema.String),
  }),
  message: Message,
  events: ShareEvents,
}).make({
  init: ($) =>
    $.set({ tab: "link", link: ownLink($.props.linkId), failure: undefined, text: undefined }).run(
      DrawText.make({ source: $.props.source }),
    ),
  update: {
    ChoseTab: ($, { tab }) => $.evolve({ tab }),
    ClickedMake: ($) => $.evolve({ failure: undefined }).run(MakeLink.make($.props)),
    Made: ($, { link }) => $.evolve({ link }).emit(ShareEvents.LinkChanged({ id: link.id })),
    ClickedDelete: ($) =>
      $.model.link === undefined ? $.model : $.run(DeleteLink.make({ id: $.model.link.id, token: $.model.link.token })),
    Deleted: ($) =>
      $.evolve({ link: undefined }).emit(ShareEvents.LinkChanged({ id: undefined }), ShareEvents.Said({ text: "The link is gone" })),
    Failed: ($, { why }) => $.evolve({ failure: why }),
    GotText: ($, { text }) => $.evolve({ text }),
    ClickedCopy: ($, args) => $.run(CopyText.make(args).pipe(Command.map((said) => Message.Copied({ said })))),
    Copied: ($, { said }) => $.emit(ShareEvents.Said({ text: said })),
    ClickedClose: ($) => $.emit(ShareEvents.Closed()),
  },
  view: (h, model) => {
    const { tab, link, failure, text } = model;
    const busy = h.isRunning(MakeLink);
    const stale = link !== undefined && link.shows !== linkFingerprint(h.props);
    const button = (label: string, message: typeof Message.Type, main = false) =>
      h.button.class("btn", main && "is-main").attr("type", "button").disabled(busy).on("click", message).children(label);
    const copy = (label: string, what: string, done: string, main = true) => button(label, Message.ClickedCopy({ text: what, done }), main);
    const problem = failure !== undefined && !busy ? h.p.class("share-failure").attr("role", "alert").children(failure) : undefined;

    const withoutLink = (why: string) => {
      const long = `${location.origin}/${encodeStateToHash({
        source: h.props.source,
        activeExampleId: h.props.exampleId,
        theme: h.props.theme,
        polarity: h.props.polarity,
        dots: h.props.dots,
        showLegend: h.props.showLegend,
      })}`;
      return h.div.class("share-body").children(
        h.p.children(why),
        problem,
        h.div.class("share-actions").children(
          button(busy ? "Drawing…" : "Make a link", Message.ClickedMake(), true),
          copy("Copy a long link", long, "Long link copied", false),
        ),
        h.p.class("share-hint").children("A long link opens the editor and holds the whole diagram in the address, so nothing is stored."),
      );
    };

    const body = () => {
      if (tab === "text") {
        return text === undefined
          ? h.div.class("share-body")
          : text === ""
            ? h.div.class("share-body").children(h.p.children("This type of diagram has no text version yet."))
            : h.div.class("share-body").children(
                h.div.class("share-text").children(textDrawing(h, text, "The diagram as text")),
                h.p.children("For commits, code comments and terminals."),
                h.div.class("share-actions").children(copy("Copy text", text, "Text copied")),
              );
      }
      if (link === undefined) {
        return withoutLink(
          tab === "link"
            ? "The diagram is stored on this site, and anyone with the link can see it."
            : "A README shows the picture that a link serves, so make the link first. Anyone with it can see the diagram.",
        );
      }
      const shown = tab === "link" ? link.url : readmeSnippet(link.title, link.url);
      return h.div.class("share-body").children(
        h.code.class("share-code").children(shown),
        h.p.children(
          tab === "link"
            ? "Anyone with the link can see the diagram. It opens as a page that walks through it."
            : h.props.polarity === "auto"
              ? "The picture follows the reader’s light or dark mode, and changes when you update the link."
              : `The picture is always ${h.props.polarity}. Set the theme to Auto to have it follow the reader’s mode.`,
        ),
        stale ? h.p.class("share-stale").children("You have changed the diagram since. The link still shows the older version.") : undefined,
        problem,
        h.div.class("share-actions").children(
          copy(tab === "link" ? "Copy link" : "Copy snippet", shown, tab === "link" ? "Link copied" : "Snippet copied", !stale),
          stale ? button(busy ? "Drawing…" : "Update the link", Message.ClickedMake(), true) : undefined,
          tab === "link" ? h.a.class("btn").attrs({ href: link.url, target: "_blank", rel: "noopener" }).children("Open") : undefined,
          tab === "link" ? button("Delete", Message.ClickedDelete()) : undefined,
        ),
      );
    };

    return h.section
      .class("popover-card popover-top-right share-panel")
      .attr("aria-label", "Share")
      .children(
        h.div.class("popover-title").children(
          h.span.children("Share"),
          h.button
            .class("icon-btn")
            .attrs({ type: "button", "aria-label": "Close" })
            .on("click", Message.ClickedClose())
            .children(Icons.XIcon(h)),
        ),
        segmented(
          h,
          "How to share",
          [
            ["link", "Link"],
            ["readme", "README"],
            ["text", "Text"],
          ],
          tab,
          (next) => Message.ChoseTab({ tab: next }),
        ),
        body(),
      );
  },
});
