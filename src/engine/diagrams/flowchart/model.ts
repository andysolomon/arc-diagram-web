import { Schema } from "effect";
import type { ActorRole } from "../../themes.ts";

export const FlowDirectionSchema = Schema.Literals(["TB", "BT", "LR", "RL"]);
export type FlowDirection = typeof FlowDirectionSchema.Type;

/**
 * The node shapes the curated renderer draws. Every other Mermaid shape falls back. State and
 * class diagrams share this model, the layout and the exports. Only they have the last five:
 * the initial and final markers, a fork or join bar, a note, and a class's card.
 */
export const FlowShapeSchema = Schema.Literals([
  "rect",
  "round",
  "stadium",
  "diamond",
  "circle",
  "doublecircle",
  "cylinder",
  "subroutine",
  "hexagon",
  "start",
  "end",
  "bar",
  "note",
  "card",
]);
export type FlowShape = typeof FlowShapeSchema.Type;

/**
 * What an edge ends in: Mermaid's arrowhead, its `o` circle, its `x` cross, or a bare line. A
 * class diagram has its own: an open arrowhead, the hollow triangle of "is a", and the diamond
 * of "is part of", hollow when the part can outlive the whole.
 */
export const FlowHeadSchema = Schema.Literals(["arrow", "circle", "cross", "open", "triangle", "diamond", "diamondHollow", "none"]);
export type FlowHead = typeof FlowHeadSchema.Type;

/** `invisible` (`~~~`) edges shape the layout and are never drawn. */
export const FlowStrokeSchema = Schema.Literals(["normal", "dotted", "thick", "invisible"]);
export type FlowStroke = typeof FlowStrokeSchema.Type;

/** One attribute or method of a class. */
export interface FlowMember {
  readonly visibility?: "+" | "-" | "#" | "~" | undefined;
  /** The name, and a method's `(parameters)`. */
  readonly name: string;
  /** An attribute's type, or what a method returns. */
  readonly type?: string | undefined;
  readonly isStatic: boolean;
  readonly isAbstract: boolean;
}

/** The rows under a class's name. A section with no rows is not drawn. */
export interface FlowCard {
  readonly attributes: ReadonlyArray<FlowMember>;
  readonly methods: ReadonlyArray<FlowMember>;
  /** The name is in italics, as an abstract class's or an interface's is. */
  readonly isAbstract: boolean;
}

export interface FlowNode {
  readonly id: string;
  /**
   * The name. A decision keeps every `<br/>` line here, joined with newlines. Empty for a
   * shape drawn without text: a state diagram's markers, bars and choices.
   */
  readonly label: string;
  /**
   * Lines after the first `<br/>`, joined with newlines, drawn smaller under the label. A
   * decision has none from its text.
   */
  readonly sublabel?: string | undefined;
  readonly shape: FlowShape;
  readonly role: ActorRole;
  /** Small uppercase chip above the label, such as `DB`. */
  readonly tag?: string | undefined;
  /** Id of the innermost subgraph that holds the node. */
  readonly cluster?: string | undefined;
  /** Id of the parallel region of that subgraph the node is in, when it has any. */
  readonly region?: string | undefined;
  /** URL from a Mermaid `click` statement. */
  readonly link?: string | undefined;
  readonly tooltip?: string | undefined;
  /**
   * What a state in a band is to the main row: a `side` state leads back out of its band, and
   * the flow never leaves the band again from an `outcome`.
   */
  readonly stage?: "side" | "outcome" | undefined;
  /** A class's members. Only a `card` has them. */
  readonly card?: FlowCard | undefined;
}

export interface FlowEdge {
  /** Position in source order, from 0, the index Mermaid's `linkStyle` uses. */
  readonly index: number;
  readonly from: string;
  readonly to: string;
  readonly label?: string | undefined;
  readonly headStart: FlowHead;
  readonly headEnd: FlowHead;
  readonly stroke: FlowStroke;
  /** Ranks the edge spans at least: Mermaid's link length (`--->` is 2). */
  readonly minlen: number;
  readonly focal: boolean;
  /** Set on the line from a state to its note: the side of the state the note was asked for on. */
  readonly note?: "left" | "right" | undefined;
  /** How many there are at each end of a class's relation, such as `1` and `0..*`. */
  readonly startLabel?: string | undefined;
  readonly endLabel?: string | undefined;
}

export interface FlowCluster {
  readonly id: string;
  readonly title: string;
  /** Id of the subgraph that holds this one. */
  readonly parent?: string | undefined;
  /** Id of the parallel region of its parent it is in, when that has any. */
  readonly region?: string | undefined;
  /** 1 for a top-level subgraph, 2 for one inside it. */
  readonly depth: 1 | 2;
}

/** One of a composite state's parallel regions, set apart by dashed lines. */
export interface FlowRegion {
  readonly id: string;
  /** Id of the composite state it is part of. */
  readonly cluster: string;
}

/** A shaded strip across a state diagram that sets some of its states apart from the main row. */
export interface FlowBand {
  readonly title: string;
  readonly side: "above" | "below";
  /** Ids of its states, and of the notes and markers that go with them. */
  readonly nodes: ReadonlyArray<string>;
}

export interface FlowchartModel {
  /** What the source is. A state diagram's subgraphs are its composite states, a class diagram's its namespaces. */
  readonly kind: "flowchart" | "state" | "class";
  readonly title: string;
  readonly eyebrow: string;
  readonly description: string;
  readonly direction: FlowDirection;
  readonly nodes: ReadonlyArray<FlowNode>;
  readonly edges: ReadonlyArray<FlowEdge>;
  /** Parents before children. */
  readonly clusters: ReadonlyArray<FlowCluster>;
  readonly regions?: ReadonlyArray<FlowRegion> | undefined;
  /** Top to bottom on each side of the main row. */
  readonly bands?: ReadonlyArray<FlowBand> | undefined;
  /** Things the renderer dropped, such as styles under `--engine curated` or extra focal accents. */
  readonly warnings: ReadonlyArray<string>;
}

/** Most focal nodes and focal edges one flowchart may highlight. */
export const MAX_FOCAL = 2;

/** Above this many nodes (or states) a chart falls back to Mermaid: split it instead. */
export const MAX_CURATED_NODES = 40;
