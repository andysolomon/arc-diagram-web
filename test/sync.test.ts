import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import {
  decodeStateFromHash,
  encodeStateToHash,
} from "../src/app/persistence.ts";
import {
  addActor,
  clearBoxBounds,
  deleteActor,
  deleteMessage,
  deleteNote,
  indexMermaidSequence,
  insertActorBox,
  insertFragment,
  insertMessage,
  insertNote,
  moveActorToIndex,
  moveMessageToIndex,
  moveNoteHorizontal,
  moveNoteToPosition,
  moveNoteVertical,
  renameActor,
  renameBox,
  renameFragment,
  renameMessage,
  renameNote,
  retargetMessageEndpoint,
  reverseMessageDirection,
  setActorRole,
  setBoxBounds,
  setBoxParticipants,
  setFragmentOperator,
  setMessageArrow,
  toggleFocalMessage,
  toggleMessageActivation,
  unwrapBox,
  unwrapFragment,
} from "../src/engine/bidirectional.ts";
import {
  addGraphNode,
  clearGraphNodePositions,
  deleteGraphEdge,
  deleteGraphNode,
  insertGraphEdge,
  renameGraphEdge,
  renameGraphNode,
  retargetGraphEdgeEndpoint,
  reverseGraphEdge,
  setGraphEdgeStyle,
  setGraphNodePosition,
  setGraphNodeShape,
} from "../src/engine/graph-bidirectional.ts";
import { prepareMermaid } from "../src/engine/parser/mermaid.ts";
import { buildExportArtifacts, renderLiveDiagram } from "../src/engine/pipeline.ts";
import { DIAGRAM_EXAMPLES } from "../src/examples/catalog.ts";

const PARTICIPANT_LINE_RE =
  /^\s*(participant|actor|boundary|control|entity|database|collections|queue)\s+([A-Za-z0-9_]+(?:[.-][A-Za-z0-9_]+)*)(?:\s+as\s+.+)?\s*$/i;

/**
 * Extracts exact box member IDs directly from the raw Mermaid `box ... end` source text.
 */
const extractMermaidSourceBoxMembers = (source: string): ReadonlyArray<ReadonlyArray<string>> => {
  const idx = indexMermaidSequence(source);
  return idx.boxes.map((b) => {
    const ids: Array<string> = [];
    for (let li = b.startLine; li < b.endLine - 1; li++) {
      const m = PARTICIPANT_LINE_RE.exec(idx.lines[li] ?? "");
      if (m !== null && m[2] !== undefined) {
        ids.push(m[2]);
      }
    }
    return ids;
  });
};

/**
 * Strict 3-way sync oracle verifying that:
 * 1. Raw Mermaid text parses cleanly through Mermaid v13.
 * 2. Parsed SequenceDiagramModel matches the Mermaid source 1-to-1.
 * 3. Rendered Canvas SequenceLayout geometry matches the Mermaid source 1-to-1
 *    (including the Box Sync Invariant: an actor lifeline lies inside a box's horizontal
 *    bounds IF AND ONLY IF that actor is declared inside `box ... end` in Mermaid).
 */
const assertCanvasDiagramMermaidInSync = async (source: string, stepLabel: string) => {
  // 1. Standard Mermaid v13 parse check
  const prepared = await Effect.runPromise(prepareMermaid(source));
  assert.equal(prepared.diagramType, "sequence", `[${stepLabel}] Mermaid diagramType must be sequence`);

  // 2. Full curated render check
  const rendered = await Effect.runPromise(
    renderLiveDiagram(source, { theme: "cobalt", mode: "dark", dots: true }),
  );
  assert.equal(rendered.kind, "sequence", `[${stepLabel}] Curated renderer must produce sequence`);

  const idx = indexMermaidSequence(source);
  const { model, layout } = rendered;

  // 3. Actor order & count sync
  const sourceActorIds = idx.actors.map((a) => a.id);
  const modelActorIds = model.actors.map((a) => a.id);
  const layoutActorIds = layout.actors.map((a) => a.actor.id);
  assert.deepEqual(
    modelActorIds,
    sourceActorIds,
    `[${stepLabel}] Model actors out of sync with Mermaid source`,
  );
  assert.deepEqual(
    layoutActorIds,
    sourceActorIds,
    `[${stepLabel}] Canvas layout actors out of sync with Mermaid source`,
  );

  // 4. Box membership AND spatial geometry sync
  const sourceBoxMembers = extractMermaidSourceBoxMembers(source);
  assert.equal(
    model.boxes.length,
    idx.boxes.length,
    `[${stepLabel}] Model box count out of sync with Mermaid source`,
  );
  assert.equal(
    layout.boxes.length,
    idx.boxes.length,
    `[${stepLabel}] Canvas box count out of sync with Mermaid source`,
  );

  for (let i = 0; i < idx.boxes.length; i++) {
    const srcBox = idx.boxes[i]!;
    const srcMembers = sourceBoxMembers[i]!;
    const modelBox = model.boxes[i]!;
    const layoutBox = layout.boxes[i]!;

    assert.equal(
      layoutBox.label,
      srcBox.label,
      `[${stepLabel}] Box ${i} label out of sync`,
    );
    assert.deepEqual(
      modelBox.participants,
      srcMembers,
      `[${stepLabel}] Model box ${i} participants out of sync with Mermaid box ... end`,
    );
    assert.deepEqual(
      layoutBox.participants,
      srcMembers,
      `[${stepLabel}] Canvas box ${i} participants out of sync with Mermaid box ... end`,
    );

    // Spatial Box Sync Invariant: actor.cx inside [box.x, box.x + box.width] <=> actor in box ... end
    const coveredByCanvasRect = layout.actors
      .filter((a) => a.cx >= layoutBox.x && a.cx <= layoutBox.x + layoutBox.width)
      .map((a) => a.actor.id);
    assert.deepEqual(
      coveredByCanvasRect,
      srcMembers,
      `[${stepLabel}] Canvas box ${i} visual rect covers [${coveredByCanvasRect.join(", ")}] but Mermaid box ... end declares [${srcMembers.join(", ")}]`,
    );
  }

  // 5. Message order, endpoints, and labels sync
  assert.equal(
    layout.messages.length,
    idx.messages.length,
    `[${stepLabel}] Message count out of sync with Mermaid source`,
  );
  for (let i = 0; i < idx.messages.length; i++) {
    const sm = idx.messages[i]!;
    const lm = layout.messages[i]!;
    assert.equal(lm.fromId, sm.from, `[${stepLabel}] Message ${i + 1} fromId out of sync`);
    assert.equal(lm.toId, sm.to, `[${stepLabel}] Message ${i + 1} toId out of sync`);
    assert.equal(lm.text, sm.text.trim(), `[${stepLabel}] Message ${i + 1} text out of sync`);
  }

  // 6. Fragment count & operators sync
  assert.equal(
    layout.fragments.length,
    idx.fragments.length,
    `[${stepLabel}] Fragment count out of sync with Mermaid source`,
  );
  for (let i = 0; i < idx.fragments.length; i++) {
    assert.equal(
      layout.fragments[i]!.operator,
      idx.fragments[i]!.operator,
      `[${stepLabel}] Fragment ${i} operator out of sync`,
    );
  }

  // 7. Note count & text sync
  assert.equal(
    layout.notes.length,
    idx.notes.length,
    `[${stepLabel}] Note count out of sync with Mermaid source`,
  );
  for (let i = 0; i < idx.notes.length; i++) {
    const expectedText = idx.notes[i]!.text.replace(/<br\s*\/?>/gi, "\n").trim();
    const actualText = layout.notes[i]!.lines.join("\n").trim();
    assert.equal(actualText, expectedText, `[${stepLabel}] Note ${i} text out of sync`);
  }

  return rendered;
};

test("sync invariant: every interactive sequence example starts 100% synced", async () => {
  for (const ex of DIAGRAM_EXAMPLES.filter((e) => e.typeLabel === "Sequence")) {
    await assertCanvasDiagramMermaidInSync(ex.source, `example:${ex.id}`);
  }
});

test("sync invariant: stretching and shrinking a box updates Mermaid box ... end and canvas geometry together", async () => {
  const commerce = DIAGRAM_EXAMPLES.find((e) => e.id === "commerce-checkout")!;
  let src = commerce.source;
  await assertCanvasDiagramMermaidInSync(src, "initial commerce-checkout");

  // 1. Extend box right to cover Stripe -> participant Stripe moves INSIDE box Commerce Core ... end
  src = setBoxParticipants(src, 0, ["Web", "Checkout", "Stripe"]);
  const r1 = await assertCanvasDiagramMermaidInSync(src, "expand box right over Stripe");
  assert.deepEqual(r1.layout.boxes[0]!.participants, ["Web", "Checkout", "Stripe"]);
  assert.deepEqual(extractMermaidSourceBoxMembers(src)[0], ["Web", "Checkout", "Stripe"]);

  // 2. Extend box further right to cover all 4 lifelines (Web, Checkout, Stripe, Ledger)
  src = setBoxParticipants(src, 0, ["Web", "Checkout", "Stripe", "Ledger"]);
  const r2 = await assertCanvasDiagramMermaidInSync(src, "expand box over all 4 lifelines");
  assert.deepEqual(r2.layout.boxes[0]!.participants, ["Web", "Checkout", "Stripe", "Ledger"]);

  // 3. Shrink box left edge past Web -> Web moves BEFORE box Commerce Core, keeping exact actor column order
  src = setBoxParticipants(src, 0, ["Checkout", "Stripe"]);
  const r3 = await assertCanvasDiagramMermaidInSync(src, "shrink box to middle [Checkout, Stripe]");
  assert.deepEqual(r3.layout.boxes[0]!.participants, ["Checkout", "Stripe"]);
  assert.deepEqual(
    r3.layout.actors.map((a) => a.actor.id),
    ["Web", "Checkout", "Stripe", "Ledger"],
  );

  // 4. Shrink box to a single actor [Web] (moving Checkout & Stripe after end, Web back inside)
  src = setBoxParticipants(src, 0, ["Web"]);
  const r4 = await assertCanvasDiagramMermaidInSync(src, "shrink box to single actor [Web]");
  assert.deepEqual(r4.layout.boxes[0]!.participants, ["Web"]);
  assert.deepEqual(
    r4.layout.actors.map((a) => a.actor.id),
    ["Web", "Checkout", "Stripe", "Ledger"],
  );

  // 5. Vertical resize (shorter box) + horizontal expand -> both vertical bounds and Mermaid box ... end stay synced
  src = setBoxParticipants(src, 0, ["Web", "Checkout", "Stripe"]);
  src = setBoxBounds(src, 0, { y: 40, height: 340 });
  const r5 = await assertCanvasDiagramMermaidInSync(src, "expand right + custom vertical height");
  assert.equal(r5.layout.boxes[0]!.height, 340);
  assert.equal(r5.layout.boxes[0]!.hasCustomBounds, true);

  // 6. Reverse direction: manually editing Mermaid text to add Ledger into box ... end
  //    even when a stale horizontal override comment existed must auto-fit and never desync!
  src = setBoxBounds(src, 0, { x: 44, y: 40, width: 320, height: 340 });
  src = src.replace(
    "    participant Stripe as Stripe\n  end\n  participant Ledger as Ledger",
    "    participant Stripe as Stripe\n    participant Ledger as Ledger\n  end",
  );
  const r6 = await assertCanvasDiagramMermaidInSync(src, "manual Mermaid edit with stale x/w comment");
  assert.deepEqual(r6.layout.boxes[0]!.participants, ["Web", "Checkout", "Stripe", "Ledger"]);

  // 7. Clear bounds + export check
  src = clearBoxBounds(src, 0);
  const r7 = await assertCanvasDiagramMermaidInSync(src, "clear box bounds");
  const artifacts = await Effect.runPromise(
    buildExportArtifacts(src, r7, { theme: "cobalt", mode: "dark", dots: true }),
  );
  assert.ok(artifacts.svg.includes("COMMERCE CORE"));
});

test("sync invariant: two separate boxes never steal each other's participants", async () => {
  const twoBoxes = `sequenceDiagram
  box Frontend
    participant Web as Web App
    participant BFF as BFF
  end
  box Payments
    participant Stripe as Stripe
    participant Ledger as Ledger
  end
  Web->>BFF: Request
  BFF->>Stripe: Charge
  Stripe->>Ledger: Record
`;
  await assertCanvasDiagramMermaidInSync(twoBoxes, "two boxes initial");
  // Attempting to drag Box 0 across Stripe must stop at Box 1 boundary
  const clamped = setBoxParticipants(twoBoxes, 0, ["Web", "BFF", "Stripe"]);
  const r = await assertCanvasDiagramMermaidInSync(clamped, "two boxes boundary protection");
  assert.deepEqual(r.layout.boxes[0]!.participants, ["Web", "BFF"]);
  assert.deepEqual(r.layout.boxes[1]!.participants, ["Stripe", "Ledger"]);
});

test("sync invariant: full chain of canvas mutations stays 100% synced with Mermaid and diagram model", async () => {
  const commerce = DIAGRAM_EXAMPLES.find((e) => e.id === "commerce-checkout")!;
  let src = commerce.source;

  // Actor operations
  const added = addActor(src, { id: "Notify", label: "Notify" });
  src = added.source;
  await assertCanvasDiagramMermaidInSync(src, "addActor");

  src = renameActor(src, added.actorId, "Notifier");
  await assertCanvasDiagramMermaidInSync(src, "renameActor");

  src = setActorRole(src, added.actorId, "optional");
  await assertCanvasDiagramMermaidInSync(src, "setActorRole");

  src = moveActorToIndex(src, added.actorId, 2);
  await assertCanvasDiagramMermaidInSync(src, "moveActorToIndex");

  // Message operations
  const insertedMsg = insertMessage(src, "Checkout", added.actorId, "--)", "Send receipt");
  src = insertedMsg.source;
  await assertCanvasDiagramMermaidInSync(src, "insertMessage");

  src = renameMessage(src, insertedMsg.insertedIndex, "Emit receipt event");
  await assertCanvasDiagramMermaidInSync(src, "renameMessage");

  src = setMessageArrow(src, insertedMsg.insertedIndex, "->>");
  await assertCanvasDiagramMermaidInSync(src, "setMessageArrow");

  src = toggleMessageActivation(src, insertedMsg.insertedIndex);
  await assertCanvasDiagramMermaidInSync(src, "toggleMessageActivation");

  src = toggleFocalMessage(src, insertedMsg.insertedIndex);
  await assertCanvasDiagramMermaidInSync(src, "toggleFocalMessage");

  src = reverseMessageDirection(src, insertedMsg.insertedIndex);
  await assertCanvasDiagramMermaidInSync(src, "reverseMessageDirection");

  src = retargetMessageEndpoint(src, 1, "to", "Stripe");
  await assertCanvasDiagramMermaidInSync(src, "retargetMessageEndpoint to Stripe");

  src = retargetMessageEndpoint(src, 1, "to", "Web");
  await assertCanvasDiagramMermaidInSync(src, "retargetMessageEndpoint self-loop");

  const movedMsg = moveMessageToIndex(src, insertedMsg.insertedIndex, 2);
  src = movedMsg.source;
  await assertCanvasDiagramMermaidInSync(src, "moveMessageToIndex");

  // Delete an activated message -> must sanitize activations cleanly
  src = deleteMessage(src, movedMsg.newIndex);
  await assertCanvasDiagramMermaidInSync(src, "deleteMessage with activation");

  // Note operations (top, middle, horizontal shift, vertical step, drag, rename, delete)
  const noteMid = insertNote(src, "Stripe", "Idempotency check", 2);
  src = noteMid.source;
  await assertCanvasDiagramMermaidInSync(src, "insertNote mid-timeline");

  src = renameNote(src, noteMid.noteIndex, "Scoped idempotency key");
  await assertCanvasDiagramMermaidInSync(src, "renameNote");

  src = moveNoteHorizontal(src, noteMid.noteIndex, 1);
  await assertCanvasDiagramMermaidInSync(src, "moveNoteHorizontal");

  const movedNoteV = moveNoteVertical(src, noteMid.noteIndex, -1);
  src = movedNoteV.source;
  await assertCanvasDiagramMermaidInSync(src, "moveNoteVertical");

  const draggedNote = moveNoteToPosition(src, movedNoteV.newNoteIndex, "Web", 0);
  src = draggedNote.source;
  await assertCanvasDiagramMermaidInSync(src, "moveNoteToPosition top Web");

  src = deleteNote(src, draggedNote.newNoteIndex);
  await assertCanvasDiagramMermaidInSync(src, "deleteNote");

  // Box operations
  src = renameBox(src, 0, "Core Platform");
  await assertCanvasDiagramMermaidInSync(src, "renameBox");

  src = setBoxParticipants(src, 0, ["Web", "Checkout", added.actorId]);
  await assertCanvasDiagramMermaidInSync(src, "setBoxParticipants expand");

  src = unwrapBox(src, 0);
  await assertCanvasDiagramMermaidInSync(src, "unwrapBox");

  const reboxed = insertActorBox(src, "Edge");
  src = reboxed.source;
  await assertCanvasDiagramMermaidInSync(src, "insertActorBox");

  // Fragment operations
  src = renameFragment(src, 0, "retry <= 3 on 5xx");
  await assertCanvasDiagramMermaidInSync(src, "renameFragment");

  src = setFragmentOperator(src, 0, "opt");
  await assertCanvasDiagramMermaidInSync(src, "setFragmentOperator");

  const addedFrag = insertFragment(src, "alt", "Cache hit");
  src = addedFrag.source;
  await assertCanvasDiagramMermaidInSync(src, "insertFragment");

  src = unwrapFragment(src, 0);
  await assertCanvasDiagramMermaidInSync(src, "unwrapFragment");

  // Deleting an actor referenced in messages/notes/activations stays valid and synced
  src = deleteActor(src, added.actorId);
  await assertCanvasDiagramMermaidInSync(src, "deleteActor");
});

test("persistence: shareable URL hash encodes and decodes diagram + theme losslessly", () => {
  const sample = {
    source: `flowchart LR\n  A[Client → Edge] --> B[(Postgres)]`,
    activeExampleId: "flowchart-ingest",
    theme: "cobalt" as const,
    polarity: "dark" as const,
    dots: true,
    showLegend: false,
  };
  const hash = encodeStateToHash(sample);
  assert.ok(hash.startsWith("#arc=v1."));
  const decoded = decodeStateFromHash(hash);
  assert.deepEqual(decoded, sample);
  assert.equal(decodeStateFromHash("#arc=v1.not-valid-base64!!!"), undefined);
  assert.equal(decodeStateFromHash("#other"), undefined);
});

const assertGraphDiagramMermaidInSync = async (
  source: string,
  expectedKind: "flowchart" | "state",
  stepLabel: string,
) => {
  // 1. Standard Mermaid v13 parse check
  const prepared = await Effect.runPromise(prepareMermaid(source));
  assert.ok(prepared.diagramType.length > 0, `[${stepLabel}] Mermaid must parse cleanly`);

  // 2. Curated Graph render check
  const rendered = await Effect.runPromise(
    renderLiveDiagram(source, { theme: "arc", mode: "dark", dots: true }),
  );
  assert.equal(rendered.kind, "graph", `[${stepLabel}] Expected curated interactive graph renderer`);
  assert.equal(rendered.model.kind, expectedKind, `[${stepLabel}] Expected graph kind ${expectedKind}`);

  // 3. Layout node & edge count sync with parsed model
  assert.equal(
    rendered.layout.nodes.length,
    rendered.model.nodes.length,
    `[${stepLabel}] Canvas node count must match parsed graph model`,
  );
  assert.equal(
    rendered.layout.edges.length,
    rendered.model.edges.length,
    `[${stepLabel}] Canvas edge count must match parsed graph model`,
  );

  // 4. Every edge references valid existing nodes
  const nodeIds = new Set(rendered.model.nodes.map((n) => n.id));
  for (const e of rendered.model.edges) {
    assert.ok(nodeIds.has(e.from), `[${stepLabel}] Edge ${e.index} from=${e.from} missing node`);
    assert.ok(nodeIds.has(e.to), `[${stepLabel}] Edge ${e.index} to=${e.to} missing node`);
  }

  return rendered;
};

test("sync invariant: Flowchart direct canvas mutations stay 100% synced with Mermaid and layout", async () => {
  const flow = DIAGRAM_EXAMPLES.find((e) => e.id === "flowchart-ingest")!;
  let src = flow.source;
  const r0 = await assertGraphDiagramMermaidInSync(src, "flowchart", "initial flowchart");
  assert.ok(r0.model.nodes.length >= 8);

  const added = addGraphNode(src);
  src = added.source;
  const r1 = await assertGraphDiagramMermaidInSync(src, "flowchart", "addGraphNode");
  assert.ok(r1.model.nodes.some((n) => n.id === added.nodeId));

  src = renameGraphNode(src, added.nodeId, "Alert PagerDuty");
  const r2 = await assertGraphDiagramMermaidInSync(src, "flowchart", "renameGraphNode");
  assert.equal(
    r2.model.nodes.find((n) => n.id === added.nodeId)?.label,
    "Alert PagerDuty",
  );

  src = setGraphNodeShape(src, added.nodeId, "diamond");
  const r3 = await assertGraphDiagramMermaidInSync(src, "flowchart", "setGraphNodeShape");
  assert.equal(r3.model.nodes.find((n) => n.id === added.nodeId)?.shape, "diamond");

  src = setGraphNodePosition(src, added.nodeId, 420, 180);
  const r4 = await assertGraphDiagramMermaidInSync(src, "flowchart", "setGraphNodePosition");
  assert.equal(r4.layout.hasCustomLayout, true);
  assert.equal(r4.layout.nodes.find((n) => n.node.id === added.nodeId)?.x, 420);

  const edgeAdded = insertGraphEdge(src, "DLQ", added.nodeId, "-.->", "alert");
  src = edgeAdded.source;
  await assertGraphDiagramMermaidInSync(src, "flowchart", "insertGraphEdge");

  src = renameGraphEdge(src, edgeAdded.insertedIndex, "page_oncall");
  const r5 = await assertGraphDiagramMermaidInSync(src, "flowchart", "renameGraphEdge");
  assert.equal(
    r5.model.edges.find((e) => e.index === edgeAdded.insertedIndex)?.label,
    "page_oncall",
  );

  src = setGraphEdgeStyle(src, edgeAdded.insertedIndex, "==>");
  const r6 = await assertGraphDiagramMermaidInSync(src, "flowchart", "setGraphEdgeStyle");
  assert.equal(r6.model.edges.find((e) => e.index === edgeAdded.insertedIndex)?.style, "==>");

  src = retargetGraphEdgeEndpoint(src, edgeAdded.insertedIndex, "from", "Reject");
  const r7 = await assertGraphDiagramMermaidInSync(src, "flowchart", "retargetGraphEdgeEndpoint");
  assert.equal(r7.model.edges.find((e) => e.index === edgeAdded.insertedIndex)?.from, "Reject");

  src = reverseGraphEdge(src, edgeAdded.insertedIndex);
  const r8 = await assertGraphDiagramMermaidInSync(src, "flowchart", "reverseGraphEdge");
  assert.equal(r8.model.edges.find((e) => e.index === edgeAdded.insertedIndex)?.to, "Reject");

  src = deleteGraphEdge(src, edgeAdded.insertedIndex);
  await assertGraphDiagramMermaidInSync(src, "flowchart", "deleteGraphEdge");

  src = deleteGraphNode(src, added.nodeId);
  const r9 = await assertGraphDiagramMermaidInSync(src, "flowchart", "deleteGraphNode");
  assert.ok(!r9.model.nodes.some((n) => n.id === added.nodeId));

  src = clearGraphNodePositions(src);
  const r10 = await assertGraphDiagramMermaidInSync(src, "flowchart", "clearGraphNodePositions");
  assert.equal(r10.layout.hasCustomLayout, false);
});

test("sync invariant: State diagram direct canvas mutations stay 100% synced with Mermaid and layout", async () => {
  const st = DIAGRAM_EXAMPLES.find((e) => e.id === "state-deployment")!;
  let src = st.source;
  await assertGraphDiagramMermaidInSync(src, "state", "initial stateDiagram-v2");

  const added = addGraphNode(src);
  src = added.source;
  const r1 = await assertGraphDiagramMermaidInSync(src, "state", "addStateNode");
  assert.ok(r1.model.nodes.some((n) => n.id === added.nodeId));

  src = renameGraphNode(src, added.nodeId, "Draining Traffic");
  const r2 = await assertGraphDiagramMermaidInSync(src, "state", "renameStateNode");
  assert.equal(
    r2.model.nodes.find((n) => n.id === added.nodeId)?.label,
    "Draining Traffic",
  );

  src = setGraphNodePosition(src, "Canary", 260, 220);
  const r3 = await assertGraphDiagramMermaidInSync(src, "state", "dragStateNode");
  assert.equal(r3.layout.nodes.find((n) => n.node.id === "Canary")?.x, 260);

  const edgeAdded = insertGraphEdge(src, "Live", added.nodeId, "-->", "drain_requested");
  src = edgeAdded.source;
  await assertGraphDiagramMermaidInSync(src, "state", "insertStateTransition");

  src = renameGraphEdge(src, edgeAdded.insertedIndex, "graceful_drain");
  const r4 = await assertGraphDiagramMermaidInSync(src, "state", "renameStateTransition");
  assert.equal(
    r4.model.edges.find((e) => e.index === edgeAdded.insertedIndex)?.label,
    "graceful_drain",
  );

  src = retargetGraphEdgeEndpoint(src, edgeAdded.insertedIndex, "from", "Promoting");
  await assertGraphDiagramMermaidInSync(src, "state", "retargetStateTransition");

  src = reverseGraphEdge(src, edgeAdded.insertedIndex);
  await assertGraphDiagramMermaidInSync(src, "state", "reverseStateTransition");

  src = deleteGraphEdge(src, edgeAdded.insertedIndex);
  await assertGraphDiagramMermaidInSync(src, "state", "deleteStateTransition");

  src = deleteGraphNode(src, added.nodeId);
  await assertGraphDiagramMermaidInSync(src, "state", "deleteStateNode");
});
