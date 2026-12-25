import { solidOver } from "../../contrast.ts";
import type { Stroke } from "../../text/grid.ts";
import { TextScene, type Head } from "../../text/scene.ts";
import { actorTreatment, rgba, type ResolvedTheme } from "../../themes.ts";
import type { SequenceLayout } from "./layout.ts";
import type { ArrowHead } from "./model.ts";
import { boxAlpha, fragmentAlpha, strokeColorForMessage } from "./view.ts";

const HEAD: Readonly<Record<ArrowHead, Head>> = { filled: "arrow", open: "open", cross: "cross", none: "none" };

/** Pixels above its arrow that a message's text is put, which gives it the row before. */
const ABOVE = 2;

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * A laid-out sequence diagram as a text scene: actors over dashed lifelines, each message an
 * arrow with its text on the row above, and fragments as frames that name their guard in the
 * border. Messages keep the case they were written in.
 */
export const sequenceTextScene = (layout: SequenceLayout, theme: ResolvedTheme): TextScene => {
  const t = theme.tokens;
  const on = (color: string): string => solidOver(color, t.paper);
  const [ink, muted, soft] = [on(t.ink), on(t.muted), on(t.soft)];
  const faint = on(rgba(t.inkRgb, 0.42));
  const scene = new TextScene({ cellWidth: 10, cellHeight: 22, rowsInOrder: true, maxGap: { columns: 6, rows: 2 } });
  const actorById = new Map(layout.actors.map((a) => [a.actor.id, a]));

  for (const box of layout.boxes) {
    scene.box(box, {
      paint: { fg: faint },
      fill: on(rgba(t.inkRgb, boxAlpha(theme))),
      corners: "round",
      opaque: false,
      fitX: "span",
      fitY: "span",
      title: { text: oneLine(box.label), paint: { fg: soft } },
    });
  }

  // Every actor is as tall as the tallest, so their lifelines start on one row.
  const actorRows = layout.actors.some((a) => a.actor.sublabel !== undefined) ? 2 : 1;
  for (const a of layout.actors) {
    const look = actorTreatment(theme, a.actor.role);
    const fill = on(look.fill);
    const handle = scene.box(
      // Around the lifeline, which the layout rounds to its grid.
      { x: a.cx - a.width / 2, y: a.y, width: a.width, height: a.height },
      {
        stroke: a.actor.role === "focal" ? "heavy" : look.strokeDasharray !== undefined ? "dashed" : "light",
        paint: { fg: on(look.stroke) },
        fill,
        corners: "round",
        minInner: { height: actorRows },
        ...(a.actor.tag.length > 0 ? { title: { text: a.actor.tag, paint: { fg: solidOver(look.tagFill, fill) } } } : {}),
        lines: [
          { text: oneLine(a.actor.label), paint: { fg: ink, bold: true } },
          ...(a.actor.sublabel !== undefined ? [{ text: oneLine(a.actor.sublabel), paint: { fg: muted } }] : []),
        ],
      },
    );
    scene.line([{ x: a.cx, y: a.y + a.height }, { x: a.cx, y: layout.lifelineBottomY }], {
      stroke: "dashed",
      paint: { fg: faint },
      start: { attach: handle },
    });
  }

  // A bar starts and ends on the rows of the messages that open and close it.
  const messageYs = new Set(layout.messages.map((m) => m.y));
  for (const act of layout.activations) {
    const actor = actorById.get(act.actorId);
    if (actor === undefined) continue;
    const bottom = act.y + act.height;
    const from = messageYs.has(act.y + 4) ? act.y + 4 : act.y;
    const to = messageYs.has(bottom - 4) ? bottom - 4 : messageYs.has(bottom) ? bottom - ABOVE : bottom;
    scene.line([{ x: actor.cx, y: from }, { x: actor.cx, y: Math.max(to, from + 1) }], { stroke: "heavy", paint: { fg: muted }, over: true });
  }

  for (const frag of layout.fragments) {
    const title = frag.firstGuardText.length > 0 ? `${frag.operatorLabel} ${oneLine(frag.firstGuardText)}` : frag.operatorLabel;
    scene.box(frag, {
      paint: { fg: faint },
      fill: on(rgba(t.inkRgb, fragmentAlpha(theme))),
      opaque: false,
      over: true,
      fitX: "span",
      fitY: "span",
      title: { text: title, paint: { fg: muted } },
    });
    for (const div of frag.dividers) {
      const guard = oneLine(div.guardText);
      scene.line([{ x: frag.x, y: div.y }, { x: frag.x + frag.width, y: div.y }], {
        stroke: "dashed",
        paint: { fg: faint },
        over: true,
        joinEnds: true,
      });
      scene.needX(frag.x, frag.x + frag.width, guard.length + 6);
      scene.textAt(frag.x, div.y, guard, { fg: muted }, { dx: 3 });
    }
  }

  for (const m of layout.messages) {
    const from = actorById.get(m.fromId);
    const to = actorById.get(m.toId);
    if (from === undefined || to === undefined) continue;
    const paint = { fg: on(strokeColorForMessage(m.styleKind, theme)) };
    const stroke: Stroke = m.dashed ? "dashed" : m.styleKind === "focal" ? "heavy" : "light";
    // The layout's text is in capitals: keep its number and put back the words as written.
    const text = oneLine(`${m.displayText.slice(0, m.displayText.length - m.text.length)}${m.text}`);
    const lifeline = (x: number, y: number) => scene.anchor({ x, y, width: 0, height: 0 });
    if (m.isSelf) {
      const right = from.cx + m.selfLoopWidth;
      const bottom = m.y + m.selfLoopHeight;
      scene.line(
        [{ x: from.cx, y: m.y }, { x: right, y: m.y }, { x: right, y: bottom }, { x: from.cx, y: bottom }],
        {
          stroke,
          paint,
          over: true,
          round: true,
          start: { attach: lifeline(from.cx, m.y), head: HEAD[m.headStart] },
          end: { attach: lifeline(from.cx, bottom), head: HEAD[m.headEnd] },
        },
      );
      scene.textAt(right, m.y + m.selfLoopHeight / 2, text, paint, { dx: 2, width: m.maskX + m.maskWidth - right });
      continue;
    }
    scene.line([{ x: from.cx, y: m.y }, { x: to.cx, y: m.y }], {
      stroke,
      paint,
      over: true,
      start: { attach: lifeline(from.cx, m.y), head: HEAD[m.headStart] },
      end: { attach: lifeline(to.cx, m.y), head: HEAD[m.headEnd] },
    });
    scene.textBetween(Math.min(from.cx, to.cx), Math.max(from.cx, to.cx), m.y - ABOVE, text, paint);
  }

  for (const note of layout.notes) {
    scene.box(note, {
      paint: { fg: muted },
      fill: on(t.paper2),
      fitX: "span",
      fitY: "span",
      lines: note.lines.map((text) => ({ text: oneLine(text), paint: { fg: ink } })),
    });
  }

  return scene;
};
