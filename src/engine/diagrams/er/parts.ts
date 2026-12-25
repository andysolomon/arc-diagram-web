import { around, boxOf, selectorOf, type DiagramParts } from "../shared/parts.ts";
import { CARD_RADIUS, CARDINALITY_MARK, type ErLayout, type PositionedErEnd } from "./layout.ts";

/** Around the crow's foot at one end of a line. */
const markBox = ({ at, toward }: PositionedErEnd) => ({
  x: toward === 1 ? at.x : at.x - CARDINALITY_MARK.length,
  y: at.y - CARDINALITY_MARK.half,
  width: CARDINALITY_MARK.length,
  height: CARDINALITY_MARK.half * 2,
});

export const erParts = (layout: ErLayout): DiagramParts => ({
  layout: "graph",
  nodes: layout.entities.map((e) => ({
    id: e.entity.id,
    label: e.entity.label,
    kind: "node" as const,
    box: boxOf(e),
    radius: CARD_RADIUS,
    selector: selectorOf(e.entity.id, "data-entity-id"),
  })),
  edges: layout.relationships.map(({ relationship: r, points, start, end, label }) => ({
    index: r.index,
    from: r.from.entity,
    to: r.to.entity,
    label: r.label,
    box: around([...points, markBox(start), markBox(end), ...(label !== undefined ? [label] : [])]),
    selector: selectorOf(r.index, "data-relationship-index", "data-relationship-label"),
  })),
});
