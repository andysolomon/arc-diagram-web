import { around, boxOf, selectorOf, type DiagramParts } from "../shared/parts.ts";
import type { SequenceLayout } from "./layout.ts";

export const sequenceParts = (layout: SequenceLayout): DiagramParts => ({
  layout: "sequence",
  nodes: layout.actors.map((a) => ({
    id: a.actor.id,
    label: a.actor.label,
    kind: "node" as const,
    box: boxOf(a),
    radius: 6,
    selector: selectorOf(a.actor.id, "data-actor-id"),
  })),
  edges: layout.messages.map((m) => ({
    index: m.index,
    from: m.fromId,
    to: m.toId,
    label: m.text,
    box: around([
      { x: m.x1, y: m.y },
      m.isSelf ? { x: m.x1 + m.selfLoopWidth, y: m.y + m.selfLoopHeight } : { x: m.x2, y: m.y },
      { x: m.maskX, y: m.maskY, width: m.maskWidth, height: m.maskHeight },
    ]),
    selector: selectorOf(m.index, "data-message-line", "data-message-index"),
  })),
});
