import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import {
  addCuratedErEntity,
  addCuratedErField,
  deleteCuratedErEntity,
  deleteCuratedErField,
  deleteCuratedErRelationship,
  deleteCuratedFlowNode,
  findErLineForField,
  findFlowLineForCluster,
  getErFieldText,
  insertCuratedErRelationship,
  moveCuratedFlowNodeToCluster,
  renameCuratedErEntity,
  renameCuratedFlowCluster,
  renameCuratedFlowNode,
  setCuratedErCardinality,
  setCuratedErFieldText,
  setCuratedErIdentifying,
  setCuratedFlowNodeShape,
  unwrapCuratedFlowCluster,
} from "../src/engine/curated-sync.ts";
import { renderLiveDiagram } from "../src/engine/pipeline.ts";
import { DIAGRAM_EXAMPLES } from "../src/examples/catalog.ts";

const example = (id: string): string => DIAGRAM_EXAMPLES.find((e) => e.id === id)!.source;

const render = (source: string) =>
  Effect.runPromise(renderLiveDiagram(source, { theme: "arc", mode: "dark", dots: true }));

const renderFlow = async (source: string, kind: "flowchart" | "state") => {
  const r = await render(source);
  assert.equal(r.kind, "flowchart", "expected the curated flowchart or state renderer");
  assert.equal(r.model.kind, kind);
  assert.equal(r.layout.nodes.length, r.model.nodes.length);
  return r;
};

const renderEr = async (source: string) => {
  const r = await render(source);
  assert.equal(r.kind, "er", "expected the curated ER renderer");
  assert.equal(r.layout.entities.length, r.model.entities.length);
  return r;
};

const ids = (items: ReadonlyArray<{ readonly id: string }>): Array<string> => items.map((i) => i.id).sort();

test("edit: deleting a Flowchart node removes its edges and annotations and keeps its neighbours", async () => {
  const source = example("flowchart-ingest");
  const r0 = await renderFlow(source, "flowchart");

  // Store is declared on the edge from Validate, and Done on the edge from Store.
  const src = deleteCuratedFlowNode(source, r0.model, "Store");
  const r1 = await renderFlow(src, "flowchart");
  assert.deepEqual(ids(r1.model.nodes), ids(r0.model.nodes).filter((id) => id !== "Store"));
  assert.equal(r1.model.edges.some((e) => e.from === "Store" || e.to === "Store"), false);
  assert.equal(r1.model.edges.length, r0.model.edges.length - 2);
  const done = (r: typeof r0) => r.model.nodes.find((n) => n.id === "Done");
  assert.deepEqual([done(r1)?.label, done(r1)?.shape], [done(r0)?.label, done(r0)?.shape]);
  assert.equal(r1.model.nodes.find((n) => n.id === "Validate")?.shape, "diamond");
  assert.doesNotMatch(src, /focal-edge/, "the focal edge went with the node");

  // Validate is the focal node and declares itself on the edge from Q.
  const src2 = deleteCuratedFlowNode(source, r0.model, "Validate");
  const r2 = await renderFlow(src2, "flowchart");
  assert.equal(r2.model.nodes.some((n) => n.id === "Validate"), false);
  assert.doesNotMatch(src2, /focal-node/);
  assert.deepEqual(ids(r2.model.nodes), ids(r0.model.nodes).filter((id) => id !== "Validate"));

  // API carries an `@arc node` annotation.
  const src3 = deleteCuratedFlowNode(source, r0.model, "API");
  assert.doesNotMatch(src3, /@arc node API/);
  const r3 = await renderFlow(src3, "flowchart");
  assert.equal(r3.model.nodes.find((n) => n.id === "Q")?.shape, "subroutine");

  assert.equal(deleteCuratedFlowNode(source, r0.model, "Missing"), source);
});

test("edit: a node used on a chained line is left alone", async () => {
  const source = "flowchart LR\n  A[One] --> B[Two] --> C[Three]\n  C --> D\n";
  const r0 = await renderFlow(source, "flowchart");
  assert.equal(deleteCuratedFlowNode(source, r0.model, "B"), source);
  // D is only on a simple line, and C must survive the loss of that line.
  const src = deleteCuratedFlowNode(source, r0.model, "D");
  const r1 = await renderFlow(src, "flowchart");
  assert.deepEqual(ids(r1.model.nodes), ["A", "B", "C"]);
});

test("edit: deleting a node keeps a neighbour that was only named on the removed edge", async () => {
  const source = "flowchart LR\n  A[One] --> B\n  A --> C\n";
  const r0 = await renderFlow(source, "flowchart");
  const src = deleteCuratedFlowNode(source, r0.model, "A");
  const r1 = await renderFlow(src, "flowchart");
  assert.deepEqual(ids(r1.model.nodes), ["B", "C"]);
});

test("edit: deleting a State removes its transitions, description, note and annotations", async () => {
  const source = example("state-deployment");
  const r0 = await renderFlow(source, "state");

  const src = deleteCuratedFlowNode(source, r0.model, "Pending");
  const r1 = await renderFlow(src, "state");
  assert.equal(r1.model.nodes.some((n) => n.id === "Pending"), false);
  assert.equal(r1.model.nodes.some((n) => n.shape === "note"), false, "its note went with it");
  assert.doesNotMatch(src, /Pending/);
  assert.ok(r1.model.nodes.some((n) => n.id === "Cart"));
  assert.ok(r1.model.nodes.some((n) => n.id === "Paid"));

  const src2 = deleteCuratedFlowNode(source, r0.model, "Paid");
  const r2 = await renderFlow(src2, "state");
  assert.equal(r2.model.nodes.some((n) => n.id === "Paid"), false);
  assert.doesNotMatch(src2, /focal-node/);
  assert.doesNotMatch(src2, /focal-edge/);
  assert.doesNotMatch(src2, /funds held/);

  // A note can be deleted by itself.
  const note = r0.model.nodes.find((n) => n.shape === "note")!;
  const src3 = deleteCuratedFlowNode(source, r0.model, note.id);
  const r3 = await renderFlow(src3, "state");
  assert.equal(r3.model.nodes.some((n) => n.shape === "note"), false);
  assert.equal(r3.model.nodes.length, r0.model.nodes.length - 1);

  // Refunded is only named on transitions; deleting Closed must not take it along.
  const src4 = deleteCuratedFlowNode(source, r0.model, "Closed");
  const r4 = await renderFlow(src4, "state");
  assert.equal(r4.model.nodes.some((n) => n.id === "Closed"), false);
  assert.ok(r4.model.nodes.some((n) => n.id === "Refunded"));
});

test("edit: a Flowchart node's shape changes by swapping its brackets", async () => {
  const source = example("flowchart-ingest");
  const r0 = await renderFlow(source, "flowchart");

  let src = setCuratedFlowNodeShape(source, r0.model, "DLQ", "hexagon");
  assert.match(src, /DLQ\{\{Dead letters\}\}/);
  let r = await renderFlow(src, "flowchart");
  assert.equal(r.model.nodes.find((n) => n.id === "DLQ")?.shape, "hexagon");

  for (const shape of ["doublecircle", "stadium", "cylinder", "circle", "subroutine", "round", "diamond", "rect"] as const) {
    src = setCuratedFlowNodeShape(src, r.model, "DLQ", shape);
    r = await renderFlow(src, "flowchart");
    assert.equal(r.model.nodes.find((n) => n.id === "DLQ")?.shape, shape);
    assert.equal(r.model.nodes.find((n) => n.id === "DLQ")?.label, "Dead letters");
  }
  assert.equal(r.model.nodes.length, r0.model.nodes.length);
  assert.equal(r.model.edges.length, r0.model.edges.length);

  // A label with a line break keeps both lines, and renaming a double circle keeps its shape.
  src = setCuratedFlowNodeShape(source, r0.model, "Store", "doublecircle");
  r = await renderFlow(src, "flowchart");
  assert.equal(r.model.nodes.find((n) => n.id === "Store")?.shape, "doublecircle");
  src = renameCuratedFlowNode(src, r.model, "Store", "Warehouse");
  assert.match(src, /Store\(\(\(Warehouse\)\)\)/);
  r = await renderFlow(src, "flowchart");
  assert.deepEqual(
    [r.model.nodes.find((n) => n.id === "Store")?.shape, r.model.nodes.find((n) => n.id === "Store")?.label],
    ["doublecircle", "Warehouse"],
  );

  // A bare node gets a declaration.
  const bare = "flowchart LR\n  A --> B\n";
  const rb = await renderFlow(bare, "flowchart");
  const shaped = setCuratedFlowNodeShape(bare, rb.model, "B", "diamond");
  const rs = await renderFlow(shaped, "flowchart");
  assert.equal(rs.model.nodes.find((n) => n.id === "B")?.shape, "diamond");
  assert.equal(rs.model.nodes.length, 2);
});

test("edit: a subgraph can be renamed, removed and created", async () => {
  const source = example("flowchart-ingest");
  const r0 = await renderFlow(source, "flowchart");
  const cluster = r0.model.clusters[0]!;
  assert.equal(findFlowLineForCluster(source, r0.model, cluster.id), source.split("\n").findIndex((l) => l.includes("subgraph")) + 1);

  const renamed = renameCuratedFlowCluster(source, r0.model, cluster.id, "Ingest core");
  assert.match(renamed, /^\s*subgraph core \[Ingest core\]$/m);
  const r1 = await renderFlow(renamed, "flowchart");
  assert.deepEqual([r1.model.clusters[0]?.id, r1.model.clusters[0]?.title], [cluster.id, "Ingest core"]);

  // Committing the title it already has leaves the header exactly as it was written.
  const quoted = source.replace("subgraph core [Core service]", 'subgraph core["Core service"]');
  const rq = await renderFlow(quoted, "flowchart");
  assert.equal(renameCuratedFlowCluster(quoted, rq.model, "core", "Core service"), quoted);

  const unwrapped = unwrapCuratedFlowCluster(source, r0.model, cluster.id);
  assert.doesNotMatch(unwrapped, /subgraph|^\s*end\s*$/m);
  const r2 = await renderFlow(unwrapped, "flowchart");
  assert.equal(r2.model.clusters.length, 0);
  assert.deepEqual(ids(r2.model.nodes), ids(r0.model.nodes));
  assert.equal(r2.model.edges.length, r0.model.edges.length);

  const wrapped = moveCuratedFlowNodeToCluster(source, r0.model, "Done", "new");
  assert.ok(wrapped?.clusterId !== undefined);
  const r3 = await renderFlow(wrapped.source, "flowchart");
  assert.equal(r3.model.clusters.length, 2);
  assert.equal(r3.model.nodes.find((n) => n.id === "Done")?.cluster, wrapped.clusterId);
  assert.equal(r3.model.nodes.find((n) => n.id === "Done")?.label, "Indexed");
  assert.equal(findFlowLineForCluster(wrapped.source, r3.model, wrapped.clusterId), wrapped.line);
});

test("edit: a node can be moved into, between and out of subgraphs", async () => {
  const source = example("flowchart-ingest");
  const r0 = await renderFlow(source, "flowchart");
  const clusterOf = (r: typeof r0, id: string) => r.model.nodes.find((n) => n.id === id)?.cluster;
  const shapeOf = (r: typeof r0, id: string) => r.model.nodes.find((n) => n.id === id)?.shape;
  const edges = (r: typeof r0) => r.model.edges.map((e) => `${e.from}>${e.to}:${e.label ?? ""}:${e.stroke}`).sort();
  assert.deepEqual(
    ["Q", "Validate", "Store", "DLQ", "API", "Done", "Alert"].map((id) => clusterOf(r0, id)),
    ["core", "core", "core", "core", undefined, undefined, undefined],
  );

  // In: API joins the group and nothing else moves.
  const into = moveCuratedFlowNodeToCluster(source, r0.model, "API", "core");
  assert.ok(into !== undefined);
  const r1 = await renderFlow(into.source, "flowchart");
  assert.equal(clusterOf(r1, "API"), "core");
  assert.equal(clusterOf(r1, "Done"), undefined);
  assert.deepEqual(edges(r1), edges(r0));
  assert.deepEqual(ids(r1.model.nodes), ids(r0.model.nodes));

  // Out: Store leaves, and Validate (named only on edges with Store, DLQ and Q) stays in.
  const out = moveCuratedFlowNodeToCluster(source, r0.model, "Store", undefined);
  assert.ok(out !== undefined);
  const r2 = await renderFlow(out.source, "flowchart");
  assert.equal(clusterOf(r2, "Store"), undefined);
  assert.deepEqual(
    ["Q", "Validate", "DLQ"].map((id) => clusterOf(r2, id)),
    ["core", "core", "core"],
  );
  assert.equal(shapeOf(r2, "Store"), "cylinder");
  assert.deepEqual(edges(r2), edges(r0));
  assert.equal(r2.model.edges.find((e) => e.from === "Validate" && e.to === "Store")?.focal, true);

  // Out, for a node every other edge in the group hangs off: its neighbours all stay behind.
  const hub = moveCuratedFlowNodeToCluster(source, r0.model, "Validate", undefined);
  assert.ok(hub !== undefined);
  const r3 = await renderFlow(hub.source, "flowchart");
  assert.equal(clusterOf(r3, "Validate"), undefined);
  assert.deepEqual(
    ["Q", "Store", "DLQ"].map((id) => clusterOf(r3, id)),
    ["core", "core", "core"],
  );
  assert.equal(shapeOf(r3, "Validate"), "diamond");
  assert.equal(shapeOf(r3, "Store"), "cylinder");
  assert.deepEqual(edges(r3), edges(r0));

  // Between: from one group to another.
  const grouped = moveCuratedFlowNodeToCluster(source, r0.model, "Done", "new")!;
  const r4 = await renderFlow(grouped.source, "flowchart");
  const across = moveCuratedFlowNodeToCluster(grouped.source, r4.model, "DLQ", grouped.clusterId);
  assert.ok(across !== undefined);
  const r5 = await renderFlow(across.source, "flowchart");
  assert.equal(clusterOf(r5, "DLQ"), grouped.clusterId);
  assert.equal(clusterOf(r5, "Validate"), "core");
  assert.deepEqual(edges(r5), edges(r0));

  // Moving to where it already is, or to a group that does not exist, does nothing.
  assert.equal(moveCuratedFlowNodeToCluster(source, r0.model, "Store", "core"), undefined);
  assert.equal(moveCuratedFlowNodeToCluster(source, r0.model, "API", undefined), undefined);
  assert.equal(moveCuratedFlowNodeToCluster(source, r0.model, "API", "nope"), undefined);
});

test("edit: a composite state can be renamed", async () => {
  const source = example("state-deployment");
  const r0 = await renderFlow(source, "state");
  const composite = r0.model.clusters.find((c) => c.id === "Fulfil")!;
  const renamed = renameCuratedFlowCluster(source, r0.model, composite.id, "Shipping");
  assert.match(renamed, /^\s*state "Shipping" as Fulfil \{$/m);
  const r1 = await renderFlow(renamed, "state");
  assert.equal(r1.model.clusters.find((c) => c.id === "Fulfil")?.title, "Shipping");
  assert.equal(r1.model.edges.length, r0.model.edges.length);
  assert.equal(unwrapCuratedFlowCluster(source, r0.model, composite.id), source);
});

test("edit: ER entities can be added, renamed and deleted", async () => {
  const source = example("er-billing");
  const r0 = await renderEr(source);

  const added = addCuratedErEntity(source, r0.model);
  const r1 = await renderEr(added.source);
  assert.equal(r1.model.entities.length, r0.model.entities.length + 1);
  assert.equal(r1.model.entities.find((e) => e.id === added.entityId)?.fields.length, 1);
  assert.equal(added.source.split("\n")[added.line - 1]?.trim(), `${added.entityId} {`);

  // Renaming follows the entity through its block, its relationships and its annotations.
  const renamed = renameCuratedErEntity(source, r0.model, "SUBSCRIPTION", "plan seat");
  assert.equal(renamed.entityId, "plan_seat");
  assert.doesNotMatch(renamed.source, /\bSUBSCRIPTION\b/);
  assert.match(renamed.source, /focal-node: plan_seat/);
  assert.match(renamed.source, /focal-edge: WORKSPACE->plan_seat/);
  const r2 = await renderEr(renamed.source);
  assert.equal(r2.model.entities.length, r0.model.entities.length);
  assert.equal(r2.model.relationships.length, r0.model.relationships.length);
  const seat = r2.model.entities.find((e) => e.id === "plan_seat")!;
  assert.equal(seat.role, "focal");
  assert.equal(seat.fields.length, 5);
  assert.equal(r2.model.relationships.filter((r) => r.focal).length, 1);

  // A name that is already taken, or empty, changes nothing.
  assert.equal(renameCuratedErEntity(source, r0.model, "PLAN", "USER").source, source);
  assert.equal(renameCuratedErEntity(source, r0.model, "PLAN", "  ").source, source);
  assert.equal(renameCuratedErEntity(source, r0.model, "PLAN", "PLAN").source, source);

  const deleted = deleteCuratedErEntity(source, r0.model, "SUBSCRIPTION");
  assert.doesNotMatch(deleted, /SUBSCRIPTION/);
  assert.doesNotMatch(deleted, /focal-node|focal-edge/);
  const r3 = await renderEr(deleted);
  assert.deepEqual(ids(r3.model.entities), ids(r0.model.entities).filter((id) => id !== "SUBSCRIPTION"));
  assert.equal(r3.model.relationships.length, r0.model.relationships.length - 3);
  assert.equal(r3.model.entities.find((e) => e.id === "PLAN")?.role, "external");
});

test("edit: an ER entity with an alias is renamed through its alias", async () => {
  const source = 'erDiagram\n  CUSTOMER ||--o{ ORD : places\n  ORD["Order"] {\n    uuid id PK\n  }\n';
  const r0 = await renderEr(source);
  const renamed = renameCuratedErEntity(source, r0.model, "ORD", "Purchase order");
  assert.equal(renamed.entityId, "ORD");
  const r1 = await renderEr(renamed.source);
  assert.equal(r1.model.entities.find((e) => e.id === "ORD")?.label, "Purchase order");
  assert.equal(r1.model.relationships.length, 1);
});

test("edit: ER relationships can be added, changed and deleted", async () => {
  const source = example("er-shop-orders");
  const r0 = await renderEr(source);

  const inserted = insertCuratedErRelationship(source, r0.model, "PRODUCT", "PAYMENT");
  assert.ok(inserted !== undefined);
  const r1 = await renderEr(inserted.source);
  assert.equal(r1.model.relationships.length, r0.model.relationships.length + 1);
  const fresh = r1.model.relationships.find((r) => r.index === inserted.relationshipIndex)!;
  assert.deepEqual([fresh.from.entity, fresh.to.entity].sort(), ["PAYMENT", "PRODUCT"]);
  assert.match(inserted.source.split("\n")[inserted.line - 1]!, /PRODUCT \|\|--o\{ PAYMENT : relates/);
  assert.equal(insertCuratedErRelationship(source, r0.model, "PRODUCT", "PRODUCT"), undefined);
  assert.equal(insertCuratedErRelationship(source, r0.model, "PRODUCT", "NOPE"), undefined);

  // CUSTOMER ||--o{ ORDER : places
  const rel = r0.model.relationships.find(
    (r) => [r.from.entity, r.to.entity].sort().join() === "CUSTOMER,ORDER",
  )!;
  const endOf = (entity: string) => (rel.from.entity === entity ? "from" : "to");
  const cardinalityOf = (r: typeof r0, entity: string) => {
    const found = r.model.relationships.find((x) => x.index === rel.index)!;
    return found.from.entity === entity ? found.from.cardinality : found.to.cardinality;
  };
  assert.equal(cardinalityOf(r0, "CUSTOMER"), "onlyOne");
  assert.equal(cardinalityOf(r0, "ORDER"), "zeroOrMore");

  let src = setCuratedErCardinality(source, r0.model, rel.index, endOf("ORDER"), "oneOrMore");
  assert.match(src, /^\s*CUSTOMER \|\|--\|\{ ORDER : places$/m);
  let r = await renderEr(src);
  assert.equal(cardinalityOf(r, "ORDER"), "oneOrMore");
  assert.equal(cardinalityOf(r, "CUSTOMER"), "onlyOne");

  src = setCuratedErCardinality(src, r.model, rel.index, endOf("CUSTOMER"), "zeroOrOne");
  assert.match(src, /^\s*CUSTOMER \|o--\|\{ ORDER : places$/m);
  r = await renderEr(src);
  assert.equal(cardinalityOf(r, "CUSTOMER"), "zeroOrOne");
  assert.equal(cardinalityOf(r, "ORDER"), "oneOrMore");

  for (const value of ["onlyOne", "zeroOrOne", "oneOrMore", "zeroOrMore"] as const) {
    for (const entity of ["CUSTOMER", "ORDER"]) {
      src = setCuratedErCardinality(src, r.model, rel.index, endOf(entity), value);
      r = await renderEr(src);
      assert.equal(cardinalityOf(r, entity), value, `${entity} ${value}`);
    }
  }

  src = setCuratedErIdentifying(source, r0.model, rel.index, false);
  assert.match(src, /^\s*CUSTOMER \|\|\.\.o\{ ORDER : places$/m);
  r = await renderEr(src);
  assert.equal(r.model.relationships.find((x) => x.index === rel.index)?.identifying, false);
  assert.equal(r.model.relationships.find((x) => x.index === rel.index)?.focal, true);

  const deleted = deleteCuratedErRelationship(source, r0.model, rel.index);
  assert.doesNotMatch(deleted, /places/);
  assert.doesNotMatch(deleted, /focal-edge/);
  const r2 = await renderEr(deleted);
  assert.equal(r2.model.relationships.length, r0.model.relationships.length - 1);
  assert.equal(r2.model.entities.length, r0.model.entities.length);
});

test("edit: deleting a relationship keeps an entity that had no block of its own", async () => {
  const source = "erDiagram\n  A ||--o{ B : has\n  A {\n    uuid id PK\n  }\n";
  const r0 = await renderEr(source);
  const deleted = deleteCuratedErRelationship(source, r0.model, 0);
  const r1 = await renderEr(deleted);
  assert.deepEqual(ids(r1.model.entities), ["A", "B"]);
  assert.equal(r1.model.relationships.length, 0);
});

test("edit: ER fields can be added, edited and deleted", async () => {
  const source = example("er-shop-orders");
  const r0 = await renderEr(source);
  const fields = (r: typeof r0, entity: string) =>
    r.model.entities.find((e) => e.id === entity)!.fields.map((f) => f.name);

  assert.equal(getErFieldText(source, "ORDER", 2), 'uuid address_id FK "Empty for pickup"');
  assert.equal(source.split("\n")[findErLineForField(source, "ORDER", 0)! - 1]?.trim(), "uuid id PK");

  const added = addCuratedErField(source, r0.model, "ORDER");
  assert.ok(added !== undefined);
  let r = await renderEr(added.source);
  assert.deepEqual(fields(r, "ORDER"), [...fields(r0, "ORDER"), "field_1"]);
  assert.equal(added.fieldIndex, fields(r0, "ORDER").length);
  assert.equal(getErFieldText(added.source, "ORDER", added.fieldIndex), "text field_1");
  assert.deepEqual(fields(r, "ORDER_ITEM"), fields(r0, "ORDER_ITEM"));

  let src = setCuratedErFieldText(added.source, "ORDER", added.fieldIndex, "  timestamp   shipped_at UK ");
  r = await renderEr(src);
  const edited = r.model.entities.find((e) => e.id === "ORDER")!.fields[added.fieldIndex]!;
  assert.deepEqual([edited.type, edited.name, [...edited.keys]], ["timestamp", "shipped_at", ["UK"]]);
  assert.equal(setCuratedErFieldText(src, "ORDER", added.fieldIndex, "justone"), src);
  assert.equal(setCuratedErFieldText(source, "ORDER", 2, getErFieldText(source, "ORDER", 2)), source);

  src = deleteCuratedErField(src, "ORDER", 0);
  r = await renderEr(src);
  assert.deepEqual(fields(r, "ORDER"), [...fields(r0, "ORDER").slice(1), "shipped_at"]);

  // An entity that only exists on a relationship line gets a block.
  const bare = "erDiagram\n  A ||--o{ B : has\n";
  const rb = await renderEr(bare);
  const withField = addCuratedErField(bare, rb.model, "B");
  assert.ok(withField !== undefined);
  const rf = await renderEr(withField.source);
  assert.deepEqual(fields(rf, "B"), ["field_1"]);
  assert.equal(getErFieldText(withField.source, "B", 0), "text field_1");
});
