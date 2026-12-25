import type { ActorRole } from "../../themes.ts";

/** How many rows of one entity a row of the other goes with: Mermaid's `||`, `|o`, `|{` and `o{`. */
export type Cardinality = "onlyOne" | "zeroOrOne" | "oneOrMore" | "zeroOrMore";

export type FieldKey = "PK" | "FK" | "UK";

export interface ErField {
  readonly name: string;
  readonly type: string;
  readonly keys: ReadonlyArray<FieldKey>;
  readonly comment?: string | undefined;
}

export interface ErEntity {
  /** The name relationships use. */
  readonly id: string;
  /** The name drawn: the alias, or else the id. */
  readonly label: string;
  /** Small uppercase word at the right of the header, such as `JOIN`. */
  readonly tag?: string | undefined;
  readonly sublabel?: string | undefined;
  readonly role: ActorRole;
  /** A table whose rows only tie other entities together. Drawn dashed unless it has a role. */
  readonly join: boolean;
  readonly fields: ReadonlyArray<ErField>;
}

export interface ErEnd {
  readonly entity: string;
  /** How many of this entity go with one of the other. */
  readonly cardinality: Cardinality;
  /** Index of the field the line meets. Without one, it meets the entity's header. */
  readonly field?: number | undefined;
}

export interface ErRelationship {
  /** Position in source order, from 0. */
  readonly index: number;
  readonly from: ErEnd;
  readonly to: ErEnd;
  /** The end whose field is the foreign key that holds the relationship, when one was found. */
  readonly foreignKey?: "from" | "to" | undefined;
  /** Mermaid's solid `--`. A non-identifying `..` is drawn dashed. */
  readonly identifying: boolean;
  readonly label?: string | undefined;
  readonly focal: boolean;
}

export interface ErModel {
  readonly title: string;
  readonly eyebrow: string;
  readonly description: string;
  /** Fields are rows, so lines meet them from the side and entities always run across. */
  readonly direction: "LR" | "RL";
  readonly entities: ReadonlyArray<ErEntity>;
  readonly relationships: ReadonlyArray<ErRelationship>;
  readonly warnings: ReadonlyArray<string>;
}

/** Above this many entities a diagram falls back to Mermaid: split it instead. */
export const MAX_CURATED_ENTITIES = 30;
