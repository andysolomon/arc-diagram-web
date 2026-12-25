import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import {
  clearCuratedGroupPad,
  clearCuratedPins,
  hasCuratedPins,
  setCuratedGroupPad,
  setCuratedPin,
  unwrapCuratedFlowCluster,
} from "../src/engine/curated-sync.ts";
import type { Point, Rect } from "../src/engine/diagrams/flowchart/layout.ts";
import { SIDES, type Side } from "../src/engine/group-resize.ts";
import { extractArcAnnotations } from "../src/engine/parser/annotations.ts";
import { renderLiveDiagram } from "../src/engine/pipeline.ts";
import { DIAGRAM_EXAMPLES } from "../src/examples/catalog.ts";

const example = (id: string): string => DIAGRAM_EXAMPLES.find((e) => e.id === id)!.source;

const OPTIONS = { theme: "arc", mode: "dark", dots: true } as const;

const render = async (source: string) => {
  const r = await Effect.runPromise(renderLiveDiagram(source, OPTIONS));
  assert.equal(r.kind, "flowchart", "expected the curated flowchart or state renderer");
  return r;
};

type Flow = Awaited<ReturnType<typeof render>>;

const group = (r: Flow, id: string) => r.layout.clusters.find((c) => c.cluster.id === id)!;
const node = (r: Flow, id: string) => r.layout.nodes.find((n) => n.node.id === id)!;
const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };

const meet = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width - 0.01 && b.x < a.x + a.width - 0.01 && a.y < b.y + b.height - 0.01 && b.y < a.y + a.height - 0.01;
const holds = (outer: Rect, inner: Rect): boolean =>
  inner.x >= outer.x - 0.01 && inner.y >= outer.y - 0.01 &&
  inner.x + inner.width <= outer.x + outer.width + 0.01 && inner.y + inner.height <= outer.y + outer.height + 0.01;
/** How far `p` is from the border of `r`. */
const offBorder = (p: Point, r: Rect): number => {
  const out = Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.width), Math.max(r.y - p.y, 0, p.y - r.y - r.height));
  if (out > 0) return out;
  return Math.min(p.x - r.x, r.x + r.width - p.x, p.y - r.y, r.y + r.height - p.y);
};

/** Members are inside their group and nothing else is, nodes and labels are clear of each other, lines meet what they join. */
const assertSound = (r: Flow, what: string): void => {
  const { nodes, clusters, edges, width, height } = r.layout;
  const parent = new Map<string, string | undefined>([
    ...r.model.nodes.map((n) => [n.id, n.cluster] as const),
    ...r.model.clusters.map((c) => [c.id, c.parent] as const),
  ]);
  const inside = (id: string, c: string): boolean => {
    for (let p = parent.get(id); p !== undefined; p = parent.get(p)) if (p === c) return true;
    return false;
  };
  for (const c of clusters) {
    const cid = c.cluster.id;
    assert.ok(holds(c, c.titleBox), `${what}: the title of ${cid} is in its box`);
    for (const o of [...nodes.map((n) => ({ id: n.node.id, box: n as Rect })), ...clusters.map((k) => ({ id: k.cluster.id, box: k as Rect }))]) {
      if (o.id === cid || inside(cid, o.id)) continue;
      if (inside(o.id, cid)) assert.ok(holds(c, o.box), `${what}: ${cid} holds ${o.id}`);
      else assert.ok(!meet(c, o.box), `${what}: ${cid} is clear of ${o.id}`);
    }
  }
  nodes.forEach((a, i) => nodes.slice(i + 1).forEach((b) => assert.ok(!meet(a, b), `${what}: ${a.node.id} is clear of ${b.node.id}`)));
  for (const e of edges) {
    if (e.points.length === 0) continue;
    for (const [end, p] of [[e.edge.from, e.points[0]!], [e.edge.to, e.points[e.points.length - 1]!]] as const) {
      const n = nodes.find((k) => k.node.id === end);
      // A diamond or a circle narrows away from its box, so only its box is checked, with room for that.
      const slack = n === undefined ? 1 : n.node.shape === "diamond" || n.node.shape === "circle" ? Math.max(n.width, n.height) / 2 : 6;
      assert.ok(offBorder(p, n ?? group(r, end)) <= slack, `${what}: line ${e.edge.index} (${e.edge.from} to ${e.edge.to}) meets ${end}`);
    }
    if (e.label !== undefined) {
      for (const n of nodes) assert.ok(!meet(e.label, n), `${what}: the label "${e.label.text}" is clear of ${n.node.id}`);
    }
  }
  // A line between two things outside a group does not run through it, and none is slanted.
  for (const e of edges) {
    e.points.slice(1).forEach((b, i) => {
      const a = e.points[i]!;
      assert.ok(Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01, `${what}: line ${e.edge.index} is square`);
      const run = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
      for (const c of clusters) {
        const cid = c.cluster.id;
        if ([e.edge.from, e.edge.to].some((id) => id === cid || inside(id, cid))) continue;
        assert.ok(!meet(c, run), `${what}: line ${e.edge.index} (${e.edge.from} to ${e.edge.to}) keeps out of ${cid}`);
      }
    });
  }
  for (const b of [...nodes, ...clusters]) assert.ok(holds({ x: 0, y: 0, width, height }, b), `${what}: everything is on the canvas`);
};

test("resize: the annotation is read, changed in place and cleared", () => {
  const source = example("state-deployment");
  const one = setCuratedGroupPad(source, "Fulfil", { top: 0, right: 40.128, bottom: 24, left: -8 });
  assert.match(one, /^ {2}%% @arc pad Fulfil 0 40\.13 24 -8$/m);
  assert.deepEqual(extractArcAnnotations(one).pads, { Fulfil: { top: 0, right: 40.13, bottom: 24, left: -8 } });
  assert.equal(hasCuratedPins(one), true, "Re-layout is offered for a resized group");

  const two = setCuratedGroupPad(one, "Fulfil", { ...ZERO, left: 60 });
  assert.equal(two.split("\n").length, one.split("\n").length);
  assert.deepEqual(extractArcAnnotations(two).pads["Fulfil"], { ...ZERO, left: 60 });

  assert.equal(setCuratedGroupPad(two, "Fulfil", ZERO), source, "the automatic size needs no line");
  assert.equal(clearCuratedGroupPad(two, "Fulfil"), source);
  assert.equal(clearCuratedPins(setCuratedPin(two, "Paid", 1, 2)), source, "Re-layout clears sizes and pins");
  assert.equal(setCuratedGroupPad(source, "two words", { ...ZERO, left: 60 }), source);
});

test("resize: the Fulfilment box grows by what was asked, its states stay put in it, and what it reaches makes way", async () => {
  const source = example("state-deployment");
  const r0 = await render(source);
  assert.deepEqual(r0.pinned.groups["Fulfil"], { pad: ZERO, least: ZERO });
  assert.equal(r0.layout, r0.pinned.base, "nothing is redrawn without a size");
  const pad = { top: 20, right: 120, bottom: 60, left: 90 };
  const r1 = await render(setCuratedGroupPad(source, "Fulfil", pad));
  const [was, is] = [group(r0, "Fulfil"), group(r1, "Fulfil")];
  assert.equal(Math.round(is.width - was.width), 210);
  assert.equal(Math.round(is.height - was.height), 80);
  assert.deepEqual(r1.pinned.groups["Fulfil"], { pad, least: ZERO });
  for (const id of ["Picking", "Packed", "Shipped"]) {
    assert.equal(Math.round(node(r1, id).x - is.x - (node(r0, id).x - was.x)), 90, `${id} is where it was, with the new room on its left`);
  }
  assert.deepEqual(r1.warnings, r0.warnings);
  assertSound(r1, "Fulfil");
});

test("resize: every group of every example can be made larger on any side", async () => {
  let tried = 0;
  for (const e of DIAGRAM_EXAMPLES) {
    const r = await Effect.runPromise(renderLiveDiagram(e.source, OPTIONS));
    if (r.kind !== "flowchart") continue;
    for (const id of Object.keys(r.pinned.groups)) {
      const pads: ReadonlyArray<Partial<Record<Side, number>>> = [
        ...SIDES.flatMap((side) => [6, 40, 180].map((by) => ({ [side]: by }))),
        { top: 60, right: 60, bottom: 60, left: 60 },
      ];
      for (const some of pads) {
        const what = `${e.id} ${id} ${JSON.stringify(some)}`;
        const wide = await render(setCuratedGroupPad(e.source, id, { ...ZERO, ...some }));
        assert.deepEqual(wide.pinned.groups[id]!.pad, { ...ZERO, ...some }, what);
        assertSound(wide, what);
        tried += 1;
      }
    }
  }
  assert.ok(tried >= 26, `only ${tried} sizes tried`);
});

const NESTED = `flowchart LR
  subgraph outer [Outer]
    subgraph inner [Inner]
      a[Alpha] --> b[Beta]
    end
    b --> c[Gamma]
  end
  subgraph other [Other]
    x[Xi] --> y[Ypsilon]
  end
  c -->|done| x
  s[Start] --> a
  y --> t[End]
`;

test("resize: a group inside another uses the room there is, then takes the outer one with it", async () => {
  const r0 = await render(NESTED);
  assertSound(r0, "nested, as it was");
  for (const id of ["inner", "outer", "other"]) {
    for (const side of SIDES) {
      const r1 = await render(setCuratedGroupPad(NESTED, id, { ...ZERO, [side]: 130 }));
      assertSound(r1, `${id} ${side}`);
    }
  }
  const roomy = setCuratedGroupPad(NESTED, "outer", { ...ZERO, bottom: 100 });
  const r1 = await render(roomy);
  const r2 = await render(setCuratedGroupPad(roomy, "inner", { ...ZERO, bottom: 70 }));
  assert.equal(group(r2, "outer").height, group(r1, "outer").height, "the outer group had room to spare");
  assertSound(r2, "both");
});

test("resize: a group cannot be smaller than its contents, and stops at a pinned node", async () => {
  const source = example("flowchart-ingest");
  const r0 = await render(source);
  const id = Object.keys(r0.pinned.groups)[0]!;
  const small = await render(setCuratedGroupPad(source, id, { top: -500, right: -500, bottom: -500, left: -500 }));
  assert.equal(group(small, id).width, group(r0, id).width);
  assert.equal(group(small, id).height, group(r0, id).height);

  // A node outside the group, pinned 60 to its right, at its height.
  const box = group(r0, id);
  const outsider = r0.layout.nodes.find((n) => n.node.cluster === undefined && r0.model.nodes.find((m) => m.id === n.node.id)?.cluster === undefined)!;
  const at = { x: Math.round(box.x + box.width + 60 + outsider.width / 2), y: Math.round(box.y + box.height / 2) };
  const pinned = setCuratedPin(source, outsider.node.id, at.x, at.y);
  const r1 = await render(setCuratedGroupPad(pinned, id, { ...ZERO, right: 300 }));
  const now = node(r1, outsider.node.id);
  assert.ok(!meet(group(r1, id), now), "the group stops before it");
  assert.equal(Math.round(now.cx - r1.pinned.offset.x), at.x, "and it has not moved");
  assert.ok(r1.pinned.groups[id]!.pad.right < 60);
});

test("resize: a member moved about inside a resized group leaves its sides where they are", async () => {
  const source = setCuratedGroupPad(example("state-deployment"), "Fulfil", { top: 0, right: 200, bottom: 0, left: 0 });
  const r0 = await render(source);
  const packed = node(r0, "Packed");
  const r1 = await render(setCuratedPin(source, "Packed", Math.round(packed.cx - r0.pinned.offset.x) + 80, Math.round(packed.cy - r0.pinned.offset.y)));
  assert.equal(Math.round(group(r1, "Fulfil").width), Math.round(group(r0, "Fulfil").width));
  assert.ok(holds(group(r1, "Fulfil"), node(r1, "Packed")));
});

test("resize: ungrouping drops the size, a size for nothing is reported, and exports draw the resized group", async () => {
  const source = example("flowchart-ingest");
  const r0 = await render(source);
  const id = Object.keys(r0.pinned.groups)[0]!;
  const wide = setCuratedGroupPad(source, id, { ...ZERO, right: 100 });
  assert.doesNotMatch(unwrapCuratedFlowCluster(wide, r0.model, id), /@arc pad/);
  const ghost = await render(setCuratedGroupPad(source, "Ghost", { ...ZERO, right: 100 }));
  assert.ok(ghost.warnings.some((w) => w.includes('size of "Ghost"')));

  const r1 = await render(wide);
  assert.ok(r1.svg.includes(`width="${group(r1, id).width}"`), "the SVG draws the group at its new width");
});
