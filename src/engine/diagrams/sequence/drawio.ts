import { solidOver as solid } from "../../contrast.ts";
import { actorTreatment, rgba, type ResolvedTheme } from "../../themes.ts";
import { escapeXml, midpoint, MONO, mxFile, mxPoint, num, SANS, type Point } from "../shared/drawio.ts";
import type { PositionedActor, PositionedBox, PositionedMessage, SequenceLayout } from "./layout.ts";
import type { ArrowHead, SequenceDiagramModel } from "./model.ts";
import {
  ACTIVATION_ALPHA,
  blendedFragmentSurface,
  boxAlpha,
  fragmentAlpha,
  guardMask,
  strokeColorForMessage,
} from "./view.ts";

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const ARROWS: Record<ArrowHead, readonly [arrow: string, fill: 0 | 1]> = {
  filled: ["block", 1],
  open: ["open", 0],
  cross: ["cross", 0],
  none: ["none", 0],
};

/** A corner of radius `r`. Without absoluteArcSize, draw.io grows corners with the shape. */
const corner = (r: number): string => `rounded=1;absoluteArcSize=1;arcSize=${2 * r};`;

const font = (size: number, face: string, color: string): string =>
  `fontSize=${size};fontFamily=${face};fontColor=${color};`;

const route = (msg: PositionedMessage): ReadonlyArray<Point> => {
  if (!msg.isSelf) return [{ x: msg.x1, y: msg.y }, { x: msg.x2, y: msg.y }];
  const right = msg.x1 + msg.selfLoopWidth;
  const bottom = msg.y + msg.selfLoopHeight;
  return [{ x: msg.x1, y: msg.y }, { x: right, y: msg.y }, { x: right, y: bottom }, { x: msg.x2, y: bottom }];
};

/**
 * Generates an editable draw.io `<mxfile>` of a laid-out sequence diagram, stacked and colored as
 * the SVG view draws it. Each actor holds its tag, lifeline and activation bars, each group box
 * holds its actors, and every message attaches to its actors so dragging an actor takes its
 * lifeline, bars and arrows along.
 */
export const buildSequenceMxFile = (
  model: SequenceDiagramModel,
  layout: SequenceLayout,
  theme: ResolvedTheme,
): string => {
  const t = theme.tokens;
  const onPaper = (color: string): string => solid(color, t.paper);
  const ink = (alpha: number): string => onPaper(rgba(t.inkRgb, alpha));
  const muted = onPaper(t.muted);
  const fragmentSurface = onPaper(blendedFragmentSurface(theme));
  const cells: Array<string> = [];
  const actorById = new Map(layout.actors.map((a) => [a.actor.id, a]));
  const actorId = (id: string) => `a-${escapeXml(id)}`;

  const shape = (id: string, html: string, style: string, r: Rect, parent = "1") =>
    cells.push(
      `<mxCell id="${id}" value="${escapeXml(html)}" style="${style}html=1;spacing=0;" vertex="1" parent="${parent}">` +
        `<mxGeometry x="${num(r.x)}" y="${num(r.y)}" width="${num(r.width)}" height="${num(r.height)}" as="geometry"/>` +
        `</mxCell>`,
    );
  const line = (
    id: string,
    html: string,
    style: string,
    points: ReadonlyArray<Point>,
    opts: {
      readonly parent?: string;
      readonly source?: string;
      readonly target?: string;
      readonly skipWaypoints?: boolean;
      readonly label?: Point;
    } = {},
  ) => {
    const mid = midpoint(points);
    const ends =
      (opts.source !== undefined ? ` source="${opts.source}"` : "") +
      (opts.target !== undefined ? ` target="${opts.target}"` : "");
    cells.push(
      `<mxCell id="${id}" value="${escapeXml(html)}" style="${style}html=1;" edge="1" parent="${opts.parent ?? "1"}"${ends}>` +
        `<mxGeometry relative="1" as="geometry">` +
        (opts.source === undefined ? mxPoint(points[0]!, "sourcePoint") : "") +
        (opts.target === undefined ? mxPoint(points[points.length - 1]!, "targetPoint") : "") +
        (!opts.skipWaypoints && points.length > 2
          ? `<Array as="points">${points.slice(1, -1).map((p) => mxPoint(p)).join("")}</Array>`
          : "") +
        (opts.label !== undefined ? mxPoint({ x: opts.label.x - mid.x, y: opts.label.y - mid.y }, "offset") : "") +
        `</mxGeometry></mxCell>`,
    );
  };

  const boxOf = new Map<string, { readonly id: string; readonly box: PositionedBox }>();
  for (const [i, box] of layout.boxes.entries()) {
    const id = `b-${i}`;
    for (const participantId of box.participants) boxOf.set(participantId, { id, box });
    const fill = ink(boxAlpha(theme));
    const style =
      `${corner(8)}container=1;collapsible=0;recursiveResize=0;align=left;verticalAlign=top;spacingLeft=12;spacingTop=8;` +
      `fillColor=${fill};strokeColor=${ink(0.16)};${font(8, MONO, solid(t.soft, fill))}`;
    shape(id, escapeXml(box.label.toUpperCase()), style, box);
  }

  // Actors come before fragments so their child lifelines lie behind fragments, guards and notes.
  for (const a of layout.actors) {
    const id = actorId(a.actor.id);
    const look = actorTreatment(theme, a.actor.role);
    const fill = onPaper(look.fill);
    const sub = a.actor.sublabel ?? "";
    const html =
      `<b>${escapeXml(a.actor.label)}</b>` +
      (sub.length > 0 ? `<br><font face="${MONO}" color="${muted}" style="font-size: 9px;">${escapeXml(sub)}</font>` : "");
    const style =
      // Down a little, clear of the tag.
      `${corner(6)}align=center;verticalAlign=middle;spacingTop=12;fillColor=${fill};strokeColor=${onPaper(look.stroke)};` +
      (look.strokeDasharray !== undefined ? `dashed=1;dashPattern=${look.strokeDasharray.replaceAll(",", " ")};` : "") +
      font(12, SANS, onPaper(t.ink));
    const parentBox = boxOf.get(a.actor.id);
    shape(
      id,
      html,
      style,
      parentBox !== undefined
        ? { x: a.x - parentBox.box.x, y: a.y - parentBox.box.y, width: a.width, height: a.height }
        : a,
      parentBox?.id ?? "1",
    );
    shape(
      `${id}-tag`,
      escapeXml(a.actor.tag),
      `${corner(2)}connectable=0;align=center;verticalAlign=middle;fillColor=none;strokeColor=${solid(look.tagStroke, fill)};strokeWidth=0.8;${font(7, MONO, solid(look.tagFill, fill))}`,
      { x: 8, y: 8, width: a.tagWidth, height: 12 },
      id,
    );
    line(
      `l-${escapeXml(a.actor.id)}`,
      "",
      `endArrow=none;dashed=1;dashPattern=3 3;strokeColor=${ink(0.22)};strokeWidth=1;`,
      [
        { x: a.width / 2, y: layout.lifelineTopY - a.y },
        { x: a.width / 2, y: layout.lifelineBottomY - a.y },
      ],
      { parent: id },
    );
  }

  for (const [i, act] of layout.activations.entries()) {
    const owner = actorById.get(act.actorId);
    const style = `connectable=0;fillColor=${ink(1)};fillOpacity=${num(ACTIVATION_ALPHA * 100)};strokeColor=${muted};strokeWidth=0.8;`;
    shape(
      `x-${i}`,
      "",
      style,
      owner !== undefined ? { x: act.x - owner.x, y: act.y - owner.y, width: act.width, height: act.height } : act,
      owner !== undefined ? actorId(owner.actor.id) : "1",
    );
  }

  // Fragments lie over lifelines and box edges, so their fills stay see-through.
  for (const [i, frag] of layout.fragments.entries()) {
    const stroke = ink(0.22);
    shape(`f-${i}`, "", `${corner(4)}fillColor=${ink(1)};fillOpacity=${num(fragmentAlpha(theme) * 100)};strokeColor=${stroke};`, frag);
    shape(
      `f-${i}-tab`,
      escapeXml(frag.operatorLabel),
      `${corner(2)}align=center;verticalAlign=middle;fillColor=${t.paper};strokeColor=${stroke};${font(8, MONO, muted)}`,
      { x: frag.x, y: frag.y, width: frag.tabWidth, height: 16 },
    );
    for (const [s, div] of frag.dividers.entries()) {
      line(`f-${i}-divider-${s}`, "", `endArrow=none;dashed=1;dashPattern=4 3;strokeColor=${ink(0.2)};strokeWidth=1;`, [
        { x: frag.x + 8, y: div.y },
        { x: frag.x + frag.width - 8, y: div.y },
      ]);
    }
  }

  // Above the bars, so a bar never strikes through a guard.
  for (const [i, frag] of layout.fragments.entries()) {
    const guard = (id: string, text: string, baseline: number) =>
      shape(
        id,
        escapeXml(text),
        `${corner(2)}align=left;verticalAlign=middle;spacingLeft=4;fillColor=${fragmentSurface};strokeColor=none;${font(8.5, MONO, muted)}`,
        guardMask(frag, text, baseline),
      );
    if (frag.firstGuardText.length > 0) guard(`f-${i}-guard`, frag.firstGuardText, frag.firstGuardY);
    for (const [s, div] of frag.dividers.entries()) guard(`f-${i}-guard-${s}`, div.guardText, div.guardY);
  }

  // Where below an actor's box a message end attaches, keeping its exact point on the lifeline.
  const attach = (kind: "exit" | "entry", p: Point, a: PositionedActor): string =>
    `${kind}X=0.5;${kind}Y=1;${kind}Dx=${num(p.x - a.cx)};${kind}Dy=${num(p.y - (a.y + a.height))};${kind}Perimeter=0;`;

  for (const msg of layout.messages) {
    const from = actorById.get(msg.fromId);
    const to = actorById.get(msg.toId);
    const points = route(msg);
    const color = onPaper(strokeColorForMessage(msg.styleKind, theme));
    const [endArrow, endFill] = ARROWS[msg.headEnd];
    const [startArrow, startFill] = ARROWS[msg.headStart];
    // For a self-message, entityRelationEdgeStyle routes the 3-segment loop to the right from the
    // actor's connection points with no fixed waypoints, so dragging the actor moves the whole loop.
    const selfStyle = msg.isSelf
      ? `edgeStyle=entityRelationEdgeStyle;loopStyle=entityRelationEdgeStyle;segment=${num(msg.selfLoopWidth)};`
      : "";
    const style =
      selfStyle +
      (from !== undefined ? attach("exit", points[0]!, from) : "") +
      (to !== undefined ? attach("entry", points[points.length - 1]!, to) : "") +
      `endArrow=${endArrow};endFill=${endFill};endSize=8;startArrow=${startArrow};startFill=${startFill};startSize=8;rounded=0;` +
      (msg.dashed ? "dashed=1;dashPattern=5 4;" : "") +
      `strokeColor=${color};strokeWidth=${msg.styleKind === "focal" ? "1.4" : "1.2"};` +
      (msg.uppercase ? font(8.5, MONO, color) : font(11, SANS, color)) +
      `labelBackgroundColor=${msg.insideFragment ? fragmentSurface : t.paper};`;
    line(`m-${msg.index}`, escapeXml(msg.displayText), style, points, {
      ...(from !== undefined ? { source: actorId(from.actor.id) } : {}),
      ...(to !== undefined ? { target: actorId(to.actor.id) } : {}),
      // Waypoints stay only when a self-message has no actor to anchor to (cannot happen in valid layout).
      skipWaypoints: msg.isSelf && from !== undefined && to !== undefined,
      label: { x: msg.maskX + msg.maskWidth / 2, y: msg.maskY + msg.maskHeight / 2 },
    });
  }

  for (const [i, note] of layout.notes.entries()) {
    const style =
      `${corner(4)}align=center;verticalAlign=middle;fillColor=${onPaper(t.paper2)};strokeColor=${onPaper(t.ruleSolid)};strokeWidth=0.9;` +
      font(10, SANS, onPaper(t.ink));
    shape(`n-${i}`, note.lines.map(escapeXml).join("<br>"), style, note);
  }

  return mxFile({
    title: model.title,
    id: "arc-sequence-1",
    width: layout.width,
    height: layout.height,
    background: t.paper,
    cells,
  });
};
