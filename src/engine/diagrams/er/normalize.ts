import { Effect } from "effect";
import { CuratedRenderUnsupportedError } from "../../errors.ts";
import type { ArcAnnotations } from "../../parser/annotations.ts";
import type { ActorRole } from "../../themes.ts";
import { MAX_FOCAL } from "../flowchart/model.ts";
import { focalEdgesFrom, labelLines } from "../flowchart/normalize.ts";
import {
  MAX_CURATED_ENTITIES,
  type Cardinality,
  type ErEntity,
  type ErField,
  type ErModel,
  type ErRelationship,
  type FieldKey,
} from "./model.ts";

interface RawAttribute {
  readonly type?: string;
  readonly name?: string;
  readonly keys?: ReadonlyArray<string>;
  readonly comment?: string;
}

interface RawEntity {
  readonly name: string;
  readonly alias?: string;
  readonly attributes?: ReadonlyArray<RawAttribute>;
  readonly classes?: ReadonlyArray<string>;
  readonly styles?: ReadonlyArray<string>;
}

interface RawEnd {
  readonly name: string;
  readonly subgraph?: boolean;
  readonly cardinality?: string;
}

interface RawRelationship {
  readonly from: RawEnd;
  readonly to: RawEnd;
  readonly identifying?: boolean;
  readonly label?: string;
}

interface RawErModel {
  readonly direction?: string;
  readonly entities?: ReadonlyArray<RawEntity>;
  readonly relationships?: ReadonlyArray<RawRelationship>;
  readonly subgraphs?: ReadonlyArray<{ readonly name: string }>;
  readonly classes?: ReadonlyArray<unknown>;
  readonly accTitle?: string;
  readonly accDescr?: string;
}

const CARDINALITIES: ReadonlySet<string> = new Set(["onlyOne", "zeroOrOne", "oneOrMore", "zeroOrMore"]);
const KEYS: ReadonlyArray<FieldKey> = ["PK", "FK", "UK"];

export interface NormalizeErOptions {
  readonly title?: string | undefined;
  readonly eyebrow?: string | undefined;
  /** `--engine curated`: draw it without its own styles instead of falling back to keep them. */
  readonly forced?: boolean | undefined;
}

const unsupported = (reason: string) => Effect.fail(new CuratedRenderUnsupportedError({ diagramType: "er", reason }));

const plain = (raw: string | undefined): string => labelLines(raw ?? "").join(" ");

// ---------------------------------------------------------------- foreign keys

/** `OrderItems`, `order_item` and `ORDER-ITEM` are one name here: `orderitem`. */
const nameKey = (name: string): string => {
  const flat = name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  if (/ies$/.test(flat)) return `${flat.slice(0, -3)}y`;
  if (/(s|x|z|ch|sh)es$/.test(flat)) return flat.slice(0, -2);
  return /[^s]s$/.test(flat) ? flat.slice(0, -1) : flat;
};

/** What a foreign key is named after: `billing_customer_id` and `billingCustomerId` → the billing customer. */
const foreignBase = (field: string): string =>
  field
    .replace(/^(fk|id)[_-](?=.)/i, "")
    .replace(/(?<=.)[_-](id|uuid|fk|key|ref)$/i, "")
    .replace(/(?<=[a-z\d])(Id|ID|Uuid|UUID|Fk|FK|Key|Ref)$/, "");

const isForeign = (f: ErField): boolean => f.keys.includes("FK");

/** The one item that passes, or `undefined` when none or several do. */
const only = (fields: ReadonlyArray<number>): number | undefined => (fields.length === 1 ? fields[0] : undefined);

interface Named {
  readonly names: ReadonlyArray<string>;
  readonly fields: ReadonlyArray<ErField>;
}

/** `reports` and `reporter`, or `is assigned` and `assignee`: words with the same beginning. */
const alike = (label: string, base: string): boolean => {
  const words = (text: string): ReadonlyArray<string> => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4);
  return words(label).some((a) =>
    words(base).some((b) => {
      let same = 0;
      while (same < a.length && a[same] === b[same]) same += 1;
      return same >= 4 && same >= 0.6 * Math.max(a.length, b.length);
    }),
  );
};

/** The ways a foreign key can show which entity it points at, the surest first. */
const PASSES = ["named", "ending", "label"] as const;

/**
 * Which field of `child` holds the key of `parent`: one named after it, or ending in its name, or
 * named after the relationship. Nothing is guessed when several fit equally.
 */
const foreignKeyTo = (
  pass: (typeof PASSES)[number],
  child: Named,
  parent: Named,
  label: string | undefined,
  taken: ReadonlySet<number>,
  isEntity: (name: string) => boolean,
): number | undefined => {
  const free = child.fields.flatMap((f, i) => {
    const base = foreignBase(f.name);
    return taken.has(i) ? [] : [{ i, foreign: isForeign(f), base, key: nameKey(base), suffixed: base !== f.name }];
  });
  const parents = parent.names.map(nameKey).filter((n) => n.length > 0);
  const foreign = free.filter((f) => f.foreign);
  const at = (fits: ReadonlyArray<{ readonly i: number }>): number | undefined => only(fits.map((f) => f.i));
  switch (pass) {
    case "named": {
      // A field with no FK mark still counts when it is called exactly `<parent>_id`.
      const exact = free.filter((f) => (f.foreign || f.suffixed) && parents.includes(f.key));
      return at(exact.filter((f) => f.foreign)) ?? at(exact);
    }
    case "ending":
      return at(foreign.filter((f) => parents.some((n) => f.key.endsWith(n))));
    case "label":
      return label === undefined ? undefined : at(foreign.filter((f) => !isEntity(f.key) && alike(label, f.base)));
  }
};

const isMany = (c: Cardinality): boolean => c === "oneOrMore" || c === "zeroOrMore";

interface Unanchored {
  readonly index: number;
  readonly from: { readonly entity: string; readonly cardinality: Cardinality };
  readonly to: { readonly entity: string; readonly cardinality: Cardinality };
  readonly label: string | undefined;
}

interface Anchor {
  readonly child: "from" | "to";
  readonly field: number;
}

/**
 * The foreign key each relationship is held by. Names are matched first, then a relationship left over
 * takes its child's last unmatched foreign key when there is no other it could be. The rest are
 * drawn from header to header.
 */
const anchorsFor = (entities: ReadonlyArray<ErEntity>, relationships: ReadonlyArray<Unanchored>): ReadonlyMap<number, Anchor> => {
  const named = new Map(entities.map((e): [string, Named] => [e.id, { names: [e.id, e.label], fields: e.fields }]));
  const taken = new Map(entities.map((e) => [e.id, new Set<number>()]));
  const anchors = new Map<number, Anchor>();
  /** The ends that may hold the key, the likeliest first: the many side, or either when both are one. */
  const childEnds = (r: Unanchored): ReadonlyArray<"from" | "to"> => {
    const [from, to] = [isMany(r.from.cardinality), isMany(r.to.cardinality)];
    return from && to ? [] : from ? ["from"] : to ? ["to"] : ["to", "from"];
  };
  const take = (r: Unanchored, child: "from" | "to", field: number): void => {
    taken.get(r[child].entity)!.add(field);
    anchors.set(r.index, { child, field });
  };
  const entityNames = new Set(entities.flatMap((e) => [nameKey(e.id), nameKey(e.label)]));
  for (const pass of PASSES) {
    for (const r of relationships) {
      if (anchors.has(r.index)) continue;
      for (const child of childEnds(r)) {
        const [id, parent] = [r[child].entity, r[child === "to" ? "from" : "to"].entity];
        const field = foreignKeyTo(pass, named.get(id)!, named.get(parent)!, r.label, taken.get(id)!, (name) => entityNames.has(name));
        if (field === undefined) continue;
        take(r, child, field);
        break;
      }
    }
  }
  const left = relationships.filter((r) => !anchors.has(r.index) && childEnds(r).length > 0);
  for (const e of entities) {
    const fields = e.fields.flatMap((f, i) => (isForeign(f) && !taken.get(e.id)!.has(i) ? [i] : []));
    const held = left.filter((r) => childEnds(r).some((end) => r[end].entity === e.id) && !anchors.has(r.index));
    const [field, r] = [fields[0], held[0]];
    if (fields.length !== 1 || held.length !== 1 || field === undefined || r === undefined) continue;
    // Its name says which entity it points at, so it can't be this one.
    const base = nameKey(foreignBase(e.fields[field]!.name));
    const elsewhere = entityNames.has(base) && ![r.from, r.to].some((end) => named.get(end.entity)!.names.some((n) => nameKey(n) === base));
    if (!elsewhere) take(r, childEnds(r).find((end) => r[end].entity === e.id)!, field);
  }
  return anchors;
};

/** A table that only ties others together: two or more foreign keys, and no key of its own. */
const isJoinTable = (fields: ReadonlyArray<ErField>): boolean =>
  fields.filter(isForeign).length >= 2 && fields.every((f) => !f.keys.includes("PK") || isForeign(f));

// ---------------------------------------------------------------- the model

/**
 * Converts Mermaid's entity relationship model and the `%% @arc` comments into an `ErModel`.
 * Fails with `CuratedRenderUnsupportedError` for anything the curated renderer does not draw,
 * so the pipeline falls back to Mermaid with the reason.
 */
export const normalizeErModel = (
  rawModel: unknown,
  annotations: ArcAnnotations,
  options: NormalizeErOptions = {},
): Effect.Effect<ErModel, CuratedRenderUnsupportedError> =>
  Effect.gen(function* () {
    if (rawModel === null || typeof rawModel !== "object") {
      return yield* unsupported("Mermaid parser did not return an entity relationship model object");
    }
    const raw = rawModel as RawErModel;
    const warnings: Array<string> = [];
    const rawEntities = raw.entities ?? [];
    if (rawEntities.length === 0) return yield* unsupported("the diagram has no entities");
    if (rawEntities.length > MAX_CURATED_ENTITIES) {
      return yield* unsupported(`the diagram has ${rawEntities.length} entities (${MAX_CURATED_ENTITIES} at most); split it`);
    }
    if ((raw.subgraphs ?? []).length > 0) {
      return yield* unsupported(`subgraph "${raw.subgraphs![0]!.name}" groups entities`);
    }
    const direction = (raw.direction ?? "TB").toUpperCase();
    // Mermaid reports TB both when it is asked for and when nothing is.
    if (direction === "BT") warnings.push("entities are drawn left to right; ignored direction BT");

    // ---- styling the source sets itself
    const styled: Array<string> = [];
    if ((raw.classes ?? []).length > 0) styled.push("classDef");
    for (const e of rawEntities) {
      if ((e.styles ?? []).length > 0) styled.push(`style ${e.name}`);
      if ((e.classes ?? []).some((c) => c !== "default")) styled.push(`class on ${e.name}`);
    }
    if (styled.length > 0) {
      const what = [...new Set(styled)].join(", ");
      if (options.forced !== true) {
        return yield* unsupported(`the source sets its own styles (${what}); pass --engine curated to draw it curated without them`);
      }
      warnings.push(`dropped the source's own styles: ${what}`);
    }

    // ---- entities
    const ids = new Set(rawEntities.map((e) => e.name));
    for (const id of [...Object.keys(annotations.nodes), ...annotations.focalNodes, ...annotations.focalEdges.flatMap((e) => [e.from, e.to])]) {
      if (!ids.has(id)) warnings.push(`no entity is named ${id}; ignored its @arc hint`);
    }
    const wanted = [...rawEntities.filter((e) => annotations.nodes[e.name]?.role === "focal").map((e) => e.name), ...annotations.focalNodes];
    const focal = [...new Set(wanted)].filter((id) => ids.has(id));
    for (const id of focal.slice(MAX_FOCAL)) warnings.push(`only ${MAX_FOCAL} focal entities are drawn; ignored ${id}`);
    const focalIds = new Set(focal.slice(0, MAX_FOCAL));

    const entities = rawEntities.map((e): ErEntity => {
      const hint = annotations.nodes[e.name];
      const fields = (e.attributes ?? []).map((a): ErField => {
        const comment = plain(a.comment);
        return {
          name: plain(a.name),
          type: plain(a.type),
          keys: KEYS.filter((k) => (a.keys ?? []).includes(k)),
          ...(comment.length > 0 ? { comment } : {}),
        };
      });
      const join = isJoinTable(fields);
      const asked = hint?.role === "focal" ? undefined : hint?.role;
      const role: ActorRole = focalIds.has(e.name) ? "focal" : (asked ?? "backend");
      const tag = hint?.tag ?? (join ? "JOIN" : undefined);
      return {
        id: e.name,
        label: plain(e.alias) || plain(e.name) || e.name,
        ...(tag !== undefined ? { tag: tag.toUpperCase() } : {}),
        ...(hint?.sublabel !== undefined ? { sublabel: hint.sublabel } : {}),
        role,
        join,
        fields,
      };
    });

    // ---- relationships
    const unanchored: Array<Unanchored> = [];
    for (const [index, r] of (raw.relationships ?? []).entries()) {
      if (r.from.subgraph === true || r.to.subgraph === true || !ids.has(r.from.name) || !ids.has(r.to.name)) {
        return yield* unsupported(`the relationship ${r.from.name} to ${r.to.name} doesn't join two entities`);
      }
      const ends = [r.from.cardinality ?? "", r.to.cardinality ?? ""];
      const odd = ends.find((c) => !CARDINALITIES.has(c));
      if (odd !== undefined) {
        return yield* unsupported(`the relationship ${r.from.name} to ${r.to.name} uses the "${odd}" cardinality`);
      }
      const label = labelLines(r.label ?? "").join(" · ");
      unanchored.push({
        index,
        from: { entity: r.from.name, cardinality: ends[0] as Cardinality },
        to: { entity: r.to.name, cardinality: ends[1] as Cardinality },
        label: label.length > 0 ? label : undefined,
      });
    }
    const anchors = anchorsFor(entities, unanchored);
    const byId = new Map(entities.map((e) => [e.id, e]));
    const focalEdges = focalEdgesFrom(annotations, warnings);
    const relationships = unanchored.map((r): ErRelationship => {
      const anchor = anchors.get(r.index);
      const end = (which: "from" | "to") => {
        if (anchor === undefined) return r[which];
        if (anchor.child === which) return { ...r[which], field: anchor.field };
        // The key it points at, when the parent has a single one.
        const keys = byId.get(r[which].entity)!.fields.flatMap((f, i) => (f.keys.includes("PK") ? [i] : []));
        const field = only(keys);
        return field !== undefined ? { ...r[which], field } : r[which];
      };
      return {
        index: r.index,
        from: end("from"),
        to: end("to"),
        ...(anchor !== undefined ? { foreignKey: anchor.child } : {}),
        identifying: raw.relationships![r.index]!.identifying !== false,
        ...(r.label !== undefined ? { label: r.label } : {}),
        // A relationship has no direction, so the hint may name its ends either way round.
        focal: focalEdges.some((f) => (f.from === r.from.entity && f.to === r.to.entity) || (f.from === r.to.entity && f.to === r.from.entity)),
      };
    });

    const accTitle = plain(raw.accTitle);
    const accDescr = plain(raw.accDescr);
    const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
    return {
      title:
        options.title ??
        annotations.title ??
        (accTitle.length > 0 ? accTitle : `${entities.slice(0, 3).map((e) => e.label).join(", ")} data model`),
      eyebrow: options.eyebrow ?? annotations.eyebrow ?? "Data model · Arc Diagram",
      description:
        accDescr.length > 0
          ? accDescr
          : `Entity relationship diagram of ${count(entities.length, "entity", "entities")} and ${count(relationships.length, "relationship", "relationships")}.`,
      direction: direction === "RL" ? "RL" : "LR",
      entities,
      relationships,
      warnings: [...new Set(warnings)],
    };
  });
