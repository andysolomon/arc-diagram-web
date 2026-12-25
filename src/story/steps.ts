import type { Cardinality, ErModel } from "../engine/diagrams/er/model.ts";
import type { FlowchartModel, FlowEdge } from "../engine/diagrams/flowchart/model.ts";
import type { SequenceDiagramModel, SequenceStatement } from "../engine/diagrams/sequence/model.ts";
import {
  actorName,
  entityName,
  flowNamer,
  keyOf,
  oneLine,
  type CuratedDiagram,
  type ElementKey,
} from "./elements.ts";

/** One stop of a walk through a diagram: what to say, and what to light up while saying it. */
export interface WalkStep {
  readonly title: string;
  readonly detail: string;
  readonly active: ReadonlyArray<ElementKey>;
  /** The line a dot travels along. */
  readonly along?: ElementKey | undefined;
}

/**
 * The author's own words for a step:
 *
 *   %% @arc step API->DB: The order is saved | Nothing has been charged yet
 *   %% @arc step 3: Stripe takes the money
 *
 * A step names a node, a pair of nodes, or in a sequence diagram the number of a message.
 */
interface StepNote {
  readonly target: string;
  readonly title: string;
  readonly detail: string;
}

const STEP_RE = /^\s*%%\s*@arc\s+step\s+(.+?)\s*:\s+(.+?)\s*$/i;

export const readStepNotes = (source: string): ReadonlyArray<StepNote> =>
  source.split(/\r?\n/).flatMap((line) => {
    const m = STEP_RE.exec(line);
    if (m === null) return [];
    const [title = "", ...detail] = m[2]!.split("|");
    return [{ target: m[1]!, title: title.trim(), detail: detail.join("|").trim() }];
  });

const splitPair = (target: string): readonly [from: string, to: string] | undefined => {
  const m = /^(\S+?)\s*[-.=]+>+\s*(\S+)$/.exec(target);
  return m === null ? undefined : [m[1]!, m[2]!];
};

/** Follows the arrows: on from where the last one led when it can, else from the earliest place reached. */
const inFlowOrder = (edges: ReadonlyArray<FlowEdge>): ReadonlyArray<FlowEdge> => {
  const left = edges.filter((e) => e.stroke !== "invisible" && e.note === undefined);
  const pointed = new Set(left.filter((e) => e.from !== e.to).map((e) => e.to));
  const reached = new Set(left.map((e) => e.from).filter((id) => !pointed.has(id)));
  const out: Array<FlowEdge> = [];
  let last: string | undefined;
  while (left.length > 0) {
    const next = [left.findIndex((e) => e.from === last), left.findIndex((e) => reached.has(e.from)), 0].find((i) => i >= 0)!;
    const [edge] = left.splice(next, 1);
    out.push(edge!);
    reached.add(edge!.from).add(edge!.to);
    last = edge!.to;
  }
  return out;
};

const flowSteps = (model: FlowchartModel): ReadonlyArray<WalkStep & { readonly from: string; readonly to: string }> => {
  const name = flowNamer(model);
  const caption = (id: string): string => oneLine(model.nodes.find((n) => n.id === id)?.sublabel ?? "");
  return inFlowOrder(model.edges).map((e) => {
    const from = name(e.from);
    const to = name(e.to);
    const label = oneLine(e.label ?? "");
    const isA = e.headStart === "triangle" ? `${to} is a kind of ${from}` : e.headEnd === "triangle" ? `${from} is a kind of ${to}` : undefined;
    const partOf = e.headStart.startsWith("diamond") ? `${to} is part of ${from}` : e.headEnd.startsWith("diamond") ? `${from} is part of ${to}` : undefined;
    return {
      title: (model.kind === "class" ? (isA ?? partOf) : undefined) ?? (e.from === e.to ? `${from} repeats` : `${from} → ${to}`),
      detail: label.length > 0 ? label : caption(e.to),
      active: [keyOf("node", e.from), keyOf("node", e.to), keyOf("edge", e.index)],
      along: keyOf("edge", e.index),
      from: e.from,
      to: e.to,
    };
  });
};

const HOW_MANY: Readonly<Record<Cardinality, string>> = {
  onlyOne: "one",
  zeroOrOne: "at most one",
  oneOrMore: "one or more",
  zeroOrMore: "any number",
};

const erSteps = (model: ErModel): ReadonlyArray<WalkStep & { readonly from: string; readonly to: string }> =>
  model.relationships.map((r) => {
    const from = entityName(model.entities, r.from.entity);
    const to = entityName(model.entities, r.to.entity);
    const label = oneLine(r.label ?? "");
    return {
      title: label.length > 0 ? `${from} ${label} ${to}` : `${from} → ${to}`,
      detail: `Each ${from} goes with ${HOW_MANY[r.to.cardinality]} of ${to}; each ${to} with ${HOW_MANY[r.from.cardinality]} of ${from}.`,
      active: [keyOf("entity", r.from.entity), keyOf("entity", r.to.entity), keyOf("relationship", r.index)],
      along: keyOf("relationship", r.index),
      from: r.from.entity,
      to: r.to.entity,
    };
  });

const BLOCKS = { alt: "If", opt: "Only if", loop: "Repeats:", par: "At the same time:", critical: "Critical:", break: "Stops if", rect: "" } as const;

const sequenceSteps = (model: SequenceDiagramModel): ReadonlyArray<WalkStep & { readonly from: string; readonly to: string; readonly index: number }> => {
  const out: Array<{ -readonly [K in keyof WalkStep]: WalkStep[K] } & { active: Array<ElementKey>; from: string; to: string; index: number }> = [];
  let notes = 0;
  /** Notes before the first message go with it. */
  let waiting: Array<{ key: ElementKey; text: string }> = [];
  const visit = (statements: ReadonlyArray<SequenceStatement>, inside: string): void => {
    for (const s of statements) {
      if (s.kind === "fragment") {
        s.sections.forEach((section, i) => {
          const label = oneLine(section.label);
          const word = s.operator === "alt" && i > 0 ? "Otherwise, if" : BLOCKS[s.operator];
          visit(section.statements, label.length > 0 && word.length > 0 ? `${word} ${label}.` : s.operator === "alt" && i > 0 ? "Otherwise." : inside);
        });
      } else if (s.kind === "note") {
        const note = { key: keyOf("note", notes), text: oneLine(s.text) };
        notes += 1;
        const last = out.at(-1);
        if (last === undefined) waiting.push(note);
        else {
          last.active.push(note.key);
          last.detail = `${last.detail} ${note.text}`.trim();
        }
      } else if (s.kind === "message") {
        const from = actorName(model, s.from);
        const to = actorName(model, s.to);
        const route = s.from === s.to ? from : `${from} → ${to}`;
        out.push({
          title: s.text.length > 0 ? oneLine(s.text) : route,
          detail: [inside, s.text.length > 0 ? route : "", ...waiting.map((n) => n.text)].filter((t) => t.length > 0).join(" "),
          active: [keyOf("actor", s.from), keyOf("actor", s.to), keyOf("message", s.index), ...waiting.map((n) => n.key)],
          along: keyOf("message", s.index),
          from: s.from,
          to: s.to,
          index: s.index,
        });
        waiting = [];
      }
    }
  };
  visit(model.statements, "");
  return out;
};

/**
 * The walk through a diagram. With `%% @arc step` comments the walk is exactly those, in the order
 * written. Without them it follows the arrows, or the messages down the page.
 */
export const walkSteps = (diagram: CuratedDiagram, source: string): ReadonlyArray<WalkStep> => {
  const steps: ReadonlyArray<WalkStep & { readonly from: string; readonly to: string; readonly index?: number }> =
    diagram.kind === "sequence" ? sequenceSteps(diagram.model) : diagram.kind === "er" ? erSteps(diagram.model) : flowSteps(diagram.model);
  const plain = ({ title, detail, active, along }: WalkStep): WalkStep => ({ title, detail, active, along });

  const things = new Set(
    diagram.kind === "sequence"
      ? diagram.model.actors.map((a) => a.id)
      : diagram.kind === "er"
        ? diagram.model.entities.map((e) => e.id)
        : diagram.model.nodes.map((n) => n.id),
  );
  const thingKind = diagram.kind === "sequence" ? "actor" : diagram.kind === "er" ? "entity" : "node";
  const used = new Map<string, number>();
  const told = readStepNotes(source).flatMap((note): ReadonlyArray<WalkStep> => {
    const pair = splitPair(note.target);
    if (pair !== undefined) {
      // A pair joined twice is told twice, in order.
      const seen = used.get(note.target) ?? 0;
      used.set(note.target, seen + 1);
      const all = steps.filter((s) => s.from === pair[0] && s.to === pair[1]);
      const step = all[seen] ?? all.at(-1);
      return step === undefined ? [] : [{ ...plain(step), title: note.title, detail: note.detail }];
    }
    if (diagram.kind === "sequence" && /^\d+$/.test(note.target)) {
      const step = steps.find((s) => s.index === Number(note.target));
      return step === undefined ? [] : [{ ...plain(step), title: note.title, detail: note.detail }];
    }
    return things.has(note.target) ? [{ title: note.title, detail: note.detail, active: [keyOf(thingKind, note.target)] }] : [];
  });
  return told.length > 0 ? told : steps.map(plain);
};
