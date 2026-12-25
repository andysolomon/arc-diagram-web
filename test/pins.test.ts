import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import {
  addCuratedFlowNode,
  clearCuratedPin,
  clearCuratedPins,
  deleteCuratedFlowNode,
  hasCuratedPins,
  moveCuratedFlowNodeToCluster,
  renameCuratedErEntity,
  setCuratedPin,
} from "../src/engine/curated-sync.ts";
import { buildErMxFile } from "../src/engine/diagrams/er/drawio.ts";
import { buildFlowchartMxFile } from "../src/engine/diagrams/flowchart/drawio.ts";
import { insideShape, type Point, type PositionedFlowNode, type Rect } from "../src/engine/diagrams/flowchart/layout.ts";
import { roundedPath } from "../src/engine/diagrams/flowchart/view.ts";
import { readPositions } from "../src/engine/positions.ts";
import { clearSpot, pinFlowchartLayout } from "../src/engine/pinned-layout.ts";
import { buildExportArtifacts, renderLiveDiagram } from "../src/engine/pipeline.ts";
import { DIAGRAM_EXAMPLES } from "../src/examples/catalog.ts";

const example = (id: string): string => DIAGRAM_EXAMPLES.find((e) => e.id === id)!.source;

const OPTIONS = { theme: "arc", mode: "dark", dots: true } as const;

const render = (source: string) => Effect.runPromise(renderLiveDiagram(source, OPTIONS));

const renderFlow = async (source: string) => {
  const r = await render(source);
  assert.equal(r.kind, "flowchart", "expected the curated flowchart or state renderer");
  return r;
};

const renderEr = async (source: string) => {
  const r = await render(source);
  assert.equal(r.kind, "er", "expected the curated ER renderer");
  return r;
};

type Flow = Awaited<ReturnType<typeof renderFlow>>;

const node = (r: Flow, id: string): PositionedFlowNode => r.layout.nodes.find((n) => n.node.id === id)!;
const baseNode = (r: Flow, id: string): PositionedFlowNode => r.pinned.base.nodes.find((n) => n.node.id === id)!;

/** Where a node's centre is in the frame pins are written in. */
const pinFrameCentre = (r: Flow, id: string): Point => ({ x: node(r, id).cx - r.pinned.offset.x, y: node(r, id).cy - r.pinned.offset.y });

const near = (a: number, b: number, message: string): void => assert.ok(Math.abs(a - b) < 0.02, `${message}: ${a} is not ${b}`);

const meet = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width - 0.01 && b.x < a.x + a.width - 0.01 && a.y < b.y + b.height - 0.01 && b.y < a.y + a.height - 0.01;

const holds = (outer: Rect, inner: Rect): boolean =>
  inner.x >= outer.x - 0.01 && inner.y >= outer.y - 0.01 &&
  inner.x + inner.width <= outer.x + outer.width + 0.01 && inner.y + inner.height <= outer.y + outer.height + 0.01;

/** How far `p` is outside `r`: 0 on its border or inside. */
const outside = (p: Point, r: Rect): number =>
  Math.hypot(Math.max(r.x - p.x, 0, p.x - (r.x + r.width)), Math.max(r.y - p.y, 0, p.y - (r.y + r.height)));

/** Everything that must hold for any flowchart or state layout, pinned or not. */
const assertSoundFlowLayout = (r: Flow): void => {
  const { layout } = r;
  const end = (id: string): PositionedFlowNode | (Rect & { readonly frame: true }) =>
    layout.nodes.find((n) => n.node.id === id) ?? { ...layout.clusters.find((c) => c.cluster.id === id)!, frame: true };
  for (const e of layout.edges) {
    if (e.points.length === 0) continue;
    assert.ok(e.points.length >= 2, `edge ${e.edge.index} has a line`);
    const [first, last] = [e.points[0]!, e.points[e.points.length - 1]!];
    for (const [p, id] of [[first, e.edge.from], [last, e.edge.to]] as const) {
      const at = end(id);
      // On the outline the view draws: inside the shape, and no further in than a hair.
      assert.ok(outside(p, at) < 0.6, `edge ${e.edge.index} meets ${id}'s box`);
      if (!("frame" in at)) assert.ok(insideShape(at, p), `edge ${e.edge.index} ends on ${id}'s outline`);
    }
    for (const p of e.points) {
      assert.ok(p.x >= 0 && p.y >= 0 && p.x <= layout.width && p.y <= layout.height, `edge ${e.edge.index} is on the canvas`);
    }
    if (e.label !== undefined) {
      for (const n of layout.nodes) assert.ok(!meet(e.label, n), `the label of edge ${e.edge.index} is clear of ${n.node.id}`);
      assert.ok(holds({ x: 0, y: 0, width: layout.width, height: layout.height }, e.label), `the label of edge ${e.edge.index} is on the canvas`);
    }
  }
  for (const c of layout.clusters) {
    for (const n of layout.nodes.filter((k) => k.node.cluster === c.cluster.id)) {
      assert.ok(holds(c, n), `${c.cluster.id} encloses ${n.node.id}`);
    }
    for (const k of layout.clusters.filter((o) => o.cluster.parent === c.cluster.id)) {
      assert.ok(holds(c, k), `${c.cluster.id} encloses ${k.cluster.id}`);
    }
    assert.ok(holds(c, c.titleBox), `${c.cluster.id} holds its title`);
  }
  const canvas = { x: 0, y: 0, width: layout.width, height: layout.height };
  for (const n of layout.nodes) assert.ok(holds(canvas, n), `${n.node.id} is on the canvas`);
  assert.equal(Math.min(...layout.nodes.map((n) => n.x), ...layout.clusters.map((c) => c.x), ...layout.edges.flatMap((e) => e.points.map((p) => p.x))) >= 44, true, "the drawing keeps its margin");
};

/** Whether every run of a line is straight across or straight down. */
const orthogonal = (points: ReadonlyArray<Point>): boolean =>
  points.slice(1).every((p, i) => Math.abs(p.x - points[i]!.x) < 0.01 || Math.abs(p.y - points[i]!.y) < 0.01);

test("pins: the annotation is read, moved in place and cleared", () => {
  const source = example("flowchart-ingest");
  assert.equal(hasCuratedPins(source), false);

  const one = setCuratedPin(source, "Done", 880.126, 330);
  assert.match(one, /^ {2}%% @arc pos Done 880\.13 330$/m);
  assert.equal(hasCuratedPins(one), true);
  assert.deepEqual(readPositions(one).pins, { Done: { x: 880.13, y: 330 } });
  // It goes with the other annotations, above the first line of the diagram itself.
  const lines = one.split("\n");
  assert.ok(lines.findIndex((l) => l.includes("@arc pos")) < lines.findIndex((l) => l.includes("API([")));

  const two = setCuratedPin(one, "DLQ", -12, 40.5);
  assert.deepEqual(readPositions(two).pins, { Done: { x: 880.13, y: 330 }, DLQ: { x: -12, y: 40.5 } });

  // Moving a pin rewrites its line and adds none.
  const movedPin = setCuratedPin(two, "Done", 100, 200);
  assert.equal(movedPin.split("\n").length, two.split("\n").length);
  assert.deepEqual(readPositions(movedPin).pins["Done"], { x: 100, y: 200 });
  assert.equal(setCuratedPin(movedPin, "Done", 100, 200), movedPin, "the same place again changes nothing");

  assert.deepEqual(readPositions(clearCuratedPin(movedPin, "Done")).pins, { DLQ: { x: -12, y: 40.5 } });
  assert.equal(clearCuratedPin(movedPin, "Missing"), movedPin);
  assert.equal(clearCuratedPins(movedPin), source, "clearing every pin gives the source back as it was");
  assert.equal(clearCuratedPins(source), source);
  assert.equal(setCuratedPin(source, "two words", 1, 2), source, "a name with a space cannot be pinned");
});

test("pins: a pinned Flowchart node is drawn where it was put, and nothing else moves", async () => {
  const source = example("flowchart-ingest");
  const r0 = await renderFlow(source);
  assert.deepEqual(r0.pinned.pins, {});
  assert.deepEqual(r0.pinned.offset, { x: 0, y: 0 });
  assert.equal(r0.layout, r0.pinned.base, "without pins the automatic layout is used as it is");

  // Done is outside the subgraph, below and to the right of where ELK had it.
  const r1 = await renderFlow(setCuratedPin(source, "Done", 884, 332));
  assert.deepEqual(r1.pinned.pins, { Done: { x: 884, y: 332 } });
  assert.deepEqual(pinFrameCentre(r1, "Done"), { x: 884, y: 332 });
  assert.deepEqual(r1.pinned.base, r0.layout, "the automatic layout under the pins is the same");
  for (const n of r0.layout.nodes.filter((k) => k.node.id !== "Done")) {
    assert.deepEqual(pinFrameCentre(r1, n.node.id), { x: n.cx, y: n.cy }, `${n.node.id} stays`);
    assert.deepEqual(node(r1, n.node.id).textBox, n.textBox);
  }
  assert.deepEqual(node(r1, "Done").width, node(r0, "Done").width);
  assertSoundFlowLayout(r1);

  // Only the line that touches Done is drawn again, as an elbow.
  for (const e of r1.layout.edges) {
    const before = r0.layout.edges.find((k) => k.edge.index === e.edge.index)!;
    if (e.edge.from === "Done" || e.edge.to === "Done") {
      assert.notDeepEqual(e.points, before.points);
      assert.ok(orthogonal(e.points), "the redrawn line runs across and down only");
    } else {
      assert.deepEqual(e, before, `edge ${e.edge.index} is untouched`);
    }
  }
  assert.ok(r1.layout.height > r0.layout.height, "the canvas grew to hold the node");
  assert.ok(r1.layout.legend!.separatorY > r0.layout.legend!.separatorY, "and the legend moved down with it");
  assert.deepEqual(r1.layout.legend!.items.map((i) => i.x), r0.layout.legend!.items.map((i) => i.x));

  // Unpinning gives the automatic layout back exactly.
  const r2 = await renderFlow(clearCuratedPin(setCuratedPin(source, "Done", 884, 332), "Done"));
  assert.deepEqual(r2.layout, r0.layout);
});

test("pins: positions are in a frame that does not move when a node is dragged past the top or left", async () => {
  const source = example("flowchart-ingest");
  const r0 = await renderFlow(source);
  // Far up and to the left of everything: the picture has to shift to keep it on the canvas.
  const src = setCuratedPin(source, "Alert", -300, -200);
  const r1 = await renderFlow(src);
  assert.ok(r1.pinned.offset.x > 0 && r1.pinned.offset.y > 0, "the drawing was moved right and down");
  assert.deepEqual(pinFrameCentre(r1, "Alert"), { x: -300, y: -200 });
  for (const n of r0.layout.nodes.filter((k) => k.node.id !== "Alert")) {
    assert.deepEqual(pinFrameCentre(r1, n.node.id), { x: n.cx, y: n.cy }, `${n.node.id} is where it was in the frame`);
  }
  assertSoundFlowLayout(r1);

  // A second pin, read off the shifted canvas, does not disturb the first.
  const done = { x: node(r1, "Done").cx + 40 - r1.pinned.offset.x, y: node(r1, "Done").cy + 60 - r1.pinned.offset.y };
  const src2 = setCuratedPin(src, "Done", done.x, done.y);
  assert.match(src2, /^ {2}%% @arc pos Alert -300 -200$/m);
  const r2 = await renderFlow(src2);
  assert.deepEqual(pinFrameCentre(r2, "Alert"), { x: -300, y: -200 });
  assert.deepEqual(pinFrameCentre(r2, "Done"), done);
  near(node(r2, "Done").cx - node(r2, "Alert").cx, done.x + 300, "the two keep their distance");
  assertSoundFlowLayout(r2);
});

test("pins: a pinned node keeps its place when the diagram changes, and a new node is laid out automatically", async () => {
  const source = setCuratedPin(example("flowchart-ingest"), "API", 132, 320);
  const r0 = await renderFlow(source);
  const added = addCuratedFlowNode(source, r0.model);
  const r1 = await renderFlow(added.source);
  assert.equal(r1.layout.nodes.length, r0.layout.nodes.length + 1);
  assert.deepEqual(pinFrameCentre(r1, "API"), { x: 132, y: 320 });
  const fresh = node(r1, added.nodeId);
  assert.deepEqual({ x: fresh.x, y: fresh.y }, { x: baseNode(r1, added.nodeId).x + r1.pinned.offset.x, y: baseNode(r1, added.nodeId).y + r1.pinned.offset.y });
  assertSoundFlowLayout(r1);
});

test("pins: an unpinned node steps aside when a pinned one is put on top of it", async () => {
  const source = example("flowchart-ingest");
  const r0 = await renderFlow(source);
  const alert = node(r0, "Alert");
  // Done is pinned right where the layout puts Alert.
  const r1 = await renderFlow(setCuratedPin(source, "Done", alert.cx, alert.cy));
  assert.deepEqual(pinFrameCentre(r1, "Done"), { x: alert.cx, y: alert.cy }, "the pinned node is where it was put");
  assert.ok(!meet(node(r1, "Done"), node(r1, "Alert")), "the unpinned node moved out from under it");
  for (const a of r1.layout.nodes) {
    for (const b of r1.layout.nodes) if (a !== b) assert.ok(!meet(a, b), `${a.node.id} and ${b.node.id} do not overlap`);
  }
  assertSoundFlowLayout(r1);

  // Two pinned nodes are left where they were put, even on top of each other.
  const both = setCuratedPin(setCuratedPin(source, "Done", alert.cx, alert.cy), "Alert", alert.cx + 8, alert.cy);
  const r2 = await renderFlow(both);
  assert.deepEqual(pinFrameCentre(r2, "Alert"), { x: alert.cx + 8, y: alert.cy });
  assert.deepEqual(pinFrameCentre(r2, "Done"), { x: alert.cx, y: alert.cy });
});

test("pins: a subgraph is fitted around a member that was moved, and around one that joins it", async () => {
  const source = example("flowchart-ingest");
  const r0 = await renderFlow(source);
  const core0 = r0.layout.clusters.find((c) => c.cluster.id === "core")!;

  // DLQ is in `core`. Moved down, it stretches the subgraph.
  const dlq = node(r0, "DLQ");
  const r1 = await renderFlow(setCuratedPin(source, "DLQ", dlq.cx - 100, dlq.cy + 120));
  const core1 = r1.layout.clusters.find((c) => c.cluster.id === "core")!;
  assert.ok(core1.height > core0.height + 100);
  assertSoundFlowLayout(r1);

  // Done joins `core` and is pinned inside it in one edit, as a drop on the subgraph does.
  const moved = moveCuratedFlowNodeToCluster(source, r0.model, "Done", "core");
  assert.ok(moved !== undefined);
  const r2 = await renderFlow(setCuratedPin(moved.source, "Done", core0.x + core0.width / 2, core0.y + core0.height - 40));
  assert.equal(r2.model.nodes.find((n) => n.id === "Done")?.cluster, "core");
  assert.ok(holds(r2.layout.clusters.find((c) => c.cluster.id === "core")!, node(r2, "Done")));
  assertSoundFlowLayout(r2);
});

test("pins: deleting a pinned node removes its pin, and a pin for nothing is reported", async () => {
  const source = setCuratedPin(setCuratedPin(example("flowchart-ingest"), "Done", 884, 332), "Alert", 700, 400);
  const r0 = await renderFlow(source);
  const without = deleteCuratedFlowNode(source, r0.model, "Done");
  assert.doesNotMatch(without, /@arc pos Done/);
  assert.match(without, /@arc pos Alert 700 400/);
  const r1 = await renderFlow(without);
  assert.deepEqual(r1.warnings.filter((w) => w.includes("pinned")), []);

  const stale = await renderFlow(setCuratedPin(example("flowchart-ingest"), "Ghost", 10, 10));
  assert.deepEqual(stale.pinned.pins, {});
  assert.ok(stale.warnings.some((w) => w.includes('"Ghost"')), "a pin that names nothing is a warning");
  assert.deepEqual(stale.layout, stale.pinned.base);
});

test("pins: a State keeps its note beside it, a composite state encloses a moved child, and lines to its frame follow", async () => {
  const source = example("state-deployment");
  const r0 = await renderFlow(source);
  assert.equal(r0.model.kind, "state");
  const pending = node(r0, "Pending");
  const note0 = node(r0, "note:1");

  // A pin is written to two decimals, so the place asked for is a whole number here.
  const to = { x: Math.round(pending.cx) + 240, y: Math.round(pending.cy) + 10 };
  const src = setCuratedPin(setCuratedPin(source, "Pending", to.x, to.y), "Packed", Math.round(node(r0, "Packed").cx) + 160, Math.round(node(r0, "Packed").cy));
  const r1 = await renderFlow(src);
  assert.deepEqual(pinFrameCentre(r1, "Pending"), to);
  const note1 = node(r1, "note:1");
  near(note1.x - node(r1, "Pending").x, note0.x - pending.x, "the note is as far from its state as before");
  near(note1.y - node(r1, "Pending").y, note0.y - pending.y, "and at the same height");
  const noteLine = (r: Flow) => r.layout.edges.find((e) => e.edge.note !== undefined)!;
  near(noteLine(r1).points[0]!.x - node(r1, "Pending").x, noteLine(r0).points[0]!.x - pending.x, "the note's line went with them");

  const fulfil = r1.layout.clusters.find((c) => c.cluster.id === "Fulfil")!;
  assert.ok(fulfil.width > r0.layout.clusters.find((c) => c.cluster.id === "Fulfil")!.width + 100, "the composite state grew");
  assertSoundFlowLayout(r1);

  // A note cannot be pinned on its own.
  const r2 = await renderFlow(setCuratedPin(source, "note:1", 10, 10));
  assert.deepEqual(r2.pinned.pins, {});
  assert.ok(r2.warnings.some((w) => w.includes("placed automatically")));
  assert.deepEqual(r2.layout, r0.layout);
});

test("pins: a State diagram with bands is always laid out automatically", async () => {
  const source = example("state-ticket-bands");
  const r0 = await renderFlow(source);
  assert.ok((r0.layout.bands?.length ?? 0) > 0);
  const r1 = await renderFlow(setCuratedPin(source, "Triaged", 600, 600));
  assert.deepEqual(r1.pinned.pins, {});
  assert.deepEqual(r1.layout, r0.layout);
  assert.ok(r1.warnings.some((w) => w.includes('"Triaged"')));
});

test("pins: a pinned ER entity moves with its rows, and its relationships still meet the rows they did", async () => {
  const source = example("er-shop-orders");
  const r0 = await renderEr(source);
  const entity = (r: typeof r0, id: string) => r.layout.entities.find((e) => e.entity.id === id)!;
  const payment0 = entity(r0, "PAYMENT");
  const centre = (e: Rect): Point => ({ x: e.x + e.width / 2, y: e.y + e.height / 2 });

  // PAYMENT goes from the right of ORDER to below and left of it.
  const src = setCuratedPin(source, "PAYMENT", 320, 700);
  const r1 = await renderEr(src);
  const payment1 = entity(r1, "PAYMENT");
  const off = r1.pinned.offset;
  assert.deepEqual(centre(payment1), { x: 320 + off.x, y: 700 + off.y });
  assert.deepEqual(r1.pinned.pins, { PAYMENT: { x: 320, y: 700 } });
  // The rows moved with the card.
  assert.deepEqual(payment1.fields.map((f) => f.cy - payment1.y), payment0.fields.map((f) => f.cy - payment0.y));
  near(payment1.nameX - payment1.x, payment0.nameX - payment0.x, "names start where they did");
  for (const e of r0.layout.entities.filter((k) => k.entity.id !== "PAYMENT")) {
    assert.deepEqual({ x: entity(r1, e.entity.id).x - off.x, y: entity(r1, e.entity.id).y - off.y }, { x: e.x, y: e.y }, `${e.entity.id} stays`);
  }

  for (const rel of r1.layout.relationships) {
    const before = r0.layout.relationships.find((k) => k.relationship.index === rel.relationship.index)!;
    const touches = rel.relationship.from.entity === "PAYMENT" || rel.relationship.to.entity === "PAYMENT";
    assert.ok(orthogonal(rel.points));
    for (const [end, was, id] of [[rel.start, before.start, rel.relationship.from.entity], [rel.end, before.end, rel.relationship.to.entity]] as const) {
      const card = entity(r1, id);
      // On the left or right side of its card, leaving away from it.
      near(end.at.x, end.toward === 1 ? card.x + card.width : card.x, `relationship ${rel.relationship.index} meets ${id}'s side`);
      assert.ok(end.at.y > card.y && end.at.y < card.y + card.height);
      // At the height of the same row as before.
      near(end.at.y - card.y, was.at.y - entity(r0, id).y, `relationship ${rel.relationship.index} meets the same row of ${id}`);
    }
    assert.deepEqual(rel.points[0], rel.start.at);
    assert.deepEqual(rel.points[rel.points.length - 1], rel.end.at);
    if (!touches) assert.deepEqual(rel.points.map((p) => ({ x: p.x - off.x, y: p.y - off.y })), before.points, "other relationships are untouched");
    if (rel.label !== undefined) {
      for (const e of r1.layout.entities) assert.ok(!meet(rel.label, e), `the label of relationship ${rel.relationship.index} is clear of ${e.entity.id}`);
    }
  }
  const paidBy = r1.layout.relationships.find((k) => k.relationship.to.entity === "PAYMENT")!;
  assert.equal(paidBy.start.toward, -1, "it now leaves ORDER on the side that faces PAYMENT");
  assert.equal(paidBy.end.toward, 1);

  // Renaming the entity takes its pin with it, and Re-layout drops it.
  const renamed = renameCuratedErEntity(src, r1.model, "PAYMENT", "CHARGE");
  assert.match(renamed.source, /@arc pos CHARGE 320 700/);
  const r2 = await renderEr(renamed.source);
  assert.deepEqual(r2.pinned.pins, { CHARGE: { x: 320, y: 700 } });
  assert.deepEqual((await renderEr(clearCuratedPins(src))).layout, r0.layout);
});

test("pins: every export draws the pinned layout", async () => {
  const source = setCuratedPin(example("flowchart-ingest"), "Done", 884, 332);
  const r = await renderFlow(source);
  const unpinned = await renderFlow(example("flowchart-ingest"));
  const edge = r.layout.edges.find((e) => e.edge.to === "Done")!;
  const path = `d="${roundedPath(edge.points)}"`;
  assert.ok(!unpinned.svg.includes(path));

  const artifacts = await Effect.runPromise(buildExportArtifacts(source, r, OPTIONS));
  // PNG is drawn from `svg`, so it needs no check of its own.
  for (const [name, text] of [["svg", artifacts.svg], ["adaptive svg", artifacts.autoSvg], ["html", artifacts.html], ["draw.io svg", artifacts.drawioSvg]] as const) {
    assert.ok(text.includes(path), `${name} draws the redrawn line`);
  }
  assert.equal(artifacts.width, r.layout.width);
  assert.equal(artifacts.height, r.layout.height);
  assert.ok(artifacts.svg.includes(`height="${r.layout.height}"`));

  // draw.io gets the node's own geometry and the bends of its line.
  const done = node(r, "Done");
  const mx = buildFlowchartMxFile(r.model, r.layout, r.theme);
  assert.ok(mx.includes(`<mxGeometry x="${done.x}" y="${done.y}" width="${done.width}" height="${done.height}" as="geometry"/>`));
  for (const bend of edge.points.slice(1, -1)) assert.ok(mx.includes(`<mxPoint x="${bend.x}" y="${bend.y}"/>`));
  assert.ok(artifacts.drawioSvg.includes("content="));

  const erSource = setCuratedPin(example("er-shop-orders"), "PAYMENT", 320, 700);
  const er = await renderEr(erSource);
  const erArtifacts = await Effect.runPromise(buildExportArtifacts(erSource, er, OPTIONS));
  const payment = er.layout.entities.find((e) => e.entity.id === "PAYMENT")!;
  assert.ok(buildErMxFile(er.model, er.layout, er.theme).includes(`x="${payment.x}" y="${payment.y}"`));
  assert.equal(erArtifacts.height, er.layout.height);
  assert.ok(erArtifacts.html.includes(`height="${er.layout.height}"`));
});

test("pins: while a node is dragged the canvas is held still and nothing steps out of its way", async () => {
  const source = setCuratedPin(example("flowchart-ingest"), "Done", 884, 332);
  const r = await renderFlow(source);
  const alert = baseNode(r, "Alert");
  // Done is dragged far up and left, across Alert's place on the way.
  for (const at of [{ x: alert.cx, y: alert.cy }, { x: -400, y: -300 }]) {
    const preview = pinFlowchartLayout(r.model, r.pinned.base, { ...r.pinned.pins, Done: at }, {
      hold: { offset: r.pinned.offset, layout: r.layout },
      floating: "Done",
    });
    assert.deepEqual(preview.offset, r.pinned.offset);
    assert.equal(preview.layout.width, r.layout.width);
    assert.equal(preview.layout.height, r.layout.height);
    assert.deepEqual(preview.layout.legend, r.layout.legend);
    const done = preview.layout.nodes.find((n) => n.node.id === "Done")!;
    assert.deepEqual({ x: done.cx, y: done.cy }, { x: at.x + r.pinned.offset.x, y: at.y + r.pinned.offset.y });
    for (const n of r.layout.nodes.filter((k) => k.node.id !== "Done")) {
      const now = preview.layout.nodes.find((k) => k.node.id === n.node.id)!;
      assert.deepEqual({ x: now.x, y: now.y }, { x: n.x, y: n.y }, `${n.node.id} does not move during the drag`);
    }
  }
});

test("pins: a dropped node is nudged to the nearest clear spot", () => {
  const others = [{ x: 100, y: 100, width: 80, height: 40 }];
  const clear = { x: 300, y: 300, width: 60, height: 40 };
  assert.equal(clearSpot(clear, others, 8), clear, "a node that covers nothing stays where it was dropped");
  const spot = clearSpot({ x: 150, y: 110, width: 60, height: 40 }, others, 8);
  assert.ok(!meet(spot, { x: 92, y: 92, width: 96, height: 56 }), "it ends up clear of the other node, with a gap");
  assert.ok(Math.hypot(spot.x - 150, spot.y - 110) <= 60, "and not far from where it was dropped");
});

test("pins: a class diagram ignores them, as the skill does, since its classes can't be moved here", async () => {
  const source = (at: string): string => `classDiagram\n${at}  Shape <|-- Circle\n`;
  const [pinned, plain] = await Promise.all([render(source("  %% @arc pos Circle 600 400\n")), render(source(""))]);
  assert.equal(pinned.kind, "class");
  assert.deepEqual([pinned.width, pinned.height, pinned.warnings], [plain.width, plain.height, []]);
});

test("pins: a label moves aside when a moved state's line is drawn through it", async () => {
  const r = await renderFlow(`stateDiagram-v2
  %% @arc pos Failed 480 260
  [*] --> Idle
  Idle --> Active : start
  state Active {
    Running --> Waiting : block
  }
  Active --> Failed : crash
  Failed --> Idle : reset
`);
  for (const { edge, label } of r.layout.edges) {
    for (const o of r.layout.edges.filter((e) => label !== undefined && e.edge.index !== edge.index)) {
      o.points.slice(1).forEach((p, i) => {
        const q = o.points[i]!;
        const run = { x: Math.min(p.x, q.x) - 0.1, y: Math.min(p.y, q.y) - 0.1, width: Math.abs(p.x - q.x) + 0.2, height: Math.abs(p.y - q.y) + 0.2 };
        assert.ok(!meet(label!, run), `"${label!.text}" has the line of edge ${o.edge.index} through it`);
      });
    }
  }
});
