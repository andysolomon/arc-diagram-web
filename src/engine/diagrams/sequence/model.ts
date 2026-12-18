import { Schema } from "effect";
import { ActorRoleSchema } from "../../themes.ts";

export const ParticipantKindSchema = Schema.Literals([
  "participant",
  "actor",
  "boundary",
  "control",
  "entity",
  "database",
  "collections",
  "queue",
]);
export type ParticipantKind = typeof ParticipantKindSchema.Type;

export const SequenceActorSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  sublabel: Schema.optional(Schema.String),
  tag: Schema.String,
  kind: ParticipantKindSchema,
  role: ActorRoleSchema,
  boxIndex: Schema.optional(Schema.Number),
});
export type SequenceActor = typeof SequenceActorSchema.Type;

export const SequenceBoxBoundsSchema = Schema.Struct({
  x: Schema.optional(Schema.Number),
  y: Schema.optional(Schema.Number),
  width: Schema.optional(Schema.Number),
  height: Schema.optional(Schema.Number),
});
export type SequenceBoxBounds = typeof SequenceBoxBoundsSchema.Type;

export const SequenceBoxSchema = Schema.Struct({
  label: Schema.String,
  participants: Schema.Array(Schema.String),
  bounds: Schema.optional(SequenceBoxBoundsSchema),
});
export type SequenceBox = typeof SequenceBoxSchema.Type;

export const MessageStyleKindSchema = Schema.Literals([
  "call",
  "link",
  "return",
  "async",
  "focal",
  "cross",
  "bidirectional",
]);
export type MessageStyleKind = typeof MessageStyleKindSchema.Type;

export const ArrowHeadSchema = Schema.Literals(["filled", "open", "cross", "none"]);
export type ArrowHead = typeof ArrowHeadSchema.Type;

export interface SequenceMessageStatement {
  readonly kind: "message";
  readonly index: number;
  readonly from: string;
  readonly to: string;
  readonly text: string;
  readonly styleKind: MessageStyleKind;
  readonly dashed: boolean;
  readonly headEnd: ArrowHead;
  readonly headStart: ArrowHead;
  readonly activation?: "activate" | "deactivate" | undefined;
  readonly autonumber?: number | undefined;
}

export interface SequenceActivationStatement {
  readonly kind: "activation";
  readonly participant: string;
  readonly active: boolean;
}

export interface SequenceNoteStatement {
  readonly kind: "note";
  readonly placement: "over" | "left" | "right";
  readonly participants: ReadonlyArray<string>;
  readonly text: string;
}

export interface SequenceFragmentSection {
  readonly label: string;
  readonly statements: ReadonlyArray<SequenceStatement>;
}

export type FragmentOperator = "alt" | "opt" | "loop" | "par" | "critical" | "break" | "rect";

export interface SequenceFragmentStatement {
  readonly kind: "fragment";
  readonly operator: FragmentOperator;
  readonly sections: ReadonlyArray<SequenceFragmentSection>;
}

export type SequenceStatement =
  | SequenceMessageStatement
  | SequenceActivationStatement
  | SequenceNoteStatement
  | SequenceFragmentStatement;

export interface SequenceDiagramModel {
  readonly title: string;
  readonly eyebrow: string;
  readonly description: string;
  readonly autonumber: boolean;
  readonly actors: ReadonlyArray<SequenceActor>;
  readonly boxes: ReadonlyArray<SequenceBox>;
  readonly statements: ReadonlyArray<SequenceStatement>;
}
