import { boldTextWidth, estimateTextWidth, snap4 } from "../shared/text.ts";
import type { FlowMember, FlowNode } from "./model.ts";

/** A class's card: a name over its attributes and its methods, sized and spaced as an entity's is. */
export const CARD = { pad: 12, radius: 8, header: 32, row: 20, sectionPad: 6, minWidth: 152, typeGap: 20, gutter: 12 } as const;
export const CARD_NAME = { size: 12.5 } as const;
export const CARD_TAG = { size: 7.5, advance: 0.62, spacing: 0.1 } as const;
export const MEMBER_NAME = { size: 10, advance: 0.62 } as const;
export const MEMBER_TYPE = { size: 9, advance: 0.62 } as const;

const sectionsOf = (node: FlowNode): ReadonlyArray<ReadonlyArray<FlowMember>> =>
  [node.card?.attributes ?? [], node.card?.methods ?? []].filter((rows) => rows.length > 0);

/** Room at the left of every row for `+`, `-`, `#` or `~`, when any member says who can see it. */
const gutterOf = (node: FlowNode): number =>
  sectionsOf(node).some((rows) => rows.some((m) => m.visibility !== undefined)) ? CARD.gutter : 0;

const tagWidth = (tag: string): number => estimateTextWidth(tag, CARD_TAG.size, CARD_TAG.advance, CARD_TAG.spacing);

export const cardSize = (node: FlowNode): { readonly width: number; readonly height: number } => {
  const sections = sectionsOf(node);
  const header = boldTextWidth(node.label, CARD_NAME.size) + (node.tag !== undefined ? CARD.typeGap + tagWidth(node.tag) : 0);
  const rows = sections.flat().map(
    (m) =>
      gutterOf(node) +
      estimateTextWidth(m.name, MEMBER_NAME.size, MEMBER_NAME.advance) +
      (m.type !== undefined ? CARD.typeGap + estimateTextWidth(m.type, MEMBER_TYPE.size, MEMBER_TYPE.advance) : 0),
  );
  return {
    width: snap4(Math.max(CARD.minWidth, 2 * CARD.pad + Math.max(header, ...rows))),
    height: CARD.header + sections.reduce((sum, s) => sum + 2 * CARD.sectionPad + s.length * CARD.row, 0),
  };
};

export interface CardRow {
  readonly member: FlowMember;
  /** The middle of the row. */
  readonly cy: number;
}

export interface CardParts {
  /** Where the name's row ends and the first section, if there is one, begins. */
  readonly headerBottom: number;
  /** x of the members' names. */
  readonly nameX: number;
  /** Each section's rows, under the rule at `top`. */
  readonly sections: ReadonlyArray<{ readonly top: number; readonly rows: ReadonlyArray<CardRow> }>;
}

/** Where a card at `x`, `y` has its rules and rows. */
export const cardParts = (node: FlowNode, at: { readonly x: number; readonly y: number }): CardParts => {
  let top = at.y + CARD.header;
  const sections = sectionsOf(node).map((members) => {
    const section = {
      top,
      rows: members.map((member, i) => ({ member, cy: top + CARD.sectionPad + i * CARD.row + CARD.row / 2 })),
    };
    top += 2 * CARD.sectionPad + members.length * CARD.row;
    return section;
  });
  return { headerBottom: at.y + CARD.header, nameX: at.x + CARD.pad + gutterOf(node), sections };
};
