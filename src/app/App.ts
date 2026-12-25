import { Cause, Effect, Queue, Schema, Stream } from "effect";
import { Command, Mount, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import {
  addActor,
  clearBoxBounds,
  deleteActor,
  deleteMessage,
  deleteNote,
  findElementAtLine,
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
  reorderActor,
  reorderMessage,
  retargetMessageEndpoint,
  reverseMessageDirection,
  SEQUENCE_ARROW_OPS,
  setActorRole,
  setBoxBounds,
  setBoxParticipants,
  setFragmentOperator,
  setMessageArrow,
  toggleFocalMessage,
  toggleMessageActivation,
  unwrapBox,
  unwrapFragment,
  type SequenceArrowOp,
} from "../engine/bidirectional.ts";
import {
  addCuratedErEntity,
  addCuratedErField,
  addCuratedFlowNode,
  deleteCuratedErEntity,
  deleteCuratedErField,
  deleteCuratedErRelationship,
  deleteCuratedFlowEdge,
  deleteCuratedFlowNode,
  ER_CARDINALITIES,
  type ErCardinality,
  findCuratedElementAtLine,
  findErLineForField,
  findFlowLineForCluster,
  FLOW_SHAPES,
  type FlowEditableShape,
  getErFieldText,
  insertCuratedErRelationship,
  moveCuratedFlowNodeToCluster,
  renameCuratedErEntity,
  renameCuratedFlowCluster,
  setCuratedErCardinality,
  setCuratedErFieldText,
  setCuratedErIdentifying,
  setCuratedFlowNodeShape,
  unwrapCuratedFlowCluster,
  findErLineForEntity,
  findErLineForRelationship,
  findFlowLineForEdge,
  findFlowLineForNode,
  FLOW_EDGE_STYLES,
  insertCuratedFlowEdge,
  reconnectCuratedErRelationship,
  reconnectCuratedFlowEdge,
  type CuratedEdgeEnd,
  renameCuratedErRelationship,
  renameCuratedFlowEdge,
  renameCuratedFlowNode,
  reverseCuratedFlowEdge,
  setCuratedFlowEdgeStyle,
  setCuratedNodeRole,
  toggleCuratedFocalEdge,
  toggleCuratedFocalNode,
  clearCuratedPin,
  clearCuratedPins,
  hasCuratedPins,
  clearCuratedGroupPad,
  setCuratedGroupPad,
  setCuratedPin,
} from "../engine/curated-sync.ts";
import type { ErLayout } from "../engine/diagrams/er/layout.ts";
import type { FlowchartLayout } from "../engine/diagrams/flowchart/layout.ts";
import { SIDES } from "../engine/group-resize.ts";
import { isLoadFailure } from "../engine/load-failure.ts";
import {
  clearSpot,
  pinErLayout,
  pinFlowchartLayout,
  pinnableFlowNodes,
  type PinnedLayout,
} from "../engine/pinned-layout.ts";
import {
  renderSvgToPngBlob,
  triggerBlobDownload,
  triggerTextDownload,
} from "../engine/export/png-browser.ts";
import {
  buildExportArtifacts,
  renderLiveDiagram,
  type RenderedDiagram,
  type RenderedErResult,
  type RenderedFlowchartResult,
} from "../engine/pipeline.ts";
import {
  ACTOR_ROLES,
  resolveThemeSync,
  rgba,
  THEME_NAMES,
  type ActorRole,
  type ColorMode,
  type ThemeName,
} from "../engine/themes.ts";
import { compositeOver, parseColor } from "../engine/contrast.ts";
import { DEFAULT_EXAMPLE, DIAGRAM_EXAMPLES } from "../examples/catalog.ts";
import { SyncBrowserChrome } from "./browser-chrome.ts";
import { SharePanel } from "./share.ts";
import { themeCssVars } from "./ui-theme.ts";
import { DiagramViews, VIEWS, ViewSchema } from "./views.ts";
import {
  MountFallbackSvg,
  renderInteractiveSequenceCanvas,
  type ActiveCanvasDrag,
  type BoxResizeHandle,
  type CanvasSelection,
} from "./canvas-view.ts";
import {
  renderInteractiveErCanvas,
  renderInteractiveFlowchartCanvas,
} from "./curated-canvas-view.ts";
import { renderHighlightedLine } from "./highlight.ts";
import * as Icons from "./icons.ts";
import { OpenDroppedFile } from "./open-file.ts";
import {
  clearUrlHashIfPresent,
  loadInitialPersistedState,
  saveStateToLocalStorage,
} from "./persistence.ts";
import { LOAD_FAILED, LOAD_SLOW, reloadWithFreshFiles, startOver } from "./recovery.ts";

/* ============================================================================
 * LIVE RENDER CACHE (holds non-Schema rich AST/layout values keyed by renderRev)
 * ============================================================================ */
let latestRenderedDiagram: RenderedDiagram | undefined = undefined;
/** Where the corner of a group was drawn when it was let go of, so it is still there once the diagram is drawn again. */
let resizeAnchor: { readonly x: number; readonly y: number } | undefined = undefined;

/* ============================================================================
 * TLDRAW-STYLE VIEWPORT & DIRECT-DRAG GESTURE MOUNT
 * Supports:
 * - Dragging selected arrow endpoint handles to reconnect to any actor (mouse + touch)
 * - Dragging a Flowchart node, State or ER entity to a new place, where it is pinned (mouse + touch)
 * - Dragging a side or corner of a subgraph or composite state to resize it (mouse + touch)
 * - Dragging actor cards horizontally to reorder columns (mouse + touch)
 * - Dragging selected messages vertically to reorder steps (mouse + touch)
 * - Two-finger touch pinch-to-zoom (focal-point locked) + simultaneous two-finger pan
 * - One-finger touch drag pan (with 6px tap threshold so taps still select elements)
 * - Trackpad two-finger scroll to pan + trackpad pinch (ctrl/meta + wheel) focal zoom
 * - Desktop mouse drag pan (Hand tool, middle button, Space+drag, or empty canvas drag)
 * ============================================================================ */
type StageGestureEvent =
  | {
      readonly _tag: "Camera";
      readonly scaleFactor: number;
      readonly focalX: number;
      readonly focalY: number;
      readonly dx: number;
      readonly dy: number;
    }
  | {
      readonly _tag: "DragMove";
      readonly kind: "endpoint";
      readonly messageIndex: number;
      readonly end: "from" | "to";
      readonly svgX: number;
      readonly svgY: number;
    }
  | {
      readonly _tag: "DragMove";
      readonly kind: "actor";
      readonly actorId: string;
      readonly svgX: number;
    }
  | {
      readonly _tag: "DragMove";
      readonly kind: "message";
      readonly messageIndex: number;
      readonly svgY: number;
    }
  | {
      readonly _tag: "DragMove";
      readonly kind: "note";
      readonly noteIndex: number;
      readonly svgX: number;
      readonly svgY: number;
    }
  | {
      readonly _tag: "DragMove";
      readonly kind: "box-resize";
      readonly boxIndex: number;
      readonly handle: BoxResizeHandle;
      readonly svgX: number;
      readonly svgY: number;
    }
  | {
      readonly _tag: "DragMove";
      readonly kind: "curated-endpoint";
      readonly edgeIndex: number;
      readonly end: "from" | "to";
      readonly svgX: number;
      readonly svgY: number;
    }
  | {
      readonly _tag: "DragMove";
      readonly kind: "curated-node";
      readonly nodeId: string;
      readonly svgX: number;
      readonly svgY: number;
      /** Where the pointer was when it went down, so the node moves by as much as the pointer has. */
      readonly startX: number;
      readonly startY: number;
    }
  | {
      readonly _tag: "DragMove";
      readonly kind: "group-resize";
      readonly groupId: string;
      readonly handle: BoxResizeHandle;
      readonly svgX: number;
      readonly svgY: number;
      readonly startX: number;
      readonly startY: number;
    }
  | {
      readonly _tag: "NotePlace";
      readonly actorId: string | undefined;
      readonly svgX: number;
      readonly svgY: number;
    }
  | {
      readonly _tag: "DragEnd";
    };

type DragCandidate =
  | { readonly kind: "endpoint"; readonly messageIndex: number; readonly end: "from" | "to" }
  | { readonly kind: "curated-endpoint"; readonly edgeIndex: number; readonly end: "from" | "to" }
  | { readonly kind: "curated-node"; readonly nodeId: string; readonly startX: number; readonly startY: number }
  | { readonly kind: "box-resize"; readonly boxIndex: number; readonly handle: BoxResizeHandle }
  | {
      readonly kind: "group-resize";
      readonly groupId: string;
      readonly handle: BoxResizeHandle;
      readonly startX: number;
      readonly startY: number;
    }
  | { readonly kind: "actor"; readonly actorId: string }
  | { readonly kind: "message"; readonly messageIndex: number }
  | { readonly kind: "note"; readonly noteIndex: number };

/** Handles that start dragging on press, without waiting for the pointer to travel. */
const isHandleCandidate = (candidate: DragCandidate | undefined): boolean =>
  candidate?.kind === "endpoint" ||
  candidate?.kind === "curated-endpoint" ||
  candidate?.kind === "box-resize" ||
  candidate?.kind === "group-resize";

const readCuratedEndpoint = (node: Element): DragCandidate | undefined => {
  const end = node.getAttribute("data-curated-endpoint");
  const edgeIndex = Number(node.getAttribute("data-curated-edge-index"));
  if ((end !== "from" && end !== "to") || !Number.isInteger(edgeIndex) || edgeIndex < 0) return undefined;
  return { kind: "curated-endpoint", edgeIndex, end };
};

const VALID_RESIZE_HANDLES: ReadonlySet<string> = new Set([
  "nw",
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
]);

const readGroupHandle = (node: Element, stageEl: HTMLElement, clientX: number, clientY: number): DragCandidate | undefined => {
  const groupId = node.getAttribute("data-resize-group");
  const handle = node.getAttribute("data-group-handle");
  const pt = clientToSvg(stageEl, clientX, clientY);
  if (groupId === null || handle === null || !VALID_RESIZE_HANDLES.has(handle) || pt === undefined) return undefined;
  return { kind: "group-resize", groupId, handle: handle as BoxResizeHandle, startX: pt.x, startY: pt.y };
};

const detectNearestHandleCandidate = (
  stageEl: HTMLElement,
  clientX: number,
  clientY: number,
  maxRadiusPx: number,
  target: EventTarget | null,
): DragCandidate | undefined => {
  let best: DragCandidate | undefined = undefined;
  let bestDist = maxRadiusPx;

  const resizeNodes = stageEl.querySelectorAll("[data-resize-handle]");
  for (const node of resizeNodes) {
    const handle = node.getAttribute("data-resize-handle");
    const boxIdx = Number(node.getAttribute("data-resize-box"));
    if (
      handle === null ||
      !VALID_RESIZE_HANDLES.has(handle) ||
      !Number.isInteger(boxIdx) ||
      boxIdx < 0
    ) {
      continue;
    }
    const shape = node.querySelector(".ia-resize-shape") ?? node;
    const rect = shape.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dist = Math.hypot(clientX - cx, clientY - cy);
    if (dist <= bestDist) {
      bestDist = dist;
      best = { kind: "box-resize", boxIndex: boxIdx, handle: handle as BoxResizeHandle };
    }
  }

  const endpointNodes = stageEl.querySelectorAll("[data-drag-handle]");
  for (const node of endpointNodes) {
    const end = node.getAttribute("data-drag-handle");
    const msgIdx = Number(node.getAttribute("data-message-index"));
    if ((end !== "from" && end !== "to") || !Number.isInteger(msgIdx) || msgIdx <= 0) {
      continue;
    }
    const dot = node.querySelector(".ia-handle-dot") ?? node;
    const rect = dot.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dist = Math.hypot(clientX - cx, clientY - cy);
    if (dist <= bestDist) {
      bestDist = dist;
      best = { kind: "endpoint", messageIndex: msgIdx, end };
    }
  }

  for (const node of stageEl.querySelectorAll("[data-curated-endpoint]")) {
    const candidate = readCuratedEndpoint(node);
    if (candidate === undefined) continue;
    const rect = (node.querySelector(".ia-handle-dot") ?? node).getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const dist = Math.hypot(clientX - (rect.left + rect.width / 2), clientY - (rect.top + rect.height / 2));
    if (dist <= bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }

  // A group is full of nodes to tap, so one of its handles has to be pressed, not just come near to.
  const onNode = target instanceof Element && target.closest("[data-curated-node], [data-curated-edge]") !== null;
  bestDist = Math.min(bestDist, onNode ? 12 : 24);
  for (const node of stageEl.querySelectorAll("[data-group-handle]")) {
    const rect = (node.querySelector(".ia-resize-shape") ?? node).getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const dist = Math.hypot(clientX - (rect.left + rect.width / 2), clientY - (rect.top + rect.height / 2));
    if (dist > bestDist) continue;
    const candidate = readGroupHandle(node, stageEl, clientX, clientY);
    if (candidate === undefined) continue;
    bestDist = dist;
    best = candidate;
  }

  return best;
};

const detectDragCandidate = (
  target: EventTarget | null,
  stageEl: HTMLElement,
  clientX: number,
  clientY: number,
): DragCandidate | undefined => {
  if (!(target instanceof Element)) return undefined;
  const resizeEl = target.closest("[data-resize-handle]");
  if (resizeEl !== null) {
    const handle = resizeEl.getAttribute("data-resize-handle");
    const boxIdx = Number(resizeEl.getAttribute("data-resize-box"));
    if (
      handle !== null &&
      VALID_RESIZE_HANDLES.has(handle) &&
      Number.isInteger(boxIdx) &&
      boxIdx >= 0
    ) {
      return { kind: "box-resize", boxIndex: boxIdx, handle: handle as BoxResizeHandle };
    }
  }
  const groupHandleEl = target.closest("[data-group-handle]");
  if (groupHandleEl !== null) {
    const candidate = readGroupHandle(groupHandleEl, stageEl, clientX, clientY);
    if (candidate !== undefined) return candidate;
  }
  const curatedEndpointEl = target.closest("[data-curated-endpoint]");
  if (curatedEndpointEl !== null) {
    const candidate = readCuratedEndpoint(curatedEndpointEl);
    if (candidate !== undefined) return candidate;
  }
  const curatedNodeId = target.closest("[data-curated-drag]")?.getAttribute("data-curated-drag");
  if (curatedNodeId !== undefined && curatedNodeId !== null && curatedNodeId.length > 0) {
    const pt = clientToSvg(stageEl, clientX, clientY);
    if (pt !== undefined) return { kind: "curated-node", nodeId: curatedNodeId, startX: pt.x, startY: pt.y };
  }
  const handleEl = target.closest("[data-drag-handle]");
  if (handleEl !== null) {
    const end = handleEl.getAttribute("data-drag-handle");
    const msgIdx = Number(handleEl.getAttribute("data-message-index"));
    if ((end === "from" || end === "to") && Number.isInteger(msgIdx) && msgIdx > 0) {
      return { kind: "endpoint", messageIndex: msgIdx, end };
    }
  }
  const noteEl = target.closest("[data-drag-note]");
  if (noteEl !== null) {
    const noteIdx = Number(noteEl.getAttribute("data-drag-note"));
    if (Number.isInteger(noteIdx) && noteIdx >= 0) {
      return { kind: "note", noteIndex: noteIdx };
    }
  }
  const actorEl = target.closest("[data-drag-actor]");
  if (actorEl !== null) {
    const actorId = actorEl.getAttribute("data-drag-actor");
    if (actorId !== null && actorId.length > 0) {
      return { kind: "actor", actorId };
    }
  }
  const msgEl = target.closest("[data-drag-message]");
  if (msgEl !== null) {
    const msgIdx = Number(msgEl.getAttribute("data-drag-message"));
    if (Number.isInteger(msgIdx) && msgIdx > 0) {
      return { kind: "message", messageIndex: msgIdx };
    }
  }
  return undefined;
};

/**
 * Where a point on screen is in the drawing's own units. Read from where the drawing is shown, not
 * from getScreenCTM: Safari up to iOS 26 leaves the canvas zoom out of that, so drags fell short.
 */
const clientToSvg = (
  stageEl: HTMLElement,
  clientX: number,
  clientY: number,
): { readonly x: number; readonly y: number } | undefined => {
  const svg = stageEl.querySelector("svg.ia-svg");
  if (!(svg instanceof SVGSVGElement)) return undefined;
  const shown = svg.getBoundingClientRect();
  const units = svg.viewBox.baseVal;
  if (shown.width === 0 || shown.height === 0 || units.width === 0 || units.height === 0) return undefined;
  return {
    x: units.x + ((clientX - shown.left) * units.width) / shown.width,
    y: units.y + ((clientY - shown.top) * units.height) / shown.height,
  };
};

const stageCenter = (el: HTMLElement): { readonly cx: number; readonly cy: number } => {
  const rect = el.getBoundingClientRect();
  const padL = Number.parseFloat(window.getComputedStyle(el).paddingLeft) || 0;
  return {
    cx: rect.left + padL + (rect.width - padL) / 2,
    cy: rect.top + rect.height / 2,
  };
};

const CanvasViewportGestures = Mount.makeStream(
  "CanvasViewportGestures",
  {
    args: {
      isHandTool: Schema.Boolean,
      isSelectTool: Schema.Boolean,
      isNoteTool: Schema.Boolean,
    },
  },
  (el: HTMLElement, initialArgs, changes) =>
    Stream.callback<StageGestureEvent>((queue) =>
      Effect.gen(function* () {
        let isHand = initialArgs.isHandTool;
        let isSelect = initialArgs.isSelectTool;
        let isNote = initialArgs.isNoteTool;
        let spaceDown = false;
        let suppressNextClickUntil = 0;

        const getToolState = () => {
          const svg = el.querySelector("svg.ia-svg");
          if (svg !== null) {
            return {
              hand: svg.classList.contains("tool-hand"),
              select: svg.classList.contains("tool-select"),
              note: svg.classList.contains("tool-note"),
            };
          }
          return { hand: isHand, select: isSelect, note: isNote };
        };

        yield* Effect.forkScoped(
          Stream.runForEach(changes, (next) =>
            Effect.sync(() => {
              isHand = next.isHandTool;
              isSelect = next.isSelectTool;
              isNote = next.isNoteTool;
            }),
          ),
        );

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const emitDragMove = (
              candidate: DragCandidate,
              clientX: number,
              clientY: number,
            ) => {
              const pt = clientToSvg(el, clientX, clientY);
              if (pt === undefined) return;
              if (candidate.kind === "endpoint") {
                Queue.offerUnsafe(queue, {
                  _tag: "DragMove",
                  kind: "endpoint",
                  messageIndex: candidate.messageIndex,
                  end: candidate.end,
                  svgX: pt.x,
                  svgY: pt.y,
                });
              } else if (candidate.kind === "curated-endpoint") {
                Queue.offerUnsafe(queue, {
                  _tag: "DragMove",
                  kind: "curated-endpoint",
                  edgeIndex: candidate.edgeIndex,
                  end: candidate.end,
                  svgX: pt.x,
                  svgY: pt.y,
                });
              } else if (candidate.kind === "curated-node") {
                Queue.offerUnsafe(queue, {
                  _tag: "DragMove",
                  kind: "curated-node",
                  nodeId: candidate.nodeId,
                  svgX: pt.x,
                  svgY: pt.y,
                  startX: candidate.startX,
                  startY: candidate.startY,
                });
              } else if (candidate.kind === "group-resize") {
                Queue.offerUnsafe(queue, {
                  _tag: "DragMove",
                  kind: "group-resize",
                  groupId: candidate.groupId,
                  handle: candidate.handle,
                  svgX: pt.x,
                  svgY: pt.y,
                  startX: candidate.startX,
                  startY: candidate.startY,
                });
              } else if (candidate.kind === "actor") {
                Queue.offerUnsafe(queue, {
                  _tag: "DragMove",
                  kind: "actor",
                  actorId: candidate.actorId,
                  svgX: pt.x,
                });
              } else if (candidate.kind === "box-resize") {
                Queue.offerUnsafe(queue, {
                  _tag: "DragMove",
                  kind: "box-resize",
                  boxIndex: candidate.boxIndex,
                  handle: candidate.handle,
                  svgX: pt.x,
                  svgY: pt.y,
                });
              } else if (candidate.kind === "note") {
                Queue.offerUnsafe(queue, {
                  _tag: "DragMove",
                  kind: "note",
                  noteIndex: candidate.noteIndex,
                  svgX: pt.x,
                  svgY: pt.y,
                });
              } else {
                Queue.offerUnsafe(queue, {
                  _tag: "DragMove",
                  kind: "message",
                  messageIndex: candidate.messageIndex,
                  svgY: pt.y,
                });
              }
            };

            // ---- Wheel: trackpad scroll = pan, ctrl/meta + wheel = focal pinch-zoom ----
            const onWheel = (ev: WheelEvent) => {
              ev.preventDefault();
              const isPinch = ev.ctrlKey || ev.metaKey;
              if (isPinch) {
                const { cx, cy } = stageCenter(el);
                const clamped = Math.max(-120, Math.min(120, ev.deltaY));
                const scaleFactor = Math.exp(-clamped * 0.01);
                Queue.offerUnsafe(queue, {
                  _tag: "Camera",
                  scaleFactor,
                  focalX: ev.clientX - cx,
                  focalY: ev.clientY - cy,
                  dx: 0,
                  dy: 0,
                });
              } else {
                Queue.offerUnsafe(queue, {
                  _tag: "Camera",
                  scaleFactor: 1,
                  focalX: 0,
                  focalY: 0,
                  dx: -ev.deltaX,
                  dy: -ev.deltaY,
                });
              }
            };

            // ---- Safari gesture events: prevent page-level browser zoom ----
            const preventGesture = (ev: Event) => {
              ev.preventDefault();
            };

            // ---- Touch: 2-finger pinch/pan, direct handle/node drag, or 1-finger pan ----
            let pinchPrevDist = 0;
            let pinchPrevMx = 0;
            let pinchPrevMy = 0;
            let touch1Active = false;
            let touch1Moved = false;
            let touch1StartX = 0;
            let touch1StartY = 0;
            let touch1PrevX = 0;
            let touch1PrevY = 0;
            let touchDragCandidate: DragCandidate | undefined = undefined;
            let touchDragLocked = false;

            const onTouchStart = (ev: TouchEvent) => {
              if (ev.touches.length >= 2) {
                ev.preventDefault();
                if (touchDragLocked) {
                  touchDragLocked = false;
                  touchDragCandidate = undefined;
                  Queue.offerUnsafe(queue, { _tag: "DragEnd" });
                }
                touch1Active = false;
                const t0 = ev.touches[0]!;
                const t1 = ev.touches[1]!;
                pinchPrevDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
                pinchPrevMx = (t0.clientX + t1.clientX) / 2;
                pinchPrevMy = (t0.clientY + t1.clientY) / 2;
              } else if (ev.touches.length === 1) {
                const target = ev.target;
                if (
                  target instanceof Element &&
                  target.closest(".floating-pill, .popover-card, button, input, select")
                ) {
                  touch1Active = false;
                  touchDragCandidate = undefined;
                  touchDragLocked = false;
                  return;
                }
                const t0 = ev.touches[0]!;
                touch1Active = true;
                touch1Moved = false;
                touch1StartX = t0.clientX;
                touch1StartY = t0.clientY;
                touch1PrevX = t0.clientX;
                touch1PrevY = t0.clientY;
                const tools = getToolState();
                // Screen-space 34px grab radius ensures handles are effortless to grab at any zoom
                touchDragCandidate = tools.select
                  ? (detectNearestHandleCandidate(el, t0.clientX, t0.clientY, 34, target) ??
                    detectDragCandidate(target, el, t0.clientX, t0.clientY))
                  : undefined;
                touchDragLocked = isHandleCandidate(touchDragCandidate);
                if (touchDragLocked && touchDragCandidate !== undefined) {
                  ev.preventDefault();
                  emitDragMove(touchDragCandidate, t0.clientX, t0.clientY);
                }
              }
            };

            const onTouchMove = (ev: TouchEvent) => {
              if (ev.touches.length >= 2) {
                ev.preventDefault();
                const t0 = ev.touches[0]!;
                const t1 = ev.touches[1]!;
                const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
                const mx = (t0.clientX + t1.clientX) / 2;
                const my = (t0.clientY + t1.clientY) / 2;
                if (pinchPrevDist > 4) {
                  const { cx, cy } = stageCenter(el);
                  const scaleFactor = Math.max(0.5, Math.min(2, dist / pinchPrevDist));
                  Queue.offerUnsafe(queue, {
                    _tag: "Camera",
                    scaleFactor,
                    focalX: pinchPrevMx - cx,
                    focalY: pinchPrevMy - cy,
                    dx: mx - pinchPrevMx,
                    dy: my - pinchPrevMy,
                  });
                }
                pinchPrevDist = dist;
                pinchPrevMx = mx;
                pinchPrevMy = my;
                return;
              }

              if (ev.touches.length === 1 && touch1Active) {
                const t0 = ev.touches[0]!;
                const totalDx = t0.clientX - touch1StartX;
                const totalDy = t0.clientY - touch1StartY;
                const distFromStart = Math.hypot(totalDx, totalDy);
                const tools = getToolState();

                if (touchDragLocked && touchDragCandidate !== undefined) {
                  ev.preventDefault();
                  emitDragMove(touchDragCandidate, t0.clientX, t0.clientY);
                  return;
                }

                if (!touch1Moved && distFromStart < 7) return;

                if (!touch1Moved && touchDragCandidate !== undefined) {
                  const wantsActor =
                    touchDragCandidate.kind === "actor" &&
                    Math.abs(totalDx) > Math.abs(totalDy) * 0.85;
                  const wantsMsg =
                    touchDragCandidate.kind === "message" &&
                    Math.abs(totalDy) > Math.abs(totalDx) * 0.85;
                  const wantsNote = touchDragCandidate.kind === "note";
                  // A node on a laid-out canvas goes any way the finger does; a finger on empty canvas still pans.
                  const wantsNode = touchDragCandidate.kind === "curated-node";
                  if (wantsActor || wantsMsg || wantsNote || wantsNode) {
                    touchDragLocked = true;
                    touch1Moved = true;
                    ev.preventDefault();
                    emitDragMove(touchDragCandidate, t0.clientX, t0.clientY);
                    return;
                  }
                  touchDragCandidate = undefined;
                }

                touch1Moved = true;
                ev.preventDefault();

                // tldraw model: on direct-drag Sequence canvas, 1-finger pan is Hand tool only
                // (2-finger always pans/zooms). On ELK-laid-out Flowchart/State/ER & fallback, 1-finger pan works directly.
                const isSequenceCanvas =
                  el.querySelector('svg.ia-svg[data-canvas-kind="sequence"]') !== null;
                if (isSequenceCanvas && !tools.hand) {
                  return;
                }

                Queue.offerUnsafe(queue, {
                  _tag: "Camera",
                  scaleFactor: 1,
                  focalX: 0,
                  focalY: 0,
                  dx: t0.clientX - touch1PrevX,
                  dy: t0.clientY - touch1PrevY,
                });
                touch1PrevX = t0.clientX;
                touch1PrevY = t0.clientY;
              }
            };

            const onTouchEnd = (ev: TouchEvent) => {
              if (touchDragLocked) {
                touchDragLocked = false;
                touchDragCandidate = undefined;
                suppressNextClickUntil = performance.now() + 180;
                Queue.offerUnsafe(queue, { _tag: "DragEnd" });
              }
              if (ev.touches.length < 2) {
                pinchPrevDist = 0;
              }
              if (ev.touches.length === 1) {
                const t0 = ev.touches[0]!;
                touch1Active = true;
                touch1Moved = true;
                touch1StartX = t0.clientX;
                touch1StartY = t0.clientY;
                touch1PrevX = t0.clientX;
                touch1PrevY = t0.clientY;
              } else if (ev.touches.length === 0) {
                touch1Active = false;
                touch1Moved = false;
                touchDragCandidate = undefined;
              }
            };

            // ---- Mouse / Pen: direct handle/node drag OR pan ----
            let mouseMode: "none" | "pan" | "drag-pending" | "drag-active" = "none";
            let mouseDragCandidate: DragCandidate | undefined = undefined;
            let mousePanDragged = false;
            let mousePrevX = 0;
            let mousePrevY = 0;
            let mouseStartX = 0;
            let mouseStartY = 0;

            const onPointerDown = (ev: PointerEvent) => {
              if (ev.pointerType === "touch") return;
              const middleClick = ev.button === 1;
              const leftClick = ev.button === 0;
              if (!middleClick && !leftClick) return;

              mouseStartX = ev.clientX;
              mouseStartY = ev.clientY;
              mousePrevX = ev.clientX;
              mousePrevY = ev.clientY;
              mousePanDragged = false;

              const tools = getToolState();
              if (leftClick && tools.select && !spaceDown && !tools.hand) {
                const cand =
                  detectNearestHandleCandidate(el, ev.clientX, ev.clientY, 14, ev.target) ??
                  detectDragCandidate(ev.target, el, ev.clientX, ev.clientY);
                if (cand !== undefined) {
                  mouseDragCandidate = cand;
                  if (isHandleCandidate(cand)) {
                    ev.preventDefault();
                    mouseMode = "drag-active";
                    try {
                      el.setPointerCapture(ev.pointerId);
                    } catch {
                      // Ignore
                    }
                    emitDragMove(cand, ev.clientX, ev.clientY);
                  } else {
                    mouseMode = "drag-pending";
                  }
                  return;
                }
              }

              // On Sequence canvas, follow tldraw pan model (Hand tool, Space+drag, middle-click).
              // On ELK-laid-out Flowchart/State/ER & fallback, a left-drag that starts off every node also pans when not in Connect tool.
              const isSequenceCanvas =
                el.querySelector('svg.ia-svg[data-canvas-kind="sequence"]') !== null;
              const inArrowTool = el.querySelector("svg.ia-svg.tool-arrow") !== null;
              const canPan =
                middleClick ||
                tools.hand ||
                spaceDown ||
                (!isSequenceCanvas && !inArrowTool && leftClick);
              if (!canPan) return;
              if (middleClick) ev.preventDefault();
              mouseMode = "pan";
            };

            const onPointerMove = (ev: PointerEvent) => {
              if (ev.pointerType === "touch" || mouseMode === "none") return;

              if (mouseMode === "drag-pending" && mouseDragCandidate !== undefined) {
                const dist = Math.hypot(ev.clientX - mouseStartX, ev.clientY - mouseStartY);
                if (dist < 6) return;
                mouseMode = "drag-active";
                try {
                  el.setPointerCapture(ev.pointerId);
                } catch {
                  // Ignore
                }
                emitDragMove(mouseDragCandidate, ev.clientX, ev.clientY);
                return;
              }

              if (mouseMode === "drag-active" && mouseDragCandidate !== undefined) {
                emitDragMove(mouseDragCandidate, ev.clientX, ev.clientY);
                return;
              }

              if (mouseMode === "pan") {
                const dist = Math.hypot(ev.clientX - mouseStartX, ev.clientY - mouseStartY);
                if (!mousePanDragged && dist < 4) return;
                if (!mousePanDragged) {
                  mousePanDragged = true;
                  try {
                    el.setPointerCapture(ev.pointerId);
                  } catch {
                    // Ignore
                  }
                }
                Queue.offerUnsafe(queue, {
                  _tag: "Camera",
                  scaleFactor: 1,
                  focalX: 0,
                  focalY: 0,
                  dx: ev.clientX - mousePrevX,
                  dy: ev.clientY - mousePrevY,
                });
                mousePrevX = ev.clientX;
                mousePrevY = ev.clientY;
              }
            };

            const onPointerUp = (ev: PointerEvent) => {
              if (mouseMode === "none") return;
              const wasActiveDrag = mouseMode === "drag-active";
              mouseMode = "none";
              mouseDragCandidate = undefined;
              try {
                el.releasePointerCapture(ev.pointerId);
              } catch {
                // Ignore
              }
              if (wasActiveDrag) {
                suppressNextClickUntil = performance.now() + 180;
                Queue.offerUnsafe(queue, { _tag: "DragEnd" });
              } else if (mousePanDragged) {
                suppressNextClickUntil = performance.now() + 120;
              }
            };

            const onKeyDown = (ev: KeyboardEvent) => {
              if (
                ev.code === "Space" &&
                !(ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement)
              ) {
                spaceDown = true;
              }
            };
            const onKeyUp = (ev: KeyboardEvent) => {
              if (ev.code === "Space") spaceDown = false;
            };

            const onClickCapture = (ev: MouseEvent) => {
              if (performance.now() < suppressNextClickUntil) {
                ev.stopPropagation();
                ev.preventDefault();
                return;
              }
              const inNoteTool = isNote || el.querySelector("svg.ia-svg.tool-note") !== null;
              if (!inNoteTool) return;
              if (!(ev.target instanceof Element)) return;
              if (ev.target.closest(".floating-pill, .popover-card, button, input, select")) return;
              if (ev.target.closest("svg.ia-svg") === null) return;
              const pt = clientToSvg(el, ev.clientX, ev.clientY);
              if (pt === undefined) return;
              const actorEl = ev.target.closest("[data-actor-id]");
              const actorId = actorEl?.getAttribute("data-actor-id") ?? undefined;
              ev.stopPropagation();
              Queue.offerUnsafe(queue, { _tag: "NotePlace", actorId, svgX: pt.x, svgY: pt.y });
            };

            el.addEventListener("click", onClickCapture, true);
            el.addEventListener("wheel", onWheel, { passive: false });
            el.addEventListener("touchstart", onTouchStart, { passive: false });
            el.addEventListener("touchmove", onTouchMove, { passive: false });
            el.addEventListener("touchend", onTouchEnd, { passive: true });
            el.addEventListener("touchcancel", onTouchEnd, { passive: true });
            el.addEventListener("gesturestart", preventGesture, { passive: false });
            el.addEventListener("gesturechange", preventGesture, { passive: false });
            el.addEventListener("gestureend", preventGesture, { passive: false });
            el.addEventListener("pointerdown", onPointerDown);
            el.addEventListener("pointermove", onPointerMove);
            el.addEventListener("pointerup", onPointerUp);
            el.addEventListener("pointercancel", onPointerUp);
            window.addEventListener("keydown", onKeyDown);
            window.addEventListener("keyup", onKeyUp);

            return () => {
              el.removeEventListener("click", onClickCapture, true);
              el.removeEventListener("wheel", onWheel);
              el.removeEventListener("touchstart", onTouchStart);
              el.removeEventListener("touchmove", onTouchMove);
              el.removeEventListener("touchend", onTouchEnd);
              el.removeEventListener("touchcancel", onTouchEnd);
              el.removeEventListener("gesturestart", preventGesture);
              el.removeEventListener("gesturechange", preventGesture);
              el.removeEventListener("gestureend", preventGesture);
              el.removeEventListener("pointerdown", onPointerDown);
              el.removeEventListener("pointermove", onPointerMove);
              el.removeEventListener("pointerup", onPointerUp);
              el.removeEventListener("pointercancel", onPointerUp);
              window.removeEventListener("keydown", onKeyDown);
              window.removeEventListener("keyup", onKeyUp);
            };
          }),
          (cleanup) => Effect.sync(cleanup),
        );
      }),
    ),
);

/* ============================================================================
 * MODEL & MESSAGES
 * ============================================================================ */
const ThemeNameSchema = Schema.Literals(["arc", "chalk", "amber", "cobalt", "ink"]);
const PolaritySchema = Schema.Literals(["dark", "light", "auto"]);
const ToolSchema = Schema.Literals(["select", "hand", "actor", "arrow", "fragment", "note"]);
const ArrowOpSchema = Schema.Literals(["->>", "-->>", "--)", "<<->>", "-x"]);
const FlowEdgeStyleSchema = Schema.Literals(["-->", "-.->", "==>", "---", "<-->"]);
const FlowShapeEditSchema = Schema.Literals([
  "rect",
  "round",
  "stadium",
  "diamond",
  "circle",
  "doublecircle",
  "cylinder",
  "subroutine",
  "hexagon",
]);
const ErCardinalitySchema = Schema.Literals(["onlyOne", "zeroOrOne", "oneOrMore", "zeroOrMore"]);
const RenderedKindSchema = Schema.Literals(["sequence", "flowchart", "er", "fallback"]);
const RenderEngineSchema = Schema.Literals([
  "curated-sequence",
  "curated-flowchart",
  "curated-state",
  "curated-er",
  "curated-class",
  "mermaid-fallback",
]);
const ActorRoleSchema = Schema.Literals([
  "focal",
  "backend",
  "store",
  "external",
  "input",
  "optional",
  "security",
]);
const PopoverSchema = Schema.Literals(["none", "examples", "theme", "export", "share"]);
const MobilePaneSchema = Schema.Literals(["diagram", "mermaid"]);
const ExportKindSchema = Schema.Literals([
  "copy-svg",
  "svg",
  "svg-auto",
  "drawio",
  "html",
  "png",
  "mmd",
]);

const SelectionSchema = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("None") }),
  Schema.Struct({ _tag: Schema.Literal("Actor"), actorId: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("Message"), messageIndex: Schema.Number }),
  Schema.Struct({ _tag: Schema.Literal("Note"), noteIndex: Schema.Number }),
  Schema.Struct({ _tag: Schema.Literal("Box"), boxIndex: Schema.Number }),
  Schema.Struct({ _tag: Schema.Literal("Fragment"), fragmentIndex: Schema.Number }),
  Schema.Struct({ _tag: Schema.Literal("FlowNode"), nodeId: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("FlowEdge"), edgeIndex: Schema.Number }),
  Schema.Struct({ _tag: Schema.Literal("FlowCluster"), clusterId: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("ErEntity"), entityId: Schema.String }),
  Schema.Struct({
    _tag: Schema.Literal("ErField"),
    entityId: Schema.String,
    fieldIndex: Schema.Number,
  }),
  Schema.Struct({ _tag: Schema.Literal("ErRelationship"), relationshipIndex: Schema.Number }),
]);

const ActiveDragSchema = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("None") }),
  Schema.Struct({
    _tag: Schema.Literal("CuratedNode"),
    nodeId: Schema.String,
    x: Schema.Number,
    y: Schema.Number,
    canvasX: Schema.Number,
    canvasY: Schema.Number,
    alignXId: Schema.optional(Schema.String),
    alignYId: Schema.optional(Schema.String),
    regroup: Schema.Boolean,
    dropClusterId: Schema.optional(Schema.String),
    settling: Schema.Boolean,
  }),
  Schema.Struct({
    _tag: Schema.Literal("GroupResize"),
    groupId: Schema.String,
    handle: Schema.Literals(["nw", "n", "ne", "e", "se", "s", "sw", "w"]),
    pad: Schema.Struct({
      top: Schema.Number,
      right: Schema.Number,
      bottom: Schema.Number,
      left: Schema.Number,
    }),
    settling: Schema.Boolean,
  }),
  Schema.Struct({
    _tag: Schema.Literal("CuratedEndpoint"),
    edgeIndex: Schema.Number,
    end: Schema.Literals(["from", "to"]),
    svgX: Schema.Number,
    svgY: Schema.Number,
    snapNodeId: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    _tag: Schema.Literal("Endpoint"),
    messageIndex: Schema.Number,
    end: Schema.Literals(["from", "to"]),
    svgX: Schema.Number,
    svgY: Schema.Number,
    snapActorId: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    _tag: Schema.Literal("Actor"),
    actorId: Schema.String,
    svgX: Schema.Number,
    targetIndex: Schema.Number,
  }),
  Schema.Struct({
    _tag: Schema.Literal("Message"),
    messageIndex: Schema.Number,
    svgY: Schema.Number,
    targetMessageIndex: Schema.Number,
  }),
  Schema.Struct({
    _tag: Schema.Literal("Note"),
    noteIndex: Schema.Number,
    svgX: Schema.Number,
    svgY: Schema.Number,
    targetActorId: Schema.String,
    afterMessageIndex: Schema.Number,
    guideY: Schema.Number,
  }),
  Schema.Struct({
    _tag: Schema.Literal("BoxResize"),
    boxIndex: Schema.Number,
    handle: Schema.Literals(["nw", "n", "ne", "e", "se", "s", "sw", "w"]),
    x: Schema.Number,
    y: Schema.Number,
    width: Schema.Number,
    height: Schema.Number,
    memberIds: Schema.Array(Schema.String),
  }),
]);

const ModelSchema = Schema.Struct({
  view: ViewSchema,
  source: Schema.String,
  /** The version that was opened, which Compare sets the current one against. */
  baseline: Schema.String,
  /** The link this diagram was last shared as. */
  linkId: Schema.optional(Schema.String),
  activeExampleId: Schema.String,
  historyPast: Schema.Array(Schema.String),
  historyFuture: Schema.Array(Schema.String),
  theme: ThemeNameSchema,
  polarity: PolaritySchema,
  systemDark: Schema.Boolean,
  dots: Schema.Boolean,
  showLegend: Schema.Boolean,
  sidebarOpen: Schema.Boolean,
  isMobile: Schema.Boolean,
  isTablet: Schema.Boolean,
  mobilePane: MobilePaneSchema,
  tool: ToolSchema,
  arrowOp: ArrowOpSchema,
  flowEdgeStyle: FlowEdgeStyleSchema,
  selection: SelectionSchema,
  activeDrag: ActiveDragSchema,
  arrowFromActorId: Schema.optional(Schema.String),
  hoveredActorId: Schema.optional(Schema.String),
  syncedLine: Schema.optional(Schema.Number),
  zoom: Schema.Number,
  panX: Schema.Number,
  panY: Schema.Number,
  panning: Schema.Boolean,
  panStartX: Schema.Number,
  panStartY: Schema.Number,
  panOriginX: Schema.Number,
  panOriginY: Schema.Number,
  popover: PopoverSchema,
  exampleFilter: Schema.String,
  renderRev: Schema.Number,
  renderedKind: RenderedKindSchema,
  renderedEngine: RenderEngineSchema,
  renderedDiagramType: Schema.String,
  renderedInteractive: Schema.Boolean,
  renderedWidth: Schema.Number,
  renderedHeight: Schema.Number,
  renderedWarnings: Schema.Array(Schema.String),
  fallbackReason: Schema.optional(Schema.String),
  needsFit: Schema.Boolean,
  parseError: Schema.optional(Schema.String),
  /** Shown over the canvas when part of the app is late to load, or did not. */
  loadNotice: Schema.Literals(["none", "slow", "failed", "reloading"]),
  toast: Schema.optional(Schema.String),
  labelDraft: Schema.String,
});

type Model = typeof ModelSchema.Type;

const Message = UiSchema.TaggedEnum({
  SetView: { view: ViewSchema },
  ComparedFromHere: {},
  ChangedLink: { id: Schema.optional(Schema.String) },
  OpenedFile: { name: Schema.String, source: Schema.String },
  Said: { text: Schema.String },
  EditedSource: { value: Schema.String, selectionStart: Schema.NullOr(Schema.Number) },
  ChangedCaret: { selectionStart: Schema.NullOr(Schema.Number) },
  InsertedSnippet: { snippet: Schema.String },
  SelectedExample: { id: Schema.String },
  ChangedExampleFilter: { value: Schema.String },
  CompletedRender: {
    ok: Schema.Boolean,
    renderedKind: RenderedKindSchema,
    engine: RenderEngineSchema,
    diagramType: Schema.String,
    interactive: Schema.Boolean,
    width: Schema.Number,
    height: Schema.Number,
    warnings: Schema.Array(Schema.String),
    fallbackReason: Schema.optional(Schema.String),
    error: Schema.optional(Schema.String),
    /** The error is a script file that did not load, not a fault in the diagram. */
    loadFailed: Schema.optional(Schema.Boolean),
  },
  StartupIsSlow: {},
  RecoveryFailed: {},
  ReloadPage: {},
  ToggledSidebar: {},
  SetMobilePane: { pane: MobilePaneSchema },
  ChangedMediaMobile: { matches: Schema.Boolean },
  ChangedMediaTablet: { matches: Schema.Boolean },
  ChangedOrientation: {},
  ChangedSystemDark: { dark: Schema.Boolean },
  SetTheme: { theme: ThemeNameSchema },
  SetPolarity: { polarity: PolaritySchema },
  ToggledDots: {},
  ToggledLegend: {},
  SetPopover: { popover: PopoverSchema },
  SetTool: { tool: ToolSchema },
  SetArrowOp: { op: ArrowOpSchema },
  SetFlowEdgeStyle: { style: FlowEdgeStyleSchema },
  SelectActor: { actorId: Schema.String },
  SelectMessage: { messageIndex: Schema.Number },
  SelectNote: { noteIndex: Schema.Number },
  SelectBox: { boxIndex: Schema.Number },
  SelectFragment: { fragmentIndex: Schema.Number },
  SelectFlowNode: { nodeId: Schema.String },
  SelectFlowEdge: { edgeIndex: Schema.Number },
  SelectErEntity: { entityId: Schema.String },
  SelectErRelationship: { relationshipIndex: Schema.Number },
  SelectFlowCluster: { clusterId: Schema.String },
  SelectErField: { entityId: Schema.String, fieldIndex: Schema.Number },
  ClearSelection: {},
  HoverActor: { actorId: Schema.optional(Schema.String) },
  ArrowClickActor: { actorId: Schema.String },
  ConnectClickFlowNode: { nodeId: Schema.String },
  ConnectClickErEntity: { entityId: Schema.String },
  PlaceActor: {},
  PlaceFlowNode: {},
  PlaceErEntity: {},
  AddErField: {},
  SetSelectedFlowNodeShape: { shape: FlowShapeEditSchema },
  MoveSelectedFlowNodeToGroup: { target: Schema.optional(Schema.String) },
  SetSelectedErCardinality: {
    end: Schema.Literals(["from", "to"]),
    cardinality: ErCardinalitySchema,
  },
  ToggleSelectedErIdentifying: {},
  PlaceFragment: { operator: Schema.Literals(["alt", "opt", "loop"]) },
  PlaceBox: {},
  PlaceNoteOnActor: { actorId: Schema.String, afterMessageIndex: Schema.optional(Schema.Number) },
  PlaceNoteAtY: {
    actorId: Schema.optional(Schema.String),
    svgX: Schema.Number,
    svgY: Schema.Number,
  },
  MoveNoteHorizontal: { direction: Schema.Literals([-1, 1]) },
  ResetBoxBounds: {},
  MutateArrowOp: { op: ArrowOpSchema },
  SetSelectedFlowEdgeStyle: { style: FlowEdgeStyleSchema },
  SetSelectedCuratedRole: { role: ActorRoleSchema },
  ToggleSelectedCuratedFocal: {},
  ToggleActivation: {},
  ToggleFocal: {},
  ReverseMessage: {},
  ReorderSelected: { direction: Schema.Literals([-1, 1]) },
  SetSelectedActorRole: { role: ActorRoleSchema },
  SetSelectedFragmentOperator: { operator: Schema.Literals(["alt", "opt", "loop"]) },
  ChangedLabelDraft: { value: Schema.String },
  CommitLabelDraft: {},
  DeleteSelected: {},
  Undo: {},
  Redo: {},
  ZoomBy: { delta: Schema.Number },
  ResetView: {},
  ViewportCameraDelta: {
    scaleFactor: Schema.Number,
    focalX: Schema.Number,
    focalY: Schema.Number,
    dx: Schema.Number,
    dy: Schema.Number,
  },
  DragEndpointMoved: {
    messageIndex: Schema.Number,
    end: Schema.Literals(["from", "to"]),
    svgX: Schema.Number,
    svgY: Schema.Number,
  },
  DragActorMoved: {
    actorId: Schema.String,
    svgX: Schema.Number,
  },
  DragMessageMoved: {
    messageIndex: Schema.Number,
    svgY: Schema.Number,
  },
  DragNoteMoved: {
    noteIndex: Schema.Number,
    svgX: Schema.Number,
    svgY: Schema.Number,
  },
  DragBoxResizeMoved: {
    boxIndex: Schema.Number,
    handle: Schema.Literals(["nw", "n", "ne", "e", "se", "s", "sw", "w"]),
    svgX: Schema.Number,
    svgY: Schema.Number,
  },
  DragCuratedEndpointMoved: {
    edgeIndex: Schema.Number,
    end: Schema.Literals(["from", "to"]),
    svgX: Schema.Number,
    svgY: Schema.Number,
  },
  DragCuratedNodeMoved: {
    nodeId: Schema.String,
    svgX: Schema.Number,
    svgY: Schema.Number,
    startX: Schema.Number,
    startY: Schema.Number,
  },
  DragGroupResizeMoved: {
    groupId: Schema.String,
    handle: Schema.Literals(["nw", "n", "ne", "e", "se", "s", "sw", "w"]),
    svgX: Schema.Number,
    svgY: Schema.Number,
    startX: Schema.Number,
    startY: Schema.Number,
  },
  DragEnded: {},
  FitSelectedGroup: {},
  RelayoutDiagram: {},
  UnpinSelected: {},
  TriggerExport: { kind: ExportKindSchema },
  CompletedExport: { toast: Schema.String },
  ClearToast: {},
});

type Msg = typeof Message.Type;

/* ============================================================================
 * COMMANDS (Async Mermaid rendering & Exports)
 * ============================================================================ */
const resolveEffectiveMode = (polarity: Model["polarity"], systemDark: boolean): ColorMode =>
  polarity === "auto" ? (systemDark ? "dark" : "light") : polarity;

/** Which editing canvas a diagram gets. A class diagram is drawn like a fallback: only its Mermaid is edited. */
const canvasKind = (rendered: RenderedDiagram | undefined): Model["renderedKind"] =>
  rendered === undefined || rendered.kind === "class" ? "fallback" : rendered.kind;

const LOAD_FAILED_TEXT = "Part of the app didn't load";

const RenderCommand = Command.make(
  "RenderDiagram",
  {
    mode: "switch",
    args: {
      source: Schema.String,
      theme: ThemeNameSchema,
      mode: Schema.Literals(["dark", "light"]),
      dots: Schema.Boolean,
      showLegend: Schema.Boolean,
    },
  },
  ({ source, theme, mode, dots, showLegend }) =>
    renderLiveDiagram(source, { theme, mode, dots, showLegend }).pipe(
      Effect.match({
        onSuccess: (rendered) => {
          latestRenderedDiagram = rendered;
          return Message.CompletedRender({
            ok: true,
            renderedKind: canvasKind(rendered),
            engine: rendered.engine,
            diagramType: rendered.diagramType,
            interactive: canvasKind(rendered) !== "fallback",
            width: rendered.width,
            height: rendered.height,
            warnings: [...rendered.warnings],
            fallbackReason: rendered.kind === "fallback" ? rendered.fallbackReason : undefined,
          });
        },
        onFailure: (err) =>
          Message.CompletedRender({
            ok: false,
            renderedKind: canvasKind(latestRenderedDiagram),
            engine: latestRenderedDiagram?.engine ?? "mermaid-fallback",
            diagramType: latestRenderedDiagram?.diagramType ?? "unknown",
            interactive: canvasKind(latestRenderedDiagram) !== "fallback",
            width: latestRenderedDiagram?.width ?? 760,
            height: latestRenderedDiagram?.height ?? 440,
            warnings: [...(latestRenderedDiagram?.warnings ?? [])],
            fallbackReason:
              latestRenderedDiagram?.kind === "fallback"
                ? latestRenderedDiagram.fallbackReason
                : undefined,
            error: isLoadFailure(err) ? LOAD_FAILED_TEXT : err.message,
            loadFailed: isLoadFailure(err),
          }),
      }),
    ),
);

/** How long the first diagram may take before the page says something about it. */
const SlowStartCommand = Command.make("NoticeSlowStart", {}, () =>
  Effect.sleep("8 seconds").pipe(Effect.as(Message.StartupIsSlow())),
);

const RecoverCommand = Command.make("RecoverFromFailedLoad", {}, () =>
  Effect.promise(startOver).pipe(Effect.as(Message.RecoveryFailed())),
);

const ReloadCommand = Command.make("ReloadPage", {}, () =>
  Effect.promise(reloadWithFreshFiles).pipe(Effect.as(Message.ClearToast())),
);

const ExportCommand = Command.make(
  "ExportDiagram",
  {
    args: {
      kind: ExportKindSchema,
      source: Schema.String,
      activeExampleId: Schema.String,
      theme: ThemeNameSchema,
      polarity: PolaritySchema,
      mode: Schema.Literals(["dark", "light"]),
      dots: Schema.Boolean,
      showLegend: Schema.Boolean,
      baseName: Schema.String,
    },
  },
  ({ kind, source, activeExampleId, theme, polarity, mode, dots, showLegend, baseName }) =>
    Effect.gen(function* () {
      if (kind === "mmd") {
        // text/plain makes iOS Safari save the file as .mmd.txt
        triggerTextDownload(source, "text/vnd.mermaid;charset=utf-8", `${baseName}.mmd`);
        return Message.CompletedExport({ toast: `Downloaded ${baseName}.mmd` });
      }
      const rendered =
        latestRenderedDiagram ??
        (yield* renderLiveDiagram(source, { theme, mode, dots, showLegend }));
      const artifacts = yield* buildExportArtifacts(source, rendered, {
        theme,
        mode,
        dots,
        showLegend,
      });

      if (kind === "copy-svg") {
        yield* Effect.tryPromise(() => navigator.clipboard.writeText(artifacts.svg));
        return Message.CompletedExport({ toast: "Copied SVG to clipboard" });
      }
      if (kind === "svg") {
        triggerTextDownload(artifacts.svg, "image/svg+xml;charset=utf-8", `${baseName}.svg`);
        return Message.CompletedExport({ toast: `Downloaded ${baseName}.svg` });
      }
      if (kind === "svg-auto") {
        triggerTextDownload(
          artifacts.autoSvg,
          "image/svg+xml;charset=utf-8",
          `${baseName}.auto.svg`,
        );
        return Message.CompletedExport({ toast: `Downloaded ${baseName}.auto.svg (dark/light)` });
      }
      if (kind === "drawio") {
        triggerTextDownload(
          artifacts.drawioSvg,
          "image/svg+xml;charset=utf-8",
          `${baseName}.drawio.svg`,
        );
        return Message.CompletedExport({ toast: `Downloaded ${baseName}.drawio.svg` });
      }
      if (kind === "html") {
        triggerTextDownload(artifacts.html, "text/html;charset=utf-8", `${baseName}.html`);
        return Message.CompletedExport({ toast: `Downloaded ${baseName}.html` });
      }
      const pngBlob = yield* renderSvgToPngBlob(
        artifacts.svg,
        artifacts.width,
        artifacts.height,
        2,
      );
      triggerBlobDownload(pngBlob, `${baseName}.png`);
      return Message.CompletedExport({ toast: `Downloaded ${baseName}.png (2x)` });
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.succeed(
          Message.CompletedExport({
            toast: `Export failed: ${Cause.pretty(cause).split("\n")[0] ?? "unknown error"}`,
          }),
        ),
      ),
    ),
);

const ToastTimerCommand = Command.make("ClearToastLater", { mode: "switch" }, () =>
  Effect.sleep("2400 millis").pipe(Effect.as(Message.ClearToast())),
);

/* ============================================================================
 * HELPERS
 * ============================================================================ */
const computeLineFromOffset = (text: string, offset: number | null): number => {
  if (offset === null || offset < 0) return 1;
  let line = 1;
  const max = Math.min(offset, text.length);
  for (let i = 0; i < max; i++) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
};

const clampZoom = (z: number): number => Math.min(3.5, Math.max(0.2, Math.round(z * 1000) / 1000));

const computeFitZoom = (
  diagramWidth: number,
  diagramHeight: number,
  options: { readonly isMobile: boolean; readonly isTablet: boolean; readonly sidebarOpen: boolean },
): number => {
  if (typeof window === "undefined") return options.isMobile ? 0.42 : 1;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const hasDesktopSidebar = options.sidebarOpen && !options.isMobile && !options.isTablet;
  const availW = Math.max(220, vw - (hasDesktopSidebar ? 456 : options.isMobile ? 24 : 64));
  const availH = Math.max(220, vh - (options.isMobile ? 210 : 176));
  const fit = Math.min(1, availW / Math.max(1, diagramWidth), availH / Math.max(1, diagramHeight));
  return clampZoom(fit);
};

/** Camera that centers the current diagram and fits it to the viewport. */
const fitCamera = (
  model: Model,
  layout: { readonly isMobile: boolean; readonly isTablet: boolean; readonly sidebarOpen: boolean },
) => ({
  zoom: computeFitZoom(model.renderedWidth, model.renderedHeight, layout),
  panX: 0,
  panY: 0,
});

/** The colour for the browser's own bars: the surface they touch, dimmed like the page while a sheet is open. */
const browserChromeColor = (surface: string, sheetOpen: boolean): string => {
  if (!sheetOpen) return surface;
  // Same dim as .popover-backdrop in styles.css
  const dimmed = compositeOver({ r: 0, g: 0, b: 0, a: 0.25 }, parseColor(surface));
  return `rgb(${dimmed.r}, ${dimmed.g}, ${dimmed.b})`;
};

/** Moves one end of the edge or relationship at `edgeIndex` in whichever curated diagram is on screen. */
const reconnectCuratedEdge = (
  source: string,
  edgeIndex: number,
  end: CuratedEdgeEnd,
  nodeId: string,
): string => {
  if (latestRenderedDiagram?.kind === "flowchart") {
    return reconnectCuratedFlowEdge(source, latestRenderedDiagram.model, edgeIndex, end, nodeId);
  }
  if (latestRenderedDiagram?.kind === "er") {
    return reconnectCuratedErRelationship(source, latestRenderedDiagram.model, edgeIndex, end, nodeId);
  }
  return source;
};

/** How far outside a node the pointer may be and still drop on it, in diagram units. */
const CURATED_DROP_MARGIN = 14;

interface CuratedBox {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The nodes or entities of the curated diagram on screen, as they are drawn. */
const curatedBoxes = (rendered: RenderedDiagram | undefined): ReadonlyArray<CuratedBox> =>
  rendered?.kind === "flowchart"
    ? rendered.layout.nodes.map((n) => ({ id: n.node.id, x: n.x, y: n.y, width: n.width, height: n.height }))
    : rendered?.kind === "er"
      ? rendered.layout.entities.map((e) => ({ id: e.entity.id, x: e.x, y: e.y, width: e.width, height: e.height }))
      : [];

/** What can be dragged to a new place: see `pinnableFlowNodes`. An entity whose name has a space cannot be written in a pin. */
const curatedMovableIds = (rendered: RenderedDiagram | undefined): ReadonlySet<string> =>
  rendered?.kind === "flowchart"
    ? pinnableFlowNodes(rendered.model)
    : rendered?.kind === "er"
      ? new Set(rendered.model.entities.map((e) => e.id).filter((id) => /^\S+$/.test(id)))
      : new Set();

/** The notes that go wherever a state goes. */
const notesOf = (rendered: RenderedDiagram | undefined, nodeId: string): ReadonlySet<string> =>
  new Set(
    rendered?.kind === "flowchart"
      ? rendered.model.edges.filter((e) => e.note !== undefined && e.from === nodeId).map((e) => e.to)
      : [],
  );

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** A node being dragged lines up with another when their centres come this close, in screen pixels. */
const ALIGN_REACH_PX = 6;
/** The room a dropped node keeps from the ones around it when it lands on top of one. */
const DROP_GAP = 8;

type CuratedNodeDrag = Extract<ActiveCanvasDrag, { readonly _tag: "CuratedNode" }>;

/** The Flowchart as it is drawn while one of its nodes is dragged: the same canvas, with that node under the pointer. */
const previewFlowDrag = (rendered: RenderedFlowchartResult, drag: CuratedNodeDrag): FlowchartLayout => {
  if (!rendered.model.nodes.some((n) => n.id === drag.nodeId)) return rendered.layout;
  // Over another group, or out of its own, the node is drawn as a member of none until it is dropped.
  const model = drag.regroup
    ? {
        ...rendered.model,
        nodes: rendered.model.nodes.map((n) => (n.id === drag.nodeId ? { ...n, cluster: undefined } : n)),
      }
    : rendered.model;
  return pinFlowchartLayout(
    model,
    rendered.pinned.base,
    { ...rendered.pinned.pins, [drag.nodeId]: { x: drag.x, y: drag.y } },
    { hold: { offset: rendered.pinned.offset, layout: rendered.layout }, floating: drag.nodeId, pads: rendered.pinned.pads },
  ).layout;
};

type GroupResizeDrag = Extract<ActiveCanvasDrag, { readonly _tag: "GroupResize" }>;

/** The diagram as it is drawn while a group is resized: the same canvas, with what the group reaches moved out of its way. */
const previewGroupResize = (rendered: RenderedFlowchartResult, drag: GroupResizeDrag): PinnedLayout<FlowchartLayout> =>
  pinFlowchartLayout(rendered.model, rendered.pinned.base, rendered.pinned.pins, {
    hold: { offset: rendered.pinned.offset, layout: rendered.layout },
    pads: { ...rendered.pinned.pads, [drag.groupId]: drag.pad },
  });

const previewErDrag = (rendered: RenderedErResult, drag: CuratedNodeDrag): ErLayout => {
  if (!rendered.model.entities.some((e) => e.id === drag.nodeId)) return rendered.layout;
  return pinErLayout(
    rendered.model,
    rendered.pinned.base,
    { ...rendered.pinned.pins, [drag.nodeId]: { x: drag.x, y: drag.y } },
    { hold: { offset: rendered.pinned.offset, layout: rendered.layout }, floating: drag.nodeId },
  ).layout;
};

/**
 * The group a Flowchart node would be in if it were dropped with its centre at this point: the
 * innermost subgraph there. `regroup` is false when that is the group it is in already, or when
 * the source names the node on a line that cannot be moved.
 */
const flowDropGroup = (
  source: string,
  rendered: RenderedDiagram,
  nodeId: string,
  x: number,
  y: number,
): { readonly regroup: boolean; readonly clusterId: string | undefined } => {
  if (rendered.kind !== "flowchart" || rendered.model.kind !== "flowchart") {
    return { regroup: false, clusterId: undefined };
  }
  const node = rendered.model.nodes.find((n) => n.id === nodeId);
  const over = rendered.layout.clusters
    .filter((c) => x >= c.x && x <= c.x + c.width && y >= c.y && y <= c.y + c.height)
    .sort((a, b) => b.cluster.depth - a.cluster.depth)[0];
  const clusterId = over?.cluster.id;
  if (node === undefined || clusterId === node.cluster) return { regroup: false, clusterId };
  const movable = moveCuratedFlowNodeToCluster(source, rendered.model, nodeId, clusterId) !== undefined;
  return { regroup: movable, clusterId: movable ? clusterId : undefined };
};

/**
 * The groups a dropped node must not lie across: every one it is not inside. A node is either in a
 * group or clear of it, so one dropped half over a border lands just outside. `joins` names the
 * group it moves into with this drop, when it changes group.
 */
const groupsToStayOutOf = (
  rendered: RenderedDiagram,
  nodeId: string,
  joins: { readonly clusterId: string | undefined } | undefined,
): ReadonlyArray<CuratedBox> => {
  if (rendered.kind !== "flowchart") return [];
  const home = joins !== undefined ? joins.clusterId : rendered.model.nodes.find((n) => n.id === nodeId)?.cluster;
  const around = new Set<string>();
  for (let id = home; id !== undefined && !around.has(id); ) {
    around.add(id);
    id = rendered.model.clusters.find((c) => c.id === id)?.parent;
  }
  return rendered.layout.clusters
    .filter((c) => !around.has(c.cluster.id))
    .map((c) => ({ id: c.cluster.id, x: c.x, y: c.y, width: c.width, height: c.height }));
};

/** Where a node added after a pinned one goes: beside it the way the chart flows, in the frame pins are written in. */
const pinBeside = (
  rendered: RenderedFlowchartResult,
  afterId: string | undefined,
): { readonly x: number; readonly y: number } | undefined => {
  const after = afterId === undefined ? undefined : rendered.layout.nodes.find((n) => n.node.id === afterId);
  if (after === undefined || rendered.pinned.pins[after.node.id] === undefined) return undefined;
  // The new node has not been measured yet: this is the size of a short name.
  const size = { width: 112, height: 40 };
  const [ux, uy] =
    rendered.model.direction === "LR" ? [1, 0] : rendered.model.direction === "RL" ? [-1, 0] : rendered.model.direction === "BT" ? [0, -1] : [0, 1];
  const cx = after.cx + ux * (after.width / 2 + 56 + size.width / 2);
  const cy = after.cy + uy * (after.height / 2 + 56 + size.height / 2);
  const spot = clearSpot(
    { x: cx - size.width / 2, y: cy - size.height / 2, ...size },
    curatedBoxes(rendered),
    16,
  );
  return {
    x: round2(spot.x + size.width / 2 - rendered.pinned.offset.x),
    y: round2(spot.y + size.height / 2 - rendered.pinned.offset.y),
  };
};

/** The node or entity under the pointer that the dragged end could legally move to, if any. */
const findCuratedDropTarget = (
  source: string,
  edgeIndex: number,
  end: CuratedEdgeEnd,
  svgX: number,
  svgY: number,
): string | undefined => {
  const boxes = curatedBoxes(latestRenderedDiagram);
  let best: string | undefined = undefined;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const box of boxes) {
    const inside =
      svgX >= box.x - CURATED_DROP_MARGIN &&
      svgX <= box.x + box.width + CURATED_DROP_MARGIN &&
      svgY >= box.y - CURATED_DROP_MARGIN &&
      svgY <= box.y + box.height + CURATED_DROP_MARGIN;
    if (!inside) continue;
    const dist = Math.hypot(svgX - (box.x + box.width / 2), svgY - (box.y + box.height / 2));
    if (dist < bestDist && reconnectCuratedEdge(source, edgeIndex, end, box.id) !== source) {
      bestDist = dist;
      best = box.id;
    }
  }
  return best;
};

const getDraftForSelection = (source: string, selection: CanvasSelection): string => {
  const idx = indexMermaidSequence(source);
  if (selection._tag === "Message") {
    return idx.messages.find((m) => m.index === selection.messageIndex)?.text ?? "";
  }
  if (selection._tag === "Actor") {
    if (latestRenderedDiagram?.kind === "sequence") {
      return (
        latestRenderedDiagram.model.actors.find((a) => a.id === selection.actorId)?.label ??
        selection.actorId
      );
    }
    return selection.actorId;
  }
  if (selection._tag === "Note") {
    return idx.notes.find((n) => n.noteIndex === selection.noteIndex)?.text ?? "";
  }
  if (selection._tag === "Box") {
    return idx.boxes.find((b) => b.boxIndex === selection.boxIndex)?.label ?? "";
  }
  if (selection._tag === "Fragment") {
    return idx.fragments.find((f) => f.fragmentIndex === selection.fragmentIndex)?.label ?? "";
  }
  if (selection._tag === "FlowNode" && latestRenderedDiagram?.kind === "flowchart") {
    const raw =
      latestRenderedDiagram.model.nodes.find((n) => n.id === selection.nodeId)?.label ??
      selection.nodeId;
    return raw.replaceAll("\n", "<br/>");
  }
  if (selection._tag === "FlowEdge" && latestRenderedDiagram?.kind === "flowchart") {
    return (
      latestRenderedDiagram.model.edges.find((e) => e.index === selection.edgeIndex)?.label ?? ""
    );
  }
  if (selection._tag === "ErEntity" && latestRenderedDiagram?.kind === "er") {
    return (
      latestRenderedDiagram.model.entities.find((e) => e.id === selection.entityId)?.label ??
      selection.entityId
    );
  }
  if (selection._tag === "ErField") {
    return getErFieldText(source, selection.entityId, selection.fieldIndex);
  }
  if (selection._tag === "FlowCluster" && latestRenderedDiagram?.kind === "flowchart") {
    return (
      latestRenderedDiagram.model.clusters.find((c) => c.id === selection.clusterId)?.title ?? ""
    );
  }
  if (selection._tag === "ErRelationship" && latestRenderedDiagram?.kind === "er") {
    return (
      latestRenderedDiagram.model.relationships.find((r) => r.index === selection.relationshipIndex)
        ?.label ?? ""
    );
  }
  return "";
};

const getSyncedLineForSelection = (source: string, selection: CanvasSelection): number | undefined => {
  const idx = indexMermaidSequence(source);
  if (selection._tag === "Message") {
    return idx.messages.find((m) => m.index === selection.messageIndex)?.line;
  }
  if (selection._tag === "Actor") {
    return idx.actors.find((a) => a.id === selection.actorId)?.line;
  }
  if (selection._tag === "Note") {
    return idx.notes.find((n) => n.noteIndex === selection.noteIndex)?.line;
  }
  if (selection._tag === "Box") {
    return idx.boxes.find((b) => b.boxIndex === selection.boxIndex)?.startLine;
  }
  if (selection._tag === "Fragment") {
    return idx.fragments.find((f) => f.fragmentIndex === selection.fragmentIndex)?.startLine;
  }
  if (selection._tag === "FlowNode" && latestRenderedDiagram?.kind === "flowchart") {
    return findFlowLineForNode(source, selection.nodeId, latestRenderedDiagram.model.kind === "state" ? "state" : "flowchart");
  }
  if (selection._tag === "FlowEdge" && latestRenderedDiagram?.kind === "flowchart") {
    const edge = latestRenderedDiagram.model.edges.find((e) => e.index === selection.edgeIndex);
    return edge !== undefined
      ? findFlowLineForEdge(source, latestRenderedDiagram.model, edge)
      : undefined;
  }
  if (selection._tag === "ErEntity") {
    return findErLineForEntity(source, selection.entityId);
  }
  if (selection._tag === "ErField") {
    return findErLineForField(source, selection.entityId, selection.fieldIndex);
  }
  if (selection._tag === "FlowCluster" && latestRenderedDiagram?.kind === "flowchart") {
    return findFlowLineForCluster(source, latestRenderedDiagram.model, selection.clusterId);
  }
  if (selection._tag === "ErRelationship" && latestRenderedDiagram?.kind === "er") {
    const rel = latestRenderedDiagram.model.relationships.find(
      (r) => r.index === selection.relationshipIndex,
    );
    return rel !== undefined ? findErLineForRelationship(source, rel) : undefined;
  }
  return undefined;
};

const formatEngineStatus = (model: Model): string => {
  switch (model.renderedEngine) {
    case "curated-sequence":
      return "Curated Sequence · Bidirectional sync";
    case "curated-flowchart":
      return "Curated Flowchart · ELK layout";
    case "curated-state":
      return "Curated State · ELK layout";
    case "curated-er":
      return "Curated ER · ELK layout";
    case "curated-class":
      return "Curated Class · edit it as Mermaid";
    case "mermaid-fallback":
      return model.fallbackReason !== undefined
        ? `Mermaid fallback · ${model.fallbackReason}`
        : `Mermaid fallback · ${model.renderedDiagramType}`;
  }
};

const formatEngineBadge = (model: Model, fallbackLabel: string): string => {
  switch (model.renderedEngine) {
    case "curated-sequence":
      return "Sequence";
    case "curated-flowchart":
      return "Flowchart";
    case "curated-state":
      return "State";
    case "curated-er":
      return "ER Diagram";
    case "curated-class":
      return "Class";
    case "mermaid-fallback":
      return fallbackLabel;
  }
};

const pushSourceChange = (model: Model, nextSource: string) => ({
  source: nextSource,
  historyPast: [...model.historyPast.slice(-39), model.source],
  historyFuture: [] as ReadonlyArray<string>,
});

/** What starts over when another diagram is opened. */
const OPENED_FRESH = {
  linkId: undefined,
  tool: "select",
  selection: { _tag: "None" },
  arrowFromActorId: undefined,
  syncedLine: undefined,
  popover: "none",
  exampleFilter: "",
  panX: 0,
  panY: 0,
  needsFit: true,
  labelDraft: "",
} as const satisfies Partial<Model>;

const saveState = (model: Model, source = model.source): void =>
  saveStateToLocalStorage({
    source,
    baseline: model.baseline,
    linkId: model.linkId,
    activeExampleId: model.activeExampleId,
    theme: model.theme,
    polarity: model.polarity,
    dots: model.dots,
    showLegend: model.showLegend,
  });

const issueRender = (model: Model, nextSource?: string) => {
  const source = nextSource ?? model.source;
  saveState(model, source);
  return RenderCommand.make({
    source,
    theme: model.theme,
    mode: resolveEffectiveMode(model.polarity, model.systemDark),
    dots: model.dots,
    showLegend: model.showLegend,
  });
};

const THEME_SWATCH_COLOR: Record<ThemeName, string> = {
  arc: "#ff2e93",
  chalk: "#4b5563",
  amber: "#d97706",
  cobalt: "#2563eb",
  ink: "#7c3aed",
};

const MOBILE_QUICK_SNIPPETS_BY_ENGINE: Record<
  Model["renderedEngine"],
  ReadonlyArray<{ readonly label: string; readonly text: string }>
> = {
  "curated-sequence": [
    { label: "->>", text: "  A->>B: Call\n" },
    { label: "-->>", text: "  B-->>A: Return\n" },
    { label: "--)", text: "  A--)B: Async event\n" },
    { label: "participant", text: "  participant Svc as Service\n" },
    { label: "alt", text: "  alt Success\n    A->>B: OK\n  else Error\n    B--xA: Fail\n  end\n" },
    { label: "loop", text: "  loop Retry\n    A->>B: Attempt\n  end\n" },
    { label: "Note", text: "  Note over A: Details\n" },
  ],
  "curated-flowchart": [
    { label: "-->", text: "  A --> B[Step]\n" },
    { label: "-.->", text: "  A -.->|alt| B\n" },
    { label: "==>", text: "  A ==> B\n" },
    { label: "subgraph", text: "  subgraph group [Group]\n    A --> B\n  end\n" },
    { label: "{?}", text: "  Check{Valid?}\n" },
    { label: "@arc focal", text: "  %% @arc focal-node: NodeId\n" },
  ],
  "curated-state": [
    { label: "-->", text: "  StateA --> StateB : event\n" },
    { label: "state {}", text: '  state "Composite" as Comp {\n    [*] --> Inner\n  }\n' },
    { label: "<<choice>>", text: "  state pick <<choice>>\n" },
    { label: "note", text: "  note right of StateA : Details\n" },
    { label: "@arc band", text: '  %% @arc band above "Side": StateA\n' },
  ],
  "curated-er": [
    { label: "||--o{", text: "  PARENT ||--o{ CHILD : has\n" },
    { label: "||--|{", text: "  PARENT ||--|{ CHILD : owns\n" },
    { label: "|o..o{", text: "  A |o..o{ B : links\n" },
    { label: "entity {}", text: "  ENTITY {\n    uuid id PK\n    text name\n  }\n" },
    { label: "@arc focal", text: "  %% @arc focal-node: ENTITY\n" },
  ],
  "curated-class": [
    { label: "class {}", text: "  class Name {\n    +String field\n    +method() void\n  }\n" },
    { label: "<|--", text: "  Parent <|-- Child\n" },
    { label: "*--", text: "  Whole *-- Part\n" },
    { label: "-->", text: "  A --> B : uses\n" },
  ],
  "mermaid-fallback": [
    { label: "-->", text: "  A --> B\n" },
    { label: "note", text: "  %% note\n" },
  ],
};

/* ============================================================================
 * MAIN EFFECT UI COMPONENT
 * ============================================================================ */
export const ArcDiagramApp = Html.component({
  name: "ArcDiagramApp",
  model: ModelSchema,
  message: Message,
}).make({
  init: ($) => {
    const persisted = loadInitialPersistedState();
    const initialSource = persisted?.state.source ?? DEFAULT_EXAMPLE.source;
    const initialExampleId = persisted?.state.activeExampleId ?? DEFAULT_EXAMPLE.id;
    const initialTheme = persisted?.state.theme ?? "arc";
    const initialPolarity = persisted?.state.polarity ?? "dark";
    const initialDots = persisted?.state.dots ?? true;
    const initialShowLegend = persisted?.state.showLegend ?? true;
    const systemDark =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)").matches
        : true;
    const isMobile = typeof window !== "undefined" ? window.innerWidth <= 768 : false;
    const isTablet =
      typeof window !== "undefined"
        ? window.innerWidth > 768 && window.innerWidth <= 1024
        : false;
    const initial: Model = {
      view: "edit",
      source: initialSource,
      baseline: persisted?.state.baseline ?? initialSource,
      linkId: persisted?.state.linkId,
      activeExampleId: initialExampleId,
      historyPast: [],
      historyFuture: [],
      theme: initialTheme,
      polarity: initialPolarity,
      systemDark,
      dots: initialDots,
      showLegend: initialShowLegend,
      sidebarOpen: !isMobile && !isTablet,
      isMobile,
      isTablet,
      mobilePane: "diagram",
      tool: "select",
      arrowOp: "->>",
      flowEdgeStyle: "-->",
      selection: { _tag: "None" },
      activeDrag: { _tag: "None" },
      arrowFromActorId: undefined,
      hoveredActorId: undefined,
      syncedLine: undefined,
      zoom: isMobile ? 0.62 : 1,
      panX: 0,
      panY: 0,
      panning: false,
      panStartX: 0,
      panStartY: 0,
      panOriginX: 0,
      panOriginY: 0,
      popover: "none",
      exampleFilter: "",
      renderRev: 0,
      renderedKind: "sequence",
      renderedEngine: "curated-sequence",
      renderedDiagramType: "sequence",
      renderedInteractive: true,
      renderedWidth: 760,
      renderedHeight: 440,
      renderedWarnings: [],
      fallbackReason: undefined,
      needsFit: true,
      parseError: undefined,
      loadNotice: "none",
      toast: persisted?.fromUrl === true ? "Loaded shared diagram" : undefined,
      labelDraft: "",
    };
    return $.set(initial).run(
      RenderCommand.make({
        source: initialSource,
        theme: initialTheme,
        mode: resolveEffectiveMode(initialPolarity, systemDark),
        dots: initialDots,
        showLegend: initialShowLegend,
      }),
      SlowStartCommand.make(),
    );
  },

  update: {
    SetView: ($, { view }) =>
      $.evolve({ view, popover: "none", selection: { _tag: "None" }, activeDrag: { _tag: "None" }, arrowFromActorId: undefined, tool: "select" }),

    ComparedFromHere: ($) => {
      const nextModel: Model = { ...$.model, baseline: $.model.source };
      saveState(nextModel);
      return nextModel;
    },

    ChangedLink: ($, { id }) => {
      const nextModel: Model = { ...$.model, linkId: id };
      saveState(nextModel);
      return nextModel;
    },

    OpenedFile: ($, { name, source }) => {
      clearUrlHashIfPresent();
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, source),
        ...OPENED_FRESH,
        baseline: source,
        activeExampleId: "custom",
        toast: `Opened ${name}`,
      };
      return $.set(nextModel).run(issueRender(nextModel, source), ToastTimerCommand.make());
    },

    Said: ($, { text }) => $.evolve({ toast: text }).run(ToastTimerCommand.make()),

    EditedSource: ($, { value, selectionStart }) => {
      const line = computeLineFromOffset(value, selectionStart);
      let selection: CanvasSelection = { _tag: "None" };
      if (latestRenderedDiagram?.kind === "flowchart" || latestRenderedDiagram?.kind === "er") {
        const synced = findCuratedElementAtLine(value, line, latestRenderedDiagram);
        if (synced !== undefined) selection = synced;
      } else {
        const idx = indexMermaidSequence(value);
        const el = findElementAtLine(idx, line);
        selection =
          el?.kind === "actor"
            ? { _tag: "Actor", actorId: el.actorId }
            : el?.kind === "message"
              ? { _tag: "Message", messageIndex: el.messageIndex }
              : el?.kind === "note"
                ? { _tag: "Note", noteIndex: el.noteIndex }
                : el?.kind === "box"
                  ? { _tag: "Box", boxIndex: el.boxIndex }
                  : el?.kind === "fragment"
                    ? { _tag: "Fragment", fragmentIndex: el.fragmentIndex }
                    : { _tag: "None" };
      }

      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, value),
        syncedLine: line,
        selection,
        labelDraft: getDraftForSelection(value, selection),
      };
      return $.set(nextModel).run(issueRender(nextModel, value));
    },

    ChangedCaret: ($, { selectionStart }) => {
      const line = computeLineFromOffset($.model.source, selectionStart);
      let selection: CanvasSelection = $.model.selection;
      if (latestRenderedDiagram?.kind === "flowchart" || latestRenderedDiagram?.kind === "er") {
        const synced = findCuratedElementAtLine($.model.source, line, latestRenderedDiagram);
        if (synced !== undefined) selection = synced;
      } else {
        const idx = indexMermaidSequence($.model.source);
        const el = findElementAtLine(idx, line);
        if (el !== undefined) {
          selection =
            el.kind === "actor"
              ? { _tag: "Actor", actorId: el.actorId }
              : el.kind === "message"
                ? { _tag: "Message", messageIndex: el.messageIndex }
                : el.kind === "note"
                  ? { _tag: "Note", noteIndex: el.noteIndex }
                  : el.kind === "box"
                    ? { _tag: "Box", boxIndex: el.boxIndex }
                    : { _tag: "Fragment", fragmentIndex: el.fragmentIndex };
        }
      }
      return $.evolve({
        syncedLine: line,
        selection,
        labelDraft: getDraftForSelection($.model.source, selection),
      });
    },

    InsertedSnippet: ($, { snippet }) => {
      const base = $.model.source.endsWith("\n") ? $.model.source : `${$.model.source}\n`;
      const nextSource = `${base}${snippet}`;
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, nextSource),
      };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    SelectedExample: ($, { id }) => {
      const ex = DIAGRAM_EXAMPLES.find((e) => e.id === id);
      if (ex === undefined) return $.model;
      clearUrlHashIfPresent();
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, ex.source),
        ...OPENED_FRESH,
        baseline: ex.source,
        activeExampleId: ex.id,
        theme: ex.recommendedTheme ?? $.model.theme,
      };
      return $.set(nextModel).run(issueRender(nextModel, ex.source));
    },

    ChangedExampleFilter: ($, { value }) => $.evolve({ exampleFilter: value }),

    CompletedRender: ($, payload) => {
      const nextZoom =
        payload.ok && $.model.needsFit
          ? computeFitZoom(payload.width, payload.height, {
              isMobile: $.model.isMobile,
              isTablet: $.model.isTablet,
              sidebarOpen: $.model.sidebarOpen,
            })
          : $.model.zoom;
      // A node that was just dropped stays where it is on screen, however the canvas around it was resized.
      const dropped =
        $.model.activeDrag._tag === "CuratedNode" && $.model.activeDrag.settling
          ? $.model.activeDrag
          : undefined;
      const droppedBox =
        dropped !== undefined && payload.ok
          ? curatedBoxes(latestRenderedDiagram).find((b) => b.id === dropped.nodeId)
          : undefined;
      const keptStill =
        dropped !== undefined && droppedBox !== undefined
          ? {
              panX:
                $.model.panX +
                $.model.zoom *
                  (dropped.canvasX - $.model.renderedWidth / 2 - (droppedBox.x + droppedBox.width / 2 - payload.width / 2)),
              panY:
                $.model.panY +
                $.model.zoom *
                  (dropped.canvasY - $.model.renderedHeight / 2 - (droppedBox.y + droppedBox.height / 2 - payload.height / 2)),
            }
          : {};
      // So does a group that was just resized.
      const resized =
        $.model.activeDrag._tag === "GroupResize" && $.model.activeDrag.settling
          ? $.model.activeDrag
          : undefined;
      const resizedTo = resized === undefined ? undefined : resizeAnchor;
      const resizedBox =
        resizedTo !== undefined && payload.ok && latestRenderedDiagram?.kind === "flowchart"
          ? latestRenderedDiagram.layout.clusters.find((c) => c.cluster.id === resized?.groupId)
          : undefined;
      const groupKeptStill =
        resizedTo !== undefined && resizedBox !== undefined
          ? {
              panX: $.model.panX + $.model.zoom * (resizedTo.x - $.model.renderedWidth / 2 - (resizedBox.x - payload.width / 2)),
              panY: $.model.panY + $.model.zoom * (resizedTo.y - $.model.renderedHeight / 2 - (resizedBox.y - payload.height / 2)),
            }
          : {};
      // With nothing drawn and nothing changed yet, the page can start over by itself.
      const canStartOver =
        payload.loadFailed === true && latestRenderedDiagram === undefined && $.model.historyPast.length === 0;
      const next = $.evolve({
        ...keptStill,
        ...groupKeptStill,
        ...(resized !== undefined ? { activeDrag: { _tag: "None" as const } } : {}),
        ...(dropped !== undefined ? { activeDrag: { _tag: "None" as const } } : {}),
        renderRev: $.model.renderRev + 1,
        renderedKind: payload.renderedKind,
        renderedEngine: payload.engine,
        renderedDiagramType: payload.diagramType,
        renderedInteractive: payload.interactive,
        renderedWidth: payload.width,
        renderedHeight: payload.height,
        renderedWarnings: payload.warnings,
        fallbackReason: payload.fallbackReason,
        zoom: nextZoom,
        // A diagram that was not drawn has still to be fitted to the view once it is.
        needsFit: payload.ok ? false : $.model.needsFit,
        parseError: payload.ok ? undefined : payload.error,
        loadNotice: payload.loadFailed === true ? (canStartOver ? $.model.loadNotice : "failed") : "none",
      });
      return canStartOver ? next.run(RecoverCommand.make()) : next;
    },

    StartupIsSlow: ($) =>
      latestRenderedDiagram === undefined && $.model.parseError === undefined && $.model.loadNotice === "none"
        ? $.evolve({ loadNotice: "slow" })
        : $.model,

    RecoveryFailed: ($) => (latestRenderedDiagram === undefined ? $.evolve({ loadNotice: "failed" }) : $.model),

    ReloadPage: ($) => {
      // What was changed is saved as it is made. A shared link would bring the original back instead.
      if ($.model.historyPast.length > 0) clearUrlHashIfPresent();
      return $.evolve({ loadNotice: "reloading" }).run(ReloadCommand.make());
    },

    ToggledSidebar: ($) => {
      const nextSidebar = !$.model.sidebarOpen;
      return $.evolve({
        sidebarOpen: nextSidebar,
        ...fitCamera($.model, { ...$.model, sidebarOpen: nextSidebar }),
        popover: "none",
      });
    },

    SetMobilePane: ($, { pane }) =>
      $.evolve({ view: "edit", mobilePane: pane, popover: "none", arrowFromActorId: undefined }),

    ChangedMediaMobile: ($, { matches }) => {
      const layout = {
        isMobile: matches,
        isTablet: $.model.isTablet,
        sidebarOpen: matches ? false : !$.model.isTablet,
      };
      return $.evolve({ ...layout, ...fitCamera($.model, layout) });
    },

    ChangedMediaTablet: ($, { matches }) => {
      const layout = {
        isMobile: $.model.isMobile,
        isTablet: matches,
        sidebarOpen: matches ? false : !$.model.isMobile,
      };
      return $.evolve({ ...layout, ...fitCamera($.model, layout) });
    },

    // Small phones stay in the mobile layout both ways up, so rotation needs its own refit.
    ChangedOrientation: ($) =>
      $.model.isMobile || $.model.isTablet ? $.evolve(fitCamera($.model, $.model)) : $.model,

    ChangedSystemDark: ($, { dark }) => {
      const nextModel: Model = { ...$.model, systemDark: dark };
      if ($.model.polarity === "auto") {
        return $.set(nextModel).run(issueRender(nextModel));
      }
      return nextModel;
    },

    SetTheme: ($, { theme }) => {
      const nextModel: Model = { ...$.model, theme };
      return $.set(nextModel).run(issueRender(nextModel));
    },

    SetPolarity: ($, { polarity }) => {
      const nextModel: Model = { ...$.model, polarity };
      return $.set(nextModel).run(issueRender(nextModel));
    },

    ToggledDots: ($) => {
      const nextModel: Model = { ...$.model, dots: !$.model.dots };
      return $.set(nextModel).run(issueRender(nextModel));
    },

    ToggledLegend: ($) => {
      const nextModel: Model = { ...$.model, showLegend: !$.model.showLegend };
      return $.set(nextModel).run(issueRender(nextModel));
    },

    SetPopover: ($, { popover }) =>
      $.evolve({ popover: $.model.popover === popover ? "none" : popover }),

    SetTool: ($, { tool }) =>
      $.evolve({
        tool,
        arrowFromActorId: undefined,
        popover: "none",
      }),

    SetArrowOp: ($, { op }) => $.evolve({ arrowOp: op }),

    SetFlowEdgeStyle: ($, { style }) => $.evolve({ flowEdgeStyle: style }),

    SelectActor: ($, { actorId }) => {
      const selection: CanvasSelection = { _tag: "Actor", actorId };
      return $.evolve({
        selection,
        syncedLine: getSyncedLineForSelection($.model.source, selection),
        labelDraft: getDraftForSelection($.model.source, selection),
        popover: "none",
      });
    },

    SelectMessage: ($, { messageIndex }) => {
      const selection: CanvasSelection = { _tag: "Message", messageIndex };
      return $.evolve({
        selection,
        syncedLine: getSyncedLineForSelection($.model.source, selection),
        labelDraft: getDraftForSelection($.model.source, selection),
        popover: "none",
      });
    },

    SelectNote: ($, { noteIndex }) => {
      const selection: CanvasSelection = { _tag: "Note", noteIndex };
      return $.evolve({
        selection,
        syncedLine: getSyncedLineForSelection($.model.source, selection),
        labelDraft: getDraftForSelection($.model.source, selection),
        popover: "none",
      });
    },

    SelectBox: ($, { boxIndex }) => {
      const selection: CanvasSelection = { _tag: "Box", boxIndex };
      return $.evolve({
        selection,
        syncedLine: getSyncedLineForSelection($.model.source, selection),
        labelDraft: getDraftForSelection($.model.source, selection),
        popover: "none",
      });
    },

    SelectFragment: ($, { fragmentIndex }) => {
      const selection: CanvasSelection = { _tag: "Fragment", fragmentIndex };
      return $.evolve({
        selection,
        syncedLine: getSyncedLineForSelection($.model.source, selection),
        labelDraft: getDraftForSelection($.model.source, selection),
        popover: "none",
      });
    },

    SelectFlowNode: ($, { nodeId }) => {
      const selection: CanvasSelection = { _tag: "FlowNode", nodeId };
      return $.evolve({
        selection,
        syncedLine: getSyncedLineForSelection($.model.source, selection),
        labelDraft: getDraftForSelection($.model.source, selection),
        popover: "none",
      });
    },

    SelectFlowEdge: ($, { edgeIndex }) => {
      const selection: CanvasSelection = { _tag: "FlowEdge", edgeIndex };
      return $.evolve({
        selection,
        syncedLine: getSyncedLineForSelection($.model.source, selection),
        labelDraft: getDraftForSelection($.model.source, selection),
        popover: "none",
      });
    },

    SelectErEntity: ($, { entityId }) => {
      const selection: CanvasSelection = { _tag: "ErEntity", entityId };
      return $.evolve({
        selection,
        syncedLine: getSyncedLineForSelection($.model.source, selection),
        labelDraft: getDraftForSelection($.model.source, selection),
        popover: "none",
      });
    },

    SelectErRelationship: ($, { relationshipIndex }) => {
      const selection: CanvasSelection = { _tag: "ErRelationship", relationshipIndex };
      return $.evolve({
        selection,
        syncedLine: getSyncedLineForSelection($.model.source, selection),
        labelDraft: getDraftForSelection($.model.source, selection),
        popover: "none",
      });
    },

    SelectFlowCluster: ($, { clusterId }) => {
      const selection: CanvasSelection = { _tag: "FlowCluster", clusterId };
      return $.evolve({
        selection,
        syncedLine: getSyncedLineForSelection($.model.source, selection),
        labelDraft: getDraftForSelection($.model.source, selection),
        popover: "none",
      });
    },

    SelectErField: ($, { entityId, fieldIndex }) => {
      const selection: CanvasSelection = { _tag: "ErField", entityId, fieldIndex };
      return $.evolve({
        selection,
        syncedLine: getSyncedLineForSelection($.model.source, selection),
        labelDraft: getDraftForSelection($.model.source, selection),
        popover: "none",
      });
    },

    ClearSelection: ($) =>
      $.evolve({
        selection: { _tag: "None" },
        arrowFromActorId: undefined,
        popover: "none",
        labelDraft: "",
      }),

    HoverActor: ($, { actorId }) => $.evolve({ hoveredActorId: actorId }),

    ArrowClickActor: ($, { actorId }) => {
      if ($.model.arrowFromActorId === undefined) {
        return $.evolve({ arrowFromActorId: actorId, selection: { _tag: "Actor", actorId } });
      }
      const fromId = $.model.arrowFromActorId;
      const defaultText =
        fromId === actorId
          ? "Validate"
          : $.model.arrowOp === "-->>"
            ? "200 OK"
            : $.model.arrowOp === "--)"
              ? "Emit event"
              : $.model.arrowOp === "-x"
                ? "Reject"
                : "Request";
      const inserted = insertMessage($.model.source, fromId, actorId, $.model.arrowOp, defaultText);
      const selection: CanvasSelection = { _tag: "Message", messageIndex: inserted.insertedIndex };
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, inserted.source),
        arrowFromActorId: undefined,
        tool: "select",
        selection,
        syncedLine: inserted.line,
        labelDraft: defaultText,
      };
      return $.set(nextModel).run(issueRender(nextModel, inserted.source));
    },

    ConnectClickFlowNode: ($, { nodeId }) => {
      if (latestRenderedDiagram?.kind !== "flowchart") return $.model;
      if ($.model.arrowFromActorId === undefined) {
        return $.evolve({ arrowFromActorId: nodeId, selection: { _tag: "FlowNode", nodeId } });
      }
      const fromId = $.model.arrowFromActorId;
      const isState = latestRenderedDiagram.model.kind === "state";
      const defaultLabel = isState ? "transition" : "";
      const inserted = insertCuratedFlowEdge(
        $.model.source,
        latestRenderedDiagram.model,
        fromId,
        nodeId,
        $.model.flowEdgeStyle,
        defaultLabel,
      );
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, inserted.source),
        arrowFromActorId: undefined,
        tool: "select",
        selection: { _tag: "None" },
        syncedLine: inserted.line,
        labelDraft: defaultLabel,
      };
      return $.set(nextModel).run(issueRender(nextModel, inserted.source));
    },

    PlaceActor: ($) => {
      const res = addActor($.model.source);
      const selection: CanvasSelection = { _tag: "Actor", actorId: res.actorId };
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, res.source),
        tool: "select",
        selection,
        syncedLine: res.line,
        labelDraft: getDraftForSelection(res.source, selection),
      };
      return $.set(nextModel).run(issueRender(nextModel, res.source));
    },

    PlaceFlowNode: ($) => {
      if (latestRenderedDiagram?.kind !== "flowchart") return $.model;
      const added = addCuratedFlowNode($.model.source, latestRenderedDiagram.model);
      if (added.source === $.model.source) return $.model;
      // After a node the user placed by hand, the new one is placed too, right beside it.
      const beside = pinBeside(latestRenderedDiagram, added.afterId);
      const pinnedSource =
        beside === undefined ? added.source : setCuratedPin(added.source, added.nodeId, beside.x, beside.y);
      const res = {
        ...added,
        source: pinnedSource,
        line: added.line + (pinnedSource.split(/\r?\n/).length - added.source.split(/\r?\n/).length),
      };
      const selection: CanvasSelection = { _tag: "FlowNode", nodeId: res.nodeId };
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, res.source),
        tool: "select",
        selection,
        syncedLine: res.line,
        labelDraft: res.nodeId,
      };
      return $.set(nextModel).run(issueRender(nextModel, res.source));
    },

    ConnectClickErEntity: ($, { entityId }) => {
      if (latestRenderedDiagram?.kind !== "er") return $.model;
      const fromId = $.model.arrowFromActorId;
      if (fromId === undefined) {
        return $.evolve({ arrowFromActorId: entityId, selection: { _tag: "ErEntity", entityId } });
      }
      const inserted = insertCuratedErRelationship(
        $.model.source,
        latestRenderedDiagram.model,
        fromId,
        entityId,
      );
      if (inserted === undefined) return $.evolve({ arrowFromActorId: undefined });
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, inserted.source),
        arrowFromActorId: undefined,
        tool: "select",
        selection: { _tag: "ErRelationship", relationshipIndex: inserted.relationshipIndex },
        syncedLine: inserted.line,
        labelDraft: "relates",
      };
      return $.set(nextModel).run(issueRender(nextModel, inserted.source));
    },

    PlaceErEntity: ($) => {
      if (latestRenderedDiagram?.kind !== "er") return $.model;
      const res = addCuratedErEntity($.model.source, latestRenderedDiagram.model);
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, res.source),
        tool: "select",
        selection: { _tag: "ErEntity", entityId: res.entityId },
        syncedLine: res.line,
        labelDraft: res.entityId,
      };
      return $.set(nextModel).run(issueRender(nextModel, res.source));
    },

    AddErField: ($) => {
      const sel = $.model.selection;
      if (
        latestRenderedDiagram?.kind !== "er" ||
        (sel._tag !== "ErEntity" && sel._tag !== "ErField")
      ) {
        return $.model;
      }
      const res = addCuratedErField($.model.source, latestRenderedDiagram.model, sel.entityId);
      if (res === undefined) return $.model;
      const selection: CanvasSelection = {
        _tag: "ErField",
        entityId: sel.entityId,
        fieldIndex: res.fieldIndex,
      };
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, res.source),
        selection,
        syncedLine: res.line,
        labelDraft: getDraftForSelection(res.source, selection),
      };
      return $.set(nextModel).run(issueRender(nextModel, res.source));
    },

    SetSelectedFlowNodeShape: ($, { shape }) => {
      if ($.model.selection._tag !== "FlowNode" || latestRenderedDiagram?.kind !== "flowchart") {
        return $.model;
      }
      const nextSource = setCuratedFlowNodeShape(
        $.model.source,
        latestRenderedDiagram.model,
        $.model.selection.nodeId,
        shape,
      );
      if (nextSource === $.model.source) return $.model;
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, nextSource),
        syncedLine: findFlowLineForNode(nextSource, $.model.selection.nodeId, "flowchart"),
      };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    MoveSelectedFlowNodeToGroup: ($, { target }) => {
      const sel = $.model.selection;
      if (sel._tag !== "FlowNode" || latestRenderedDiagram?.kind !== "flowchart") return $.model;
      const res = moveCuratedFlowNodeToCluster(
        $.model.source,
        latestRenderedDiagram.model,
        sel.nodeId,
        target,
      );
      if (res === undefined) {
        // The node is named on a line this cannot move, such as a chain `A --> B --> C`.
        return $.evolve({ toast: "Edit this one in the Mermaid source" }).run(
          ToastTimerCommand.make(),
        );
      }
      // A new group is selected so it can be named straight away; otherwise the node stays selected.
      const created = target === "new" && res.clusterId !== undefined;
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, res.source),
        selection: created ? { _tag: "FlowCluster", clusterId: res.clusterId } : sel,
        syncedLine: created ? res.line : findFlowLineForNode(res.source, sel.nodeId, "flowchart"),
        labelDraft: created ? "Group" : $.model.labelDraft,
      };
      return $.set(nextModel).run(issueRender(nextModel, res.source));
    },

    SetSelectedErCardinality: ($, { end, cardinality }) => {
      if ($.model.selection._tag !== "ErRelationship" || latestRenderedDiagram?.kind !== "er") {
        return $.model;
      }
      const nextSource = setCuratedErCardinality(
        $.model.source,
        latestRenderedDiagram.model,
        $.model.selection.relationshipIndex,
        end,
        cardinality,
      );
      if (nextSource === $.model.source) return $.model;
      const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    ToggleSelectedErIdentifying: ($) => {
      const sel = $.model.selection;
      if (sel._tag !== "ErRelationship" || latestRenderedDiagram?.kind !== "er") return $.model;
      const rel = latestRenderedDiagram.model.relationships.find(
        (r) => r.index === sel.relationshipIndex,
      );
      if (rel === undefined) return $.model;
      const nextSource = setCuratedErIdentifying(
        $.model.source,
        latestRenderedDiagram.model,
        sel.relationshipIndex,
        !rel.identifying,
      );
      if (nextSource === $.model.source) return $.model;
      const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    PlaceFragment: ($, { operator }) => {
      const res = insertFragment($.model.source, operator);
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, res.source),
        tool: "select",
        syncedLine: res.line,
      };
      return $.set(nextModel).run(issueRender(nextModel, res.source));
    },

    PlaceBox: ($) => {
      const res = insertActorBox($.model.source);
      if (res.source === $.model.source) return $.model;
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, res.source),
        tool: "select",
        syncedLine: res.line,
      };
      return $.set(nextModel).run(issueRender(nextModel, res.source));
    },

    PlaceNoteOnActor: ($, { actorId, afterMessageIndex }) => {
      const res = insertNote($.model.source, actorId, "Add note details", afterMessageIndex);
      const selection: CanvasSelection = { _tag: "Note", noteIndex: res.noteIndex };
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, res.source),
        tool: "select",
        selection,
        syncedLine: res.line,
        labelDraft: getDraftForSelection(res.source, selection),
      };
      return $.set(nextModel).run(issueRender(nextModel, res.source));
    },

    PlaceNoteAtY: ($, { actorId, svgX, svgY }) => {
      let resolvedActorId = actorId ?? "";
      let afterMessageIndex: number | undefined = undefined;
      if (latestRenderedDiagram?.kind === "sequence") {
        const layout = latestRenderedDiagram.layout;
        if (resolvedActorId.length === 0 && layout.actors.length > 0) {
          let bestDist = Number.POSITIVE_INFINITY;
          for (const a of layout.actors) {
            const d = Math.abs(a.cx - svgX);
            if (d < bestDist) {
              bestDist = d;
              resolvedActorId = a.actor.id;
            }
          }
        }
        afterMessageIndex = 0;
        for (const m of layout.messages) {
          if (svgY >= m.y) {
            afterMessageIndex = m.index;
          }
        }
      }
      const res = insertNote($.model.source, resolvedActorId, "Add note details", afterMessageIndex);
      const selection: CanvasSelection = { _tag: "Note", noteIndex: res.noteIndex };
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, res.source),
        tool: "select",
        selection,
        syncedLine: res.line,
        labelDraft: getDraftForSelection(res.source, selection),
      };
      return $.set(nextModel).run(issueRender(nextModel, res.source));
    },

    ResetBoxBounds: ($) => {
      if ($.model.selection._tag !== "Box") return $.model;
      const nextSource = clearBoxBounds($.model.source, $.model.selection.boxIndex);
      if (nextSource === $.model.source) return $.model;
      const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    SetSelectedFlowEdgeStyle: ($, { style }) => {
      if ($.model.selection._tag !== "FlowEdge" || latestRenderedDiagram?.kind !== "flowchart") {
        return $.model;
      }
      const nextSource = setCuratedFlowEdgeStyle(
        $.model.source,
        latestRenderedDiagram.model,
        $.model.selection.edgeIndex,
        style,
      );
      if (nextSource === $.model.source) return $.model;
      const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    SetSelectedCuratedRole: ($, { role }) => {
      const sel = $.model.selection;
      const id =
        sel._tag === "FlowNode" ? sel.nodeId : sel._tag === "ErEntity" ? sel.entityId : undefined;
      if (id === undefined) return $.model;
      const nextSource = setCuratedNodeRole($.model.source, id, role);
      if (nextSource === $.model.source) return $.model;
      const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    ToggleSelectedCuratedFocal: ($) => {
      const sel = $.model.selection;
      let nextSource = $.model.source;
      if (sel._tag === "FlowNode") {
        nextSource = toggleCuratedFocalNode($.model.source, sel.nodeId);
      } else if (sel._tag === "ErEntity") {
        nextSource = toggleCuratedFocalNode($.model.source, sel.entityId);
      } else if (sel._tag === "FlowEdge" && latestRenderedDiagram?.kind === "flowchart") {
        const edge = latestRenderedDiagram.model.edges.find((e) => e.index === sel.edgeIndex);
        if (edge !== undefined) {
          const fromName =
            latestRenderedDiagram.model.kind === "state" &&
            latestRenderedDiagram.model.nodes.find((n) => n.id === edge.from)?.shape === "start"
              ? "[*]"
              : edge.from;
          const toName =
            latestRenderedDiagram.model.kind === "state" &&
            latestRenderedDiagram.model.nodes.find((n) => n.id === edge.to)?.shape === "end"
              ? "[*]"
              : edge.to;
          nextSource = toggleCuratedFocalEdge($.model.source, fromName, toName, false);
        }
      } else if (sel._tag === "ErRelationship" && latestRenderedDiagram?.kind === "er") {
        const rel = latestRenderedDiagram.model.relationships.find(
          (r) => r.index === sel.relationshipIndex,
        );
        if (rel !== undefined) {
          nextSource = toggleCuratedFocalEdge(
            $.model.source,
            rel.from.entity,
            rel.to.entity,
            true,
          );
        }
      }
      if (nextSource === $.model.source) return $.model;
      const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    MoveNoteHorizontal: ($, { direction }) => {
      if ($.model.selection._tag !== "Note") return $.model;
      const nextSource = moveNoteHorizontal($.model.source, $.model.selection.noteIndex, direction);
      if (nextSource === $.model.source) return $.model;
      const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    MutateArrowOp: ($, { op }) => {
      if ($.model.selection._tag !== "Message") return $.model;
      const nextSource = setMessageArrow($.model.source, $.model.selection.messageIndex, op);
      if (nextSource === $.model.source) return $.model;
      const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    ToggleActivation: ($) => {
      if ($.model.selection._tag !== "Message") return $.model;
      const nextSource = toggleMessageActivation($.model.source, $.model.selection.messageIndex);
      const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    ToggleFocal: ($) => {
      if ($.model.selection._tag !== "Message") return $.model;
      const nextSource = toggleFocalMessage($.model.source, $.model.selection.messageIndex);
      const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    ReverseMessage: ($) => {
      if ($.model.selection._tag === "Message") {
        const nextSource = reverseMessageDirection($.model.source, $.model.selection.messageIndex);
        const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
        return $.set(nextModel).run(issueRender(nextModel, nextSource));
      }
      if ($.model.selection._tag === "FlowEdge" && latestRenderedDiagram?.kind === "flowchart") {
        const nextSource = reverseCuratedFlowEdge(
          $.model.source,
          latestRenderedDiagram.model,
          $.model.selection.edgeIndex,
        );
        if (nextSource === $.model.source) return $.model;
        const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
        return $.set(nextModel).run(issueRender(nextModel, nextSource));
      }
      return $.model;
    },

    ReorderSelected: ($, { direction }) => {
      if ($.model.selection._tag === "Message") {
        const res = reorderMessage($.model.source, $.model.selection.messageIndex, direction);
        if (res.source === $.model.source) return $.model;
        const selection: CanvasSelection = { _tag: "Message", messageIndex: res.newIndex };
        const nextModel: Model = {
          ...$.model,
          ...pushSourceChange($.model, res.source),
          selection,
          syncedLine: getSyncedLineForSelection(res.source, selection),
        };
        return $.set(nextModel).run(issueRender(nextModel, res.source));
      }
      if ($.model.selection._tag === "Actor") {
        const nextSource = reorderActor($.model.source, $.model.selection.actorId, direction);
        if (nextSource === $.model.source) return $.model;
        const nextModel: Model = {
          ...$.model,
          ...pushSourceChange($.model, nextSource),
          syncedLine: getSyncedLineForSelection(nextSource, $.model.selection),
        };
        return $.set(nextModel).run(issueRender(nextModel, nextSource));
      }
      if ($.model.selection._tag === "Note") {
        const res = moveNoteVertical($.model.source, $.model.selection.noteIndex, direction);
        if (res.source === $.model.source) return $.model;
        const selection: CanvasSelection = { _tag: "Note", noteIndex: res.newNoteIndex };
        const nextModel: Model = {
          ...$.model,
          ...pushSourceChange($.model, res.source),
          selection,
          syncedLine: getSyncedLineForSelection(res.source, selection),
        };
        return $.set(nextModel).run(issueRender(nextModel, res.source));
      }
      return $.model;
    },

    SetSelectedActorRole: ($, { role }) => {
      if ($.model.selection._tag !== "Actor") return $.model;
      const nextSource = setActorRole($.model.source, $.model.selection.actorId, role);
      const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    SetSelectedFragmentOperator: ($, { operator }) => {
      if ($.model.selection._tag !== "Fragment") return $.model;
      const nextSource = setFragmentOperator($.model.source, $.model.selection.fragmentIndex, operator);
      const nextModel: Model = { ...$.model, ...pushSourceChange($.model, nextSource) };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    ChangedLabelDraft: ($, { value }) => $.evolve({ labelDraft: value }),

    CommitLabelDraft: ($) => {
      const draft = $.model.labelDraft.trim();
      let nextSource = $.model.source;
      let nextSelection: Model["selection"] = $.model.selection;
      if ($.model.selection._tag === "Message") {
        if (draft.length === 0) return $.model;
        nextSource = renameMessage($.model.source, $.model.selection.messageIndex, draft);
      } else if ($.model.selection._tag === "Actor") {
        if (draft.length === 0) return $.model;
        nextSource = renameActor($.model.source, $.model.selection.actorId, draft);
      } else if ($.model.selection._tag === "Note") {
        if (draft.length === 0) return $.model;
        nextSource = renameNote($.model.source, $.model.selection.noteIndex, draft);
      } else if ($.model.selection._tag === "Box") {
        if (draft.length === 0) return $.model;
        nextSource = renameBox($.model.source, $.model.selection.boxIndex, draft);
      } else if ($.model.selection._tag === "Fragment") {
        if (draft.length === 0) return $.model;
        nextSource = renameFragment($.model.source, $.model.selection.fragmentIndex, draft);
      } else if (
        $.model.selection._tag === "FlowNode" &&
        latestRenderedDiagram?.kind === "flowchart"
      ) {
        if (draft.length === 0) return $.model;
        nextSource = renameCuratedFlowNode(
          $.model.source,
          latestRenderedDiagram.model,
          $.model.selection.nodeId,
          draft,
        );
      } else if (
        $.model.selection._tag === "FlowEdge" &&
        latestRenderedDiagram?.kind === "flowchart"
      ) {
        nextSource = renameCuratedFlowEdge(
          $.model.source,
          latestRenderedDiagram.model,
          $.model.selection.edgeIndex,
          draft,
        );
      } else if (
        $.model.selection._tag === "ErRelationship" &&
        latestRenderedDiagram?.kind === "er"
      ) {
        nextSource = renameCuratedErRelationship(
          $.model.source,
          latestRenderedDiagram.model,
          $.model.selection.relationshipIndex,
          draft,
        );
      } else if ($.model.selection._tag === "ErEntity" && latestRenderedDiagram?.kind === "er") {
        const renamed = renameCuratedErEntity(
          $.model.source,
          latestRenderedDiagram.model,
          $.model.selection.entityId,
          draft,
        );
        nextSource = renamed.source;
        nextSelection = { _tag: "ErEntity", entityId: renamed.entityId };
      } else if ($.model.selection._tag === "ErField") {
        nextSource = setCuratedErFieldText(
          $.model.source,
          $.model.selection.entityId,
          $.model.selection.fieldIndex,
          draft,
        );
      } else if (
        $.model.selection._tag === "FlowCluster" &&
        latestRenderedDiagram?.kind === "flowchart"
      ) {
        nextSource = renameCuratedFlowCluster(
          $.model.source,
          latestRenderedDiagram.model,
          $.model.selection.clusterId,
          draft,
        );
      }
      if (nextSource === $.model.source) return $.model;
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, nextSource),
        selection: nextSelection,
      };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    DeleteSelected: ($) => {
      let nextSource = $.model.source;
      if ($.model.selection._tag === "Message") {
        nextSource = deleteMessage($.model.source, $.model.selection.messageIndex);
      } else if ($.model.selection._tag === "Actor") {
        nextSource = deleteActor($.model.source, $.model.selection.actorId);
      } else if ($.model.selection._tag === "Note") {
        nextSource = deleteNote($.model.source, $.model.selection.noteIndex);
      } else if ($.model.selection._tag === "Box") {
        nextSource = unwrapBox($.model.source, $.model.selection.boxIndex);
      } else if ($.model.selection._tag === "Fragment") {
        nextSource = unwrapFragment($.model.source, $.model.selection.fragmentIndex);
      } else if (
        $.model.selection._tag === "FlowEdge" &&
        latestRenderedDiagram?.kind === "flowchart"
      ) {
        nextSource = deleteCuratedFlowEdge(
          $.model.source,
          latestRenderedDiagram.model,
          $.model.selection.edgeIndex,
        );
      } else if (
        $.model.selection._tag === "FlowNode" &&
        latestRenderedDiagram?.kind === "flowchart"
      ) {
        nextSource = deleteCuratedFlowNode(
          $.model.source,
          latestRenderedDiagram.model,
          $.model.selection.nodeId,
        );
        if (nextSource === $.model.source) {
          // The node sits on a line this cannot take apart, such as a chain `A --> B --> C`.
          return $.evolve({ toast: "Edit this one in the Mermaid source" }).run(
            ToastTimerCommand.make(),
          );
        }
      } else if (
        $.model.selection._tag === "FlowCluster" &&
        latestRenderedDiagram?.kind === "flowchart"
      ) {
        nextSource = unwrapCuratedFlowCluster(
          $.model.source,
          latestRenderedDiagram.model,
          $.model.selection.clusterId,
        );
      } else if ($.model.selection._tag === "ErEntity" && latestRenderedDiagram?.kind === "er") {
        nextSource = deleteCuratedErEntity(
          $.model.source,
          latestRenderedDiagram.model,
          $.model.selection.entityId,
        );
      } else if (
        $.model.selection._tag === "ErRelationship" &&
        latestRenderedDiagram?.kind === "er"
      ) {
        nextSource = deleteCuratedErRelationship(
          $.model.source,
          latestRenderedDiagram.model,
          $.model.selection.relationshipIndex,
        );
      } else if ($.model.selection._tag === "ErField") {
        nextSource = deleteCuratedErField(
          $.model.source,
          $.model.selection.entityId,
          $.model.selection.fieldIndex,
        );
      }
      if (nextSource === $.model.source) return $.model;
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, nextSource),
        selection:
          $.model.selection._tag === "ErField"
            ? { _tag: "ErEntity", entityId: $.model.selection.entityId }
            : { _tag: "None" },
        syncedLine: undefined,
        labelDraft: "",
      };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    Undo: ($) => {
      if ($.model.historyPast.length === 0) return $.model;
      const prev = $.model.historyPast[$.model.historyPast.length - 1]!;
      const nextModel: Model = {
        ...$.model,
        source: prev,
        historyPast: $.model.historyPast.slice(0, -1),
        historyFuture: [$.model.source, ...$.model.historyFuture.slice(0, 39)],
        selection: { _tag: "None" },
        labelDraft: "",
      };
      return $.set(nextModel).run(issueRender(nextModel, prev));
    },

    Redo: ($) => {
      if ($.model.historyFuture.length === 0) return $.model;
      const next = $.model.historyFuture[0]!;
      const nextModel: Model = {
        ...$.model,
        source: next,
        historyPast: [...$.model.historyPast.slice(-39), $.model.source],
        historyFuture: $.model.historyFuture.slice(1),
        selection: { _tag: "None" },
        labelDraft: "",
      };
      return $.set(nextModel).run(issueRender(nextModel, next));
    },

    ZoomBy: ($, { delta }) => $.evolve({ zoom: clampZoom($.model.zoom + delta) }),

    ResetView: ($) => $.evolve(fitCamera($.model, $.model)),

    ViewportCameraDelta: ($, { scaleFactor, focalX, focalY, dx, dy }) => {
      const oldZoom = $.model.zoom;
      const nextZoom = clampZoom(oldZoom * scaleFactor);
      const ratio = nextZoom / oldZoom;
      const nextPanX = Math.round(($.model.panX * ratio + focalX * (1 - ratio) + dx) * 100) / 100;
      const nextPanY = Math.round(($.model.panY * ratio + focalY * (1 - ratio) + dy) * 100) / 100;
      return $.evolve({ zoom: nextZoom, panX: nextPanX, panY: nextPanY });
    },

    DragEndpointMoved: ($, { messageIndex, end, svgX, svgY }) => {
      if (latestRenderedDiagram?.kind !== "sequence") return $.model;
      let nearestId: string | undefined = undefined;
      let nearestDist = Number.POSITIVE_INFINITY;
      for (const a of latestRenderedDiagram.layout.actors) {
        const d = Math.abs(a.cx - svgX);
        if (d < nearestDist) {
          nearestDist = d;
          nearestId = a.actor.id;
        }
      }
      return $.evolve({
        activeDrag: {
          _tag: "Endpoint",
          messageIndex,
          end,
          svgX,
          svgY,
          snapActorId: nearestDist <= 140 ? nearestId : undefined,
        },
      });
    },

    DragActorMoved: ($, { actorId, svgX }) => {
      if (latestRenderedDiagram?.kind !== "sequence") return $.model;
      const actors = latestRenderedDiagram.layout.actors;
      let targetIndex = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < actors.length; i++) {
        const d = Math.abs(actors[i]!.cx - svgX);
        if (d < bestDist) {
          bestDist = d;
          targetIndex = i;
        }
      }
      return $.evolve({
        activeDrag: { _tag: "Actor", actorId, svgX, targetIndex },
      });
    },

    DragMessageMoved: ($, { messageIndex, svgY }) => {
      if (latestRenderedDiagram?.kind !== "sequence") return $.model;
      const msgs = latestRenderedDiagram.layout.messages;
      let targetMessageIndex = messageIndex;
      let bestDist = Number.POSITIVE_INFINITY;
      for (const m of msgs) {
        const d = Math.abs(m.y - svgY);
        if (d < bestDist) {
          bestDist = d;
          targetMessageIndex = m.index;
        }
      }
      return $.evolve({
        activeDrag: { _tag: "Message", messageIndex, svgY, targetMessageIndex },
      });
    },

    DragNoteMoved: ($, { noteIndex, svgX, svgY }) => {
      if (latestRenderedDiagram?.kind !== "sequence") return $.model;
      const layout = latestRenderedDiagram.layout;
      let targetActorId = layout.actors[0]?.actor.id ?? "";
      let bestActorDist = Number.POSITIVE_INFINITY;
      for (const a of layout.actors) {
        const d = Math.abs(a.cx - svgX);
        if (d < bestActorDist) {
          bestActorDist = d;
          targetActorId = a.actor.id;
        }
      }
      // Compute timeline slot (0 = before first message, k = after message k)
      let afterMessageIndex = 0;
      let guideY = layout.lifelineTopY + 24;
      for (const m of layout.messages) {
        if (svgY >= m.y) {
          afterMessageIndex = m.index;
          guideY = m.y + 24;
        }
      }
      return $.evolve({
        activeDrag: {
          _tag: "Note",
          noteIndex,
          svgX,
          svgY,
          targetActorId,
          afterMessageIndex,
          guideY,
        },
      });
    },

    DragBoxResizeMoved: ($, { boxIndex, handle, svgX, svgY }) => {
      if (latestRenderedDiagram?.kind !== "sequence") return $.model;
      const layout = latestRenderedDiagram.layout;
      const box = layout.boxes[boxIndex];
      if (box === undefined) return $.model;

      const minW = 80;
      const minH = 48;
      let left = box.x;
      let right = box.x + box.width;
      let top = box.y;
      let bottom = box.y + box.height;

      if (handle === "w" || handle === "nw" || handle === "sw") {
        left = Math.max(8, Math.min(svgX, right - minW));
      }
      if (handle === "e" || handle === "ne" || handle === "se") {
        right = Math.max(left + minW, svgX);
      }
      if (handle === "n" || handle === "nw" || handle === "ne") {
        top = Math.max(8, Math.min(svgY, bottom - minH));
      }
      if (handle === "s" || handle === "sw" || handle === "se") {
        bottom = Math.max(top + minH, svgY);
      }

      // Compute which actors' lifelines are covered by [left, right] so Mermaid `box ... end` stays in sync
      const otherBoxActorIds = new Set<string>();
      layout.boxes.forEach((b, idx) => {
        if (idx !== boxIndex) {
          for (const pid of b.participants) otherBoxActorIds.add(pid);
        }
      });

      const touchesHoriz = handle.includes("e") || handle.includes("w");
      let memberIds: Array<string> = [...box.participants];
      if (touchesHoriz) {
        const covered = layout.actors
          .filter((a) => !otherBoxActorIds.has(a.actor.id) && a.cx >= left && a.cx <= right)
          .map((a) => a.actor.id);
        if (covered.length > 0) {
          memberIds = covered;
        } else {
          // Always keep at least one actor (closest original member to the center of [left, right])
          const midX = (left + right) / 2;
          let closest = box.participants[0];
          let bestDist = Number.POSITIVE_INFINITY;
          for (const pid of box.participants) {
            const actor = layout.actors.find((a) => a.actor.id === pid);
            if (actor !== undefined) {
              const d = Math.abs(actor.cx - midX);
              if (d < bestDist) {
                bestDist = d;
                closest = pid;
              }
            }
          }
          if (closest !== undefined) memberIds = [closest];
        }
      }

      return $.evolve({
        activeDrag: {
          _tag: "BoxResize",
          boxIndex,
          handle,
          x: Math.round(left),
          y: Math.round(top),
          width: Math.round(right - left),
          height: Math.round(bottom - top),
          memberIds,
        },
      });
    },

    DragCuratedEndpointMoved: ($, { edgeIndex, end, svgX, svgY }) =>
      $.evolve({
        activeDrag: {
          _tag: "CuratedEndpoint",
          edgeIndex,
          end,
          svgX,
          svgY,
          snapNodeId: findCuratedDropTarget($.model.source, edgeIndex, end, svgX, svgY),
        },
      }),

    DragCuratedNodeMoved: ($, { nodeId, svgX, svgY, startX, startY }) => {
      const rendered = latestRenderedDiagram;
      if (rendered?.kind !== "flowchart" && rendered?.kind !== "er") return $.model;
      const boxes = curatedBoxes(rendered);
      const box = boxes.find((b) => b.id === nodeId);
      if (box === undefined || !curatedMovableIds(rendered).has(nodeId)) return $.model;
      const notes = notesOf(rendered, nodeId);
      const others = boxes.filter((b) => b.id !== nodeId && !notes.has(b.id));

      // The node goes as far as the pointer has, and lines up with a node whose centre it comes close to.
      const reach = Math.min(16, Math.max(4, ALIGN_REACH_PX / $.model.zoom));
      const wantedX = box.x + box.width / 2 + (svgX - startX);
      const wantedY = box.y + box.height / 2 + (svgY - startY);
      const nearest = (wanted: number, centre: (b: CuratedBox) => number): CuratedBox | undefined => {
        const best = [...others].sort((a, b) => Math.abs(centre(a) - wanted) - Math.abs(centre(b) - wanted))[0];
        return best !== undefined && Math.abs(centre(best) - wanted) <= reach ? best : undefined;
      };
      const alignX = nearest(wantedX, (b) => b.x + b.width / 2);
      const alignY = nearest(wantedY, (b) => b.y + b.height / 2);
      const canvasX = alignX !== undefined ? alignX.x + alignX.width / 2 : Math.round(wantedX);
      const canvasY = alignY !== undefined ? alignY.y + alignY.height / 2 : Math.round(wantedY);
      const group = flowDropGroup($.model.source, rendered, nodeId, canvasX, canvasY);

      return $.evolve({
        activeDrag: {
          _tag: "CuratedNode",
          nodeId,
          x: round2(canvasX - rendered.pinned.offset.x),
          y: round2(canvasY - rendered.pinned.offset.y),
          canvasX,
          canvasY,
          alignXId: alignX?.id,
          alignYId: alignY?.id,
          regroup: group.regroup,
          dropClusterId: group.clusterId,
          settling: false,
        },
      });
    },

    DragGroupResizeMoved: ($, { groupId, handle, svgX, svgY, startX, startY }) => {
      const rendered = latestRenderedDiagram;
      const size = rendered?.kind === "flowchart" ? rendered.pinned.groups[groupId] : undefined;
      if (size === undefined) return $.model;
      if ($.model.activeDrag._tag === "GroupResize" && $.model.activeDrag.settling) return $.model;
      const dx = Math.round(svgX - startX);
      const dy = Math.round(svgY - startY);
      const { pad, least } = size;
      return $.evolve({
        activeDrag: {
          _tag: "GroupResize",
          groupId,
          handle,
          pad: {
            top: handle.includes("n") ? Math.max(least.top, pad.top - dy) : pad.top,
            right: handle.includes("e") ? Math.max(least.right, pad.right + dx) : pad.right,
            bottom: handle.includes("s") ? Math.max(least.bottom, pad.bottom + dy) : pad.bottom,
            left: handle.includes("w") ? Math.max(least.left, pad.left - dx) : pad.left,
          },
          settling: false,
        },
      });
    },

    FitSelectedGroup: ($) => {
      const sel = $.model.selection;
      if (sel._tag !== "FlowCluster") return $.model;
      const nextSource = clearCuratedGroupPad($.model.source, sel.clusterId);
      if (nextSource === $.model.source) return $.model;
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, nextSource),
        syncedLine: getSyncedLineForSelection(nextSource, sel),
      };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    RelayoutDiagram: ($) => {
      const nextSource = clearCuratedPins($.model.source);
      if (nextSource === $.model.source) return $.model;
      // Everything goes back to where the automatic layout puts it, so the view is fitted to it again.
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, nextSource),
        activeDrag: { _tag: "None" },
        syncedLine: undefined,
        needsFit: true,
        panX: 0,
        panY: 0,
      };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    UnpinSelected: ($) => {
      const sel = $.model.selection;
      const id = sel._tag === "FlowNode" ? sel.nodeId : sel._tag === "ErEntity" ? sel.entityId : undefined;
      if (id === undefined) return $.model;
      const nextSource = clearCuratedPin($.model.source, id);
      if (nextSource === $.model.source) return $.model;
      const nextModel: Model = {
        ...$.model,
        ...pushSourceChange($.model, nextSource),
        syncedLine: getSyncedLineForSelection(nextSource, sel),
      };
      return $.set(nextModel).run(issueRender(nextModel, nextSource));
    },

    DragEnded: ($) => {
      const drag = $.model.activeDrag;
      if (drag._tag === "None") return $.model;

      if (drag._tag === "CuratedNode") {
        if (drag.settling) return $.model;
        const rendered = latestRenderedDiagram;
        const boxes = curatedBoxes(rendered);
        const box = boxes.find((b) => b.id === drag.nodeId);
        if ((rendered?.kind !== "flowchart" && rendered?.kind !== "er") || box === undefined) {
          return $.evolve({ activeDrag: { _tag: "None" } });
        }
        // Dropped on top of another node, it lands in the nearest clear spot beside it.
        const notes = notesOf(rendered, drag.nodeId);
        const offset = rendered.pinned.offset;
        const at = { ...box, x: drag.x + offset.x - box.width / 2, y: drag.y + offset.y - box.height / 2 };
        const inTheWay = [
          ...boxes.filter((b) => b.id !== drag.nodeId && !notes.has(b.id)),
          ...groupsToStayOutOf(rendered, drag.nodeId, drag.regroup ? { clusterId: drag.dropClusterId } : undefined),
        ];
        const spot = clearSpot(at, inTheWay, DROP_GAP);
        const pin = { x: round2(drag.x + spot.x - at.x), y: round2(drag.y + spot.y - at.y) };

        const regrouped =
          drag.regroup && rendered.kind === "flowchart"
            ? moveCuratedFlowNodeToCluster($.model.source, rendered.model, drag.nodeId, drag.dropClusterId)
            : undefined;
        const nextSource = setCuratedPin(regrouped?.source ?? $.model.source, drag.nodeId, pin.x, pin.y);
        if (nextSource === $.model.source) {
          return $.evolve({ activeDrag: { _tag: "None" } });
        }
        const selection: CanvasSelection =
          rendered.kind === "flowchart"
            ? { _tag: "FlowNode", nodeId: drag.nodeId }
            : { _tag: "ErEntity", entityId: drag.nodeId };
        const nextModel: Model = {
          ...$.model,
          ...pushSourceChange($.model, nextSource),
          // The node is drawn where it was dropped until the diagram comes back from the new source.
          activeDrag: {
            ...drag,
            x: pin.x,
            y: pin.y,
            canvasX: pin.x + offset.x,
            canvasY: pin.y + offset.y,
            alignXId: undefined,
            alignYId: undefined,
            settling: true,
          },
          selection,
          syncedLine: getSyncedLineForSelection(nextSource, selection),
          labelDraft: getDraftForSelection(nextSource, selection),
        };
        return $.set(nextModel).run(issueRender(nextModel, nextSource));
      }

      if (drag._tag === "GroupResize") {
        if (drag.settling) return $.model;
        const rendered = latestRenderedDiagram;
        const before = rendered?.kind === "flowchart" ? rendered.pinned.groups[drag.groupId] : undefined;
        const changed = before !== undefined && SIDES.some((side) => before.pad[side] !== drag.pad[side]);
        if (rendered?.kind !== "flowchart" || !changed) return $.evolve({ activeDrag: { _tag: "None" } });
        const preview = previewGroupResize(rendered, drag);
        // What is written is how far the sides got, which is less than the pointer went if a pinned node is in the way.
        const pad = preview.groups[drag.groupId]?.pad ?? drag.pad;
        const nextSource = setCuratedGroupPad($.model.source, drag.groupId, pad);
        if (nextSource === $.model.source) return $.evolve({ activeDrag: { _tag: "None" } });
        resizeAnchor = preview.layout.clusters.find((c) => c.cluster.id === drag.groupId);
        const selection: CanvasSelection = { _tag: "FlowCluster", clusterId: drag.groupId };
        const nextModel: Model = {
          ...$.model,
          ...pushSourceChange($.model, nextSource),
          activeDrag: { ...drag, pad, settling: true },
          selection,
          syncedLine: getSyncedLineForSelection(nextSource, selection),
          labelDraft: getDraftForSelection(nextSource, selection),
        };
        return $.set(nextModel).run(issueRender(nextModel, nextSource));
      }

      if (drag._tag === "CuratedEndpoint") {
        const nextSource =
          drag.snapNodeId === undefined
            ? $.model.source
            : reconnectCuratedEdge($.model.source, drag.edgeIndex, drag.end, drag.snapNodeId);
        if (nextSource === $.model.source) {
          return $.evolve({ activeDrag: { _tag: "None" } });
        }
        // Reconnecting can add one line above the edge (a kept node declaration), so the edge's line moves with it.
        const lineShift = nextSource.split(/\r?\n/).length - $.model.source.split(/\r?\n/).length;
        const nextModel: Model = {
          ...$.model,
          ...pushSourceChange($.model, nextSource),
          activeDrag: { _tag: "None" },
          syncedLine: $.model.syncedLine === undefined ? undefined : $.model.syncedLine + lineShift,
        };
        return $.set(nextModel).run(issueRender(nextModel, nextSource));
      }

      if (drag._tag === "Endpoint") {
        if (drag.snapActorId === undefined) {
          return $.evolve({ activeDrag: { _tag: "None" } });
        }
        const nextSource = retargetMessageEndpoint(
          $.model.source,
          drag.messageIndex,
          drag.end,
          drag.snapActorId,
        );
        if (nextSource === $.model.source) {
          return $.evolve({ activeDrag: { _tag: "None" } });
        }
        const selection: CanvasSelection = { _tag: "Message", messageIndex: drag.messageIndex };
        const nextModel: Model = {
          ...$.model,
          ...pushSourceChange($.model, nextSource),
          activeDrag: { _tag: "None" },
          selection,
          syncedLine: getSyncedLineForSelection(nextSource, selection),
          labelDraft: getDraftForSelection(nextSource, selection),
        };
        return $.set(nextModel).run(issueRender(nextModel, nextSource));
      }

      if (drag._tag === "Actor") {
        const nextSource = moveActorToIndex($.model.source, drag.actorId, drag.targetIndex);
        if (nextSource === $.model.source) {
          return $.evolve({ activeDrag: { _tag: "None" } });
        }
        const selection: CanvasSelection = { _tag: "Actor", actorId: drag.actorId };
        const nextModel: Model = {
          ...$.model,
          ...pushSourceChange($.model, nextSource),
          activeDrag: { _tag: "None" },
          selection,
          syncedLine: getSyncedLineForSelection(nextSource, selection),
          labelDraft: getDraftForSelection(nextSource, selection),
        };
        return $.set(nextModel).run(issueRender(nextModel, nextSource));
      }

      if (drag._tag === "Message") {
        const res = moveMessageToIndex($.model.source, drag.messageIndex, drag.targetMessageIndex);
        if (res.source === $.model.source) {
          return $.evolve({ activeDrag: { _tag: "None" } });
        }
        const selection: CanvasSelection = { _tag: "Message", messageIndex: res.newIndex };
        const nextModel: Model = {
          ...$.model,
          ...pushSourceChange($.model, res.source),
          activeDrag: { _tag: "None" },
          selection,
          syncedLine: getSyncedLineForSelection(res.source, selection),
          labelDraft: getDraftForSelection(res.source, selection),
        };
        return $.set(nextModel).run(issueRender(nextModel, res.source));
      }

      if (drag._tag === "Note") {
        const res = moveNoteToPosition(
          $.model.source,
          drag.noteIndex,
          drag.targetActorId,
          drag.afterMessageIndex,
        );
        const selection: CanvasSelection = { _tag: "Note", noteIndex: res.newNoteIndex };
        const nextModel: Model = {
          ...$.model,
          ...pushSourceChange($.model, res.source),
          activeDrag: { _tag: "None" },
          selection,
          syncedLine: getSyncedLineForSelection(res.source, selection),
          labelDraft: getDraftForSelection(res.source, selection),
        };
        return $.set(nextModel).run(issueRender(nextModel, res.source));
      }

      if (drag._tag === "BoxResize") {
        const touchesHoriz = drag.handle.includes("e") || drag.handle.includes("w");
        const touchesVert = drag.handle.includes("n") || drag.handle.includes("s");
        const prevBox =
          latestRenderedDiagram?.kind === "sequence"
            ? latestRenderedDiagram.layout.boxes[drag.boxIndex]
            : undefined;
        const prevMembers = prevBox?.participants ?? [];
        const membersChanged =
          touchesHoriz &&
          (drag.memberIds.length !== prevMembers.length ||
            drag.memberIds.some((id, i) => id !== prevMembers[i]));

        let nextSource = $.model.source;
        // 1. Always sync Mermaid `box ... end` participants when horizontal span crosses lifelines
        if (membersChanged) {
          nextSource = setBoxParticipants(nextSource, drag.boxIndex, drag.memberIds);
        }

        // 2. Persist vertical bounds (and safe horizontal bounds only when membership stayed identical)
        if (membersChanged) {
          if (touchesVert) {
            nextSource = setBoxBounds(nextSource, drag.boxIndex, {
              y: drag.y,
              height: drag.height,
            });
          } else {
            // Preserve existing vertical bounds if any, but drop stale horizontal x/w so Mermaid auto-fits cleanly
            const prevHadCustom = prevBox?.hasCustomBounds === true;
            nextSource = prevHadCustom && prevBox !== undefined
              ? setBoxBounds(nextSource, drag.boxIndex, {
                  y: prevBox.y,
                  height: prevBox.height,
                })
              : clearBoxBounds(nextSource, drag.boxIndex);
          }
        } else if (touchesVert && !touchesHoriz) {
          // Pure vertical resize: keep horizontal bounds auto-fit to Mermaid `box ... end`
          nextSource = setBoxBounds(nextSource, drag.boxIndex, {
            y: drag.y,
            height: drag.height,
          });
        } else {
          // Horizontal tweak within the exact same participant span (clamped by layout invariant)
          nextSource = setBoxBounds(nextSource, drag.boxIndex, {
            x: drag.x,
            y: drag.y,
            width: drag.width,
            height: drag.height,
          });
        }

        const selection: CanvasSelection = { _tag: "Box", boxIndex: drag.boxIndex };
        const nextModel: Model = {
          ...$.model,
          ...pushSourceChange($.model, nextSource),
          activeDrag: { _tag: "None" },
          selection,
          syncedLine: getSyncedLineForSelection(nextSource, selection),
          labelDraft: getDraftForSelection(nextSource, selection),
        };
        return $.set(nextModel).run(issueRender(nextModel, nextSource));
      }

      return $.evolve({ activeDrag: { _tag: "None" } });
    },

    TriggerExport: ($, { kind }) => {
      const ex = DIAGRAM_EXAMPLES.find((e) => e.id === $.model.activeExampleId);
      const baseName = ex?.id ?? "arc-diagram";
      return $.evolve({ popover: "none" }).run(
        ExportCommand.make({
          kind,
          source: $.model.source,
          activeExampleId: $.model.activeExampleId,
          theme: $.model.theme,
          polarity: $.model.polarity,
          mode: resolveEffectiveMode($.model.polarity, $.model.systemDark),
          dots: $.model.dots,
          showLegend: $.model.showLegend,
          baseName,
        }),
      );
    },

    CompletedExport: ($, { toast }) => $.evolve({ toast }).run(ToastTimerCommand.make()),

    ClearToast: ($) => $.evolve({ toast: undefined }),
  },

  subscriptions: ({ model }) => [
    HtmlSubscription.onMediaQuery("(max-width: 768px)", (matches) =>
      Message.ChangedMediaMobile({ matches }),
    ),
    HtmlSubscription.onMediaQuery("(min-width: 769px) and (max-width: 1024px)", (matches) =>
      Message.ChangedMediaTablet({ matches }),
    ),
    HtmlSubscription.onMediaQuery("(orientation: landscape)", () => Message.ChangedOrientation()),
    HtmlSubscription.onMediaQuery("(prefers-color-scheme: dark)", (dark) =>
      Message.ChangedSystemDark({ dark }),
    ),
    HtmlSubscription.onDocument(
      "keydown",
      (ev) => {
        const mod = ev.meta || ev.ctrl;
        if (mod && ev.key === "\\") return Message.ToggledSidebar();
        if (mod && ev.key.toLowerCase() === "z" && !ev.editable) {
          return ev.shift ? Message.Redo() : Message.Undo();
        }
        if (ev.key === "Escape") return Message.ClearSelection();
        if (ev.editable) return undefined;

        const view = VIEWS[Number(ev.key) - 1]?.[0];
        if (view !== undefined && !mod && !ev.alt) return Message.SetView({ view });
        if (model.view !== "edit") return undefined;

        const lower = ev.key.toLowerCase();
        if (lower === "v") return Message.SetTool({ tool: "select" });
        if (lower === "h") return Message.SetTool({ tool: "hand" });
        if (lower === "a" && model.renderedKind === "sequence") return Message.PlaceActor();
        if (lower === "a" && model.renderedKind === "flowchart") return Message.PlaceFlowNode();
        if (lower === "a" && model.renderedKind === "er") return Message.PlaceErEntity();
        if (
          lower === "c" &&
          (model.renderedKind === "sequence" ||
            model.renderedKind === "flowchart" ||
            model.renderedKind === "er")
        ) {
          return Message.SetTool({ tool: "arrow" });
        }
        if (lower === "f" && model.renderedKind === "sequence") {
          return Message.SetTool({ tool: "fragment" });
        }
        if (lower === "n" && model.renderedKind === "sequence") {
          return Message.SetTool({ tool: "note" });
        }
        if ((ev.key === "Backspace" || ev.key === "Delete") && model.selection._tag !== "None") {
          return Message.DeleteSelected();
        }
        if (ev.key === "0" && mod) return Message.ResetView();
        return undefined;
      },
      { preventDefault: true },
    ),
  ],

  view: (h, model) => {
    const effectiveMode = resolveEffectiveMode(model.polarity, model.systemDark);
    const activeTheme = resolveThemeSync(model.theme, effectiveMode);
    const cssVars = themeCssVars(model.theme, effectiveMode);
    const activeExample =
      DIAGRAM_EXAMPLES.find((e) => e.id === model.activeExampleId) ?? DEFAULT_EXAMPLE;
    const seqIndex = indexMermaidSequence(model.source);

    const renderDiagramContent = () => {
      const rendered = latestRenderedDiagram;
      if (rendered === undefined) {
        if (model.loadNotice === "failed") return undefined;
        const failed = model.parseError !== undefined && model.parseError !== LOAD_FAILED_TEXT;
        return h.div.class("floating-pill").children(failed ? "Check the Mermaid source" : "Rendering diagram...");
      }
      if (rendered.kind === "sequence") {
        return renderInteractiveSequenceCanvas(
          h,
          rendered.layout,
          activeTheme,
          {
            dots: model.dots,
            tool: model.tool,
            arrowOp: model.arrowOp,
            selection: model.selection,
            arrowDraft:
              model.arrowFromActorId !== undefined
                ? { fromActorId: model.arrowFromActorId, y: rendered.layout.lifelineTopY + 52 }
                : undefined,
            hoveredActorId: model.hoveredActorId,
            activeDrag: model.activeDrag as ActiveCanvasDrag,
          },
          {
            onSelectActor: (actorId) => Message.SelectActor({ actorId }),
            onSelectMessage: (messageIndex) => Message.SelectMessage({ messageIndex }),
            onSelectNote: (noteIndex) => Message.SelectNote({ noteIndex }),
            onSelectBox: (boxIndex) => Message.SelectBox({ boxIndex }),
            onSelectFragment: (fragmentIndex) => Message.SelectFragment({ fragmentIndex }),
            onClearSelection: () => Message.ClearSelection(),
            onArrowClickActor: (actorId) => Message.ArrowClickActor({ actorId }),
            onHoverActor: (actorId) => Message.HoverActor({ actorId }),
            onPlaceNoteOnActor: (actorId) => Message.PlaceNoteOnActor({ actorId }),
            onPlaceActor: () => Message.PlaceActor(),
            onPlaceFragment: () => Message.PlaceFragment({ operator: "alt" }),
          },
        );
      }
      const nodeDrag = model.activeDrag._tag === "CuratedNode" ? (model.activeDrag as CuratedNodeDrag) : undefined;
      if (rendered.kind === "flowchart") {
        const groupDrag = model.activeDrag._tag === "GroupResize" ? (model.activeDrag as GroupResizeDrag) : undefined;
        return renderInteractiveFlowchartCanvas(
          h,
          rendered.model,
          nodeDrag !== undefined
            ? previewFlowDrag(rendered, nodeDrag)
            : groupDrag !== undefined
              ? previewGroupResize(rendered, groupDrag).layout
              : rendered.layout,
          activeTheme,
          {
            dots: model.dots,
            tool: model.tool,
            selection: model.selection,
            connectFromNodeId: model.arrowFromActorId,
            hoveredNodeId: model.hoveredActorId,
            activeDrag: model.activeDrag as ActiveCanvasDrag,
            movableIds: curatedMovableIds(rendered),
            resizableIds: new Set(Object.keys(rendered.pinned.groups)),
            zoom: model.zoom,
            pinnedIds: new Set(Object.keys(rendered.pinned.pins)),
          },
          {
            onSelectNode: (nodeId) => Message.SelectFlowNode({ nodeId }),
            onSelectEdge: (edgeIndex) => Message.SelectFlowEdge({ edgeIndex }),
            onSelectCluster: (clusterId) => Message.SelectFlowCluster({ clusterId }),
            onClearSelection: () => Message.ClearSelection(),
            onConnectClickNode: (nodeId) => Message.ConnectClickFlowNode({ nodeId }),
            onHoverNode: (nodeId) => Message.HoverActor({ actorId: nodeId }),
          },
        );
      }
      if (rendered.kind === "er") {
        return renderInteractiveErCanvas(
          h,
          rendered.model,
          nodeDrag !== undefined ? previewErDrag(rendered, nodeDrag) : rendered.layout,
          activeTheme,
          {
            dots: model.dots,
            tool: model.tool,
            selection: model.selection,
            connectFromEntityId: model.tool === "arrow" ? model.arrowFromActorId : undefined,
            activeDrag: model.activeDrag as ActiveCanvasDrag,
            movableIds: curatedMovableIds(rendered),
            pinnedIds: new Set(Object.keys(rendered.pinned.pins)),
          },
          {
            onSelectEntity: (entityId) => Message.SelectErEntity({ entityId }),
            onSelectRelationship: (relationshipIndex) =>
              Message.SelectErRelationship({ relationshipIndex }),
            onSelectField: (entityId, fieldIndex) => Message.SelectErField({ entityId, fieldIndex }),
            onConnectClickEntity: (entityId) => Message.ConnectClickErEntity({ entityId }),
            onClearSelection: () => Message.ClearSelection(),
          },
        );
      }
      return h.div
        .class("fallback-svg-host")
        .onMount(MountFallbackSvg({ svg: rendered.svg }));
    };

    const renderCodeEditorSurface = () => {
      const lines = model.source.split(/\r?\n/);
      return h.div.class("code-editor-wrap").children(
        h.div.class("code-editor-inner").children(
          h.div
            .class("code-backdrop")
            .attr("aria-hidden", "true")
            .children(
              ...lines.map((line, i) =>
                renderHighlightedLine(h, line, i + 1, model.syncedLine === i + 1),
              ),
            ),
          h.textarea
            .class("code-textarea")
            .attrs({
              spellcheck: "false",
              autocapitalize: "off",
              autocomplete: "off",
              autocorrect: "off",
              "aria-label": "Mermaid diagram source",
            })
            .value(model.source)
            .on("input", ({ value, selectionStart }) =>
              Message.EditedSource({ value, selectionStart }),
            )
            .on("selectionchange", ({ selectionStart }) =>
              // An edit on the canvas changes this text too, which moves the caret to its end. Only
              // a caret the user has moved says what they are looking at.
              document.activeElement?.classList.contains("code-textarea") === true
                ? Message.ChangedCaret({ selectionStart })
                : undefined,
            ),
        ),
      );
    };

    const renderDraftInput = (label: string, placeholder?: string, code = false) =>
      h.input
        .class("inline-label-input", code && "is-code")
        .attr("aria-label", label)
        .attr("placeholder", placeholder)
        .value(model.labelDraft)
        .on("input", ({ value }) => Message.ChangedLabelDraft({ value }))
        .on("blur", Message.CommitLabelDraft())
        .on("keydown", ({ key }) => (key === "Enter" ? Message.CommitLabelDraft() : undefined), {
          preventDefault: true,
        });

    const renderDeleteButton = (label: string) =>
      h.button
        .class("icon-btn is-danger")
        .attr("title", label)
        .attr("aria-label", label)
        .on("click", Message.DeleteSelected())
        .children(Icons.TrashIcon(h));

    /** Shown for a node or entity the user has placed by hand: one press hands it back to the automatic layout. */
    const renderUnpinButton = () =>
      h.button
        .class("icon-btn is-active")
        .attr("title", "Pinned here. Unpin to place it automatically")
        .attr("aria-label", "Unpin")
        .attr("aria-pressed", "true")
        .on("click", Message.UnpinSelected())
        .children(Icons.PinIcon(h));

    /** Only there when something is pinned: clears every pin, so the whole diagram is laid out automatically again. */
    const renderRelayoutButton = (withLabel: boolean) =>
      model.renderedKind !== "fallback" && model.renderedKind !== "sequence" && hasCuratedPins(model.source)
        ? h.button
            .class("icon-btn")
            .attr("title", "Re-layout: clear every pinned position and group size")
            .attr("aria-label", "Re-layout")
            .on("click", Message.RelayoutDiagram())
            .children(Icons.AutoLayoutIcon(h), withLabel ? "Re-layout" : undefined)
        : undefined;

    const renderLoadNotice = () =>
      model.loadNotice === "none"
        ? undefined
        : h.div
            .class("load-notice")
            .attr("role", "alert")
            .children(
              h.span.children(
                model.loadNotice === "slow"
                  ? LOAD_SLOW
                  : model.loadNotice === "reloading"
                    ? "Reloading…"
                    : LOAD_FAILED,
              ),
              model.loadNotice === "reloading"
                ? undefined
                : h.button.class("icon-btn is-accent").on("click", Message.ReloadPage()).children("Reload"),
            );

    const renderSelectionInspector = () => {
      const sel = model.selection;
      if (!model.renderedInteractive || sel._tag === "None") return undefined;

      if (sel._tag === "Message") {
        const msg = seqIndex.messages.find((m) => m.index === sel.messageIndex);
        if (msg === undefined) return undefined;
        const isFocal = seqIndex.focalMessages.includes(msg.index);
        const isActivated = msg.activationModifier === "+";
        return h.div.class("floating-pill sub-pill").children(
          h.input
            .class("inline-label-input")
            .attr("aria-label", "Message label")
            .value(model.labelDraft)
            .on("input", ({ value }) => Message.ChangedLabelDraft({ value }))
            .on("blur", Message.CommitLabelDraft())
            .on(
              "keydown",
              ({ key }) => (key === "Enter" ? Message.CommitLabelDraft() : undefined),
              { preventDefault: true },
            ),
          h.span.class("pill-sep"),
          ...SEQUENCE_ARROW_OPS.map((item) =>
            h.button
              .class("icon-btn arrow-op-btn", msg.arrow === item.op && "is-active")
              .attr("title", item.label)
              .on("click", Message.MutateArrowOp({ op: item.op }))
              .children(item.op),
          ),
          h.span.class("pill-sep"),
          h.button
            .class("icon-btn", isActivated && "is-active")
            .attr("title", "Toggle activation (+)")
            .on("click", Message.ToggleActivation())
            .children(Icons.ZapIcon(h)),
          h.button
            .class("icon-btn", isFocal && "is-active")
            .attr("title", "Toggle focal highlight")
            .on("click", Message.ToggleFocal())
            .children(Icons.SparklesIcon(h)),
          h.button
            .class("icon-btn")
            .attr("title", "Reverse direction")
            .on("click", Message.ReverseMessage())
            .children(Icons.ReverseIcon(h)),
          h.button
            .class("icon-btn")
            .attr("title", "Move up")
            .on("click", Message.ReorderSelected({ direction: -1 }))
            .children(Icons.ChevronUpIcon(h)),
          h.button
            .class("icon-btn")
            .attr("title", "Move down")
            .on("click", Message.ReorderSelected({ direction: 1 }))
            .children(Icons.ChevronDownIcon(h)),
          h.button
            .class("icon-btn is-danger")
            .attr("title", "Delete message")
            .on("click", Message.DeleteSelected())
            .children(Icons.TrashIcon(h)),
        );
      }

      if (sel._tag === "Actor") {
        const actorId = sel.actorId;
        const currentRole: ActorRole =
          latestRenderedDiagram?.kind === "sequence"
            ? (latestRenderedDiagram.model.actors.find((a) => a.id === actorId)?.role ?? "backend")
            : "backend";
        return h.div.class("floating-pill sub-pill").children(
          h.input
            .class("inline-label-input")
            .attr("aria-label", "Participant label")
            .value(model.labelDraft)
            .on("input", ({ value }) => Message.ChangedLabelDraft({ value }))
            .on("blur", Message.CommitLabelDraft())
            .on(
              "keydown",
              ({ key }) => (key === "Enter" ? Message.CommitLabelDraft() : undefined),
              { preventDefault: true },
            ),
          h.span.class("pill-sep"),
          h.select
            .class("role-select")
            .attr("aria-label", "Participant role")
            .value(currentRole)
            .on("change", ({ value }) =>
              Message.SetSelectedActorRole({ role: value as ActorRole }),
            )
            .children(
              ...ACTOR_ROLES.map((r) =>
                h.option.attr("value", r).selected(r === currentRole).children(r),
              ),
            ),
          h.button
            .class("icon-btn")
            .attr("title", "Move left")
            .on("click", Message.ReorderSelected({ direction: -1 }))
            .children(Icons.ChevronLeftIcon(h)),
          h.button
            .class("icon-btn")
            .attr("title", "Move right")
            .on("click", Message.ReorderSelected({ direction: 1 }))
            .children(Icons.ChevronRightIcon(h)),
          h.button
            .class("icon-btn is-danger")
            .attr("title", "Delete participant")
            .on("click", Message.DeleteSelected())
            .children(Icons.TrashIcon(h)),
        );
      }

      if (sel._tag === "Note") {
        return h.div.class("floating-pill sub-pill").children(
          h.input
            .class("inline-label-input")
            .attr("aria-label", "Note text")
            .value(model.labelDraft)
            .on("input", ({ value }) => Message.ChangedLabelDraft({ value }))
            .on("blur", Message.CommitLabelDraft())
            .on(
              "keydown",
              ({ key }) => (key === "Enter" ? Message.CommitLabelDraft() : undefined),
              { preventDefault: true },
            ),
          h.span.class("pill-sep"),
          h.button
            .class("icon-btn")
            .attr("title", "Move note up")
            .attr("aria-label", "Move note up")
            .on("click", Message.ReorderSelected({ direction: -1 }))
            .children(Icons.ChevronUpIcon(h)),
          h.button
            .class("icon-btn")
            .attr("title", "Move note down")
            .attr("aria-label", "Move note down")
            .on("click", Message.ReorderSelected({ direction: 1 }))
            .children(Icons.ChevronDownIcon(h)),
          h.button
            .class("icon-btn")
            .attr("title", "Move note to previous actor")
            .attr("aria-label", "Move note left")
            .on("click", Message.MoveNoteHorizontal({ direction: -1 }))
            .children(Icons.ChevronLeftIcon(h)),
          h.button
            .class("icon-btn")
            .attr("title", "Move note to next actor")
            .attr("aria-label", "Move note right")
            .on("click", Message.MoveNoteHorizontal({ direction: 1 }))
            .children(Icons.ChevronRightIcon(h)),
          h.button
            .class("icon-btn is-danger")
            .attr("title", "Delete note")
            .attr("aria-label", "Delete note")
            .on("click", Message.DeleteSelected())
            .children(Icons.TrashIcon(h)),
        );
      }

      if (sel._tag === "Box") {
        const boxLayout =
          latestRenderedDiagram?.kind === "sequence"
            ? latestRenderedDiagram.layout.boxes[sel.boxIndex]
            : undefined;
        return h.div.class("floating-pill sub-pill").children(
          h.span.class("type-badge").children("BOX"),
          h.input
            .class("inline-label-input")
            .attr("aria-label", "Box label")
            .value(model.labelDraft)
            .on("input", ({ value }) => Message.ChangedLabelDraft({ value }))
            .on("blur", Message.CommitLabelDraft())
            .on(
              "keydown",
              ({ key }) => (key === "Enter" ? Message.CommitLabelDraft() : undefined),
              { preventDefault: true },
            ),
          boxLayout?.hasCustomBounds === true
            ? h.button
                .class("icon-btn")
                .attr("title", "Reset box size to auto-fit")
                .on("click", Message.ResetBoxBounds())
                .children("Reset size")
            : undefined,
          h.button
            .class("icon-btn is-danger")
            .attr("title", "Ungroup box")
            .attr("aria-label", "Ungroup box")
            .on("click", Message.DeleteSelected())
            .children(Icons.TrashIcon(h)),
        );
      }

      if (sel._tag === "Fragment") {
        const frag = seqIndex.fragments.find((f) => f.fragmentIndex === sel.fragmentIndex);
        const op = frag?.operator ?? "loop";
        return h.div.class("floating-pill sub-pill").children(
          ...(["alt", "opt", "loop"] as const).map((item) =>
            h.button
              .class("icon-btn arrow-op-btn", op === item && "is-active")
              .on("click", Message.SetSelectedFragmentOperator({ operator: item }))
              .children(item),
          ),
          h.span.class("pill-sep"),
          h.input
            .class("inline-label-input")
            .attr("aria-label", "Block label")
            .value(model.labelDraft)
            .on("input", ({ value }) => Message.ChangedLabelDraft({ value }))
            .on("blur", Message.CommitLabelDraft())
            .on(
              "keydown",
              ({ key }) => (key === "Enter" ? Message.CommitLabelDraft() : undefined),
              { preventDefault: true },
            ),
          h.button
            .class("icon-btn is-danger")
            .attr("title", "Remove block wrapper")
            .attr("aria-label", "Remove block wrapper")
            .on("click", Message.DeleteSelected())
            .children(Icons.TrashIcon(h)),
        );
      }

      if (sel._tag === "FlowNode" && latestRenderedDiagram?.kind === "flowchart") {
        const fModel = latestRenderedDiagram.model;
        const node = fModel.nodes.find((n) => n.id === sel.nodeId);
        if (node === undefined) return undefined;
        const isSpecial =
          node.shape === "start" ||
          node.shape === "end" ||
          node.shape === "bar" ||
          node.shape === "note";
        const isFocal = node.role === "focal";
        return h.div.class("floating-pill sub-pill").children(
          h.span.class("type-badge").children(fModel.kind === "state" ? "STATE" : "NODE"),
          !isSpecial
            ? h.input
                .class("inline-label-input")
                .attr("aria-label", fModel.kind === "state" ? "State label" : "Node label")
                .value(model.labelDraft)
                .on("input", ({ value }) => Message.ChangedLabelDraft({ value }))
                .on("blur", Message.CommitLabelDraft())
                .on(
                  "keydown",
                  ({ key }) => (key === "Enter" ? Message.CommitLabelDraft() : undefined),
                  { preventDefault: true },
                )
            : h.span.class("hint-banner").children(node.shape.toUpperCase()),
          !isSpecial ? h.span.class("pill-sep") : undefined,
          !isSpecial
            ? h.select
                .class("role-select")
                .attr("aria-label", "Node role")
                .value(node.role)
                .on("change", ({ value }) =>
                  Message.SetSelectedCuratedRole({ role: value as ActorRole }),
                )
                .children(
                  ...ACTOR_ROLES.map((r) =>
                    h.option.attr("value", r).selected(r === node.role).children(r),
                  ),
                )
            : undefined,
          !isSpecial && fModel.kind === "flowchart"
            ? h.select
                .class("role-select")
                .attr("aria-label", "Node shape")
                .value(node.shape)
                .on("change", ({ value }) =>
                  Message.SetSelectedFlowNodeShape({ shape: value as FlowEditableShape }),
                )
                .children(
                  ...FLOW_SHAPES.map((item) =>
                    h.option
                      .attr("value", item.shape)
                      .selected(item.shape === node.shape)
                      .children(item.label),
                  ),
                )
            : undefined,
          !isSpecial
            ? h.button
                .class("icon-btn", isFocal && "is-active")
                .attr("title", "Toggle focal highlight")
                .on("click", Message.ToggleSelectedCuratedFocal())
                .children(Icons.SparklesIcon(h))
            : undefined,
          !isSpecial && fModel.kind === "flowchart"
            ? h.select
                .class("role-select")
                .attr("aria-label", "Group")
                .value(node.cluster ?? "")
                .on("change", ({ value }) =>
                  Message.MoveSelectedFlowNodeToGroup({
                    target: value === "" ? undefined : value,
                  }),
                )
                .children(
                  h.option.attr("value", "").selected(node.cluster === undefined).children("No group"),
                  ...fModel.clusters.map((c) =>
                    h.option
                      .attr("value", c.id)
                      .selected(c.id === node.cluster)
                      .children(c.title.length > 0 ? c.title : c.id),
                  ),
                  h.option.attr("value", "new").children("New group…"),
                )
            : undefined,
          latestRenderedDiagram.pinned.pins[node.id] !== undefined ? renderUnpinButton() : undefined,
          renderDeleteButton(
            node.shape === "note"
              ? "Delete note"
              : fModel.kind === "state"
                ? "Delete state"
                : "Delete node",
          ),
        );
      }

      if (sel._tag === "FlowCluster" && latestRenderedDiagram?.kind === "flowchart") {
        const fModel = latestRenderedDiagram.model;
        if (!fModel.clusters.some((c) => c.id === sel.clusterId)) return undefined;
        return h.div.class("floating-pill sub-pill").children(
          h.span.class("type-badge").children(fModel.kind === "state" ? "COMPOSITE" : "GROUP"),
          renderDraftInput(fModel.kind === "state" ? "Composite state name" : "Group title"),
          latestRenderedDiagram.pinned.pads[sel.clusterId] !== undefined
            ? h.button
                .class("icon-btn")
                .attr("title", "Fit to contents")
                .attr("aria-label", "Fit to contents")
                .on("click", Message.FitSelectedGroup())
                .children(Icons.ShrinkIcon(h))
            : undefined,
          fModel.kind === "flowchart" ? renderDeleteButton("Ungroup (keeps the nodes)") : undefined,
        );
      }

      if (sel._tag === "FlowEdge" && latestRenderedDiagram?.kind === "flowchart") {
        const fModel = latestRenderedDiagram.model;
        const edge = fModel.edges.find((e) => e.index === sel.edgeIndex && e.note === undefined);
        if (edge === undefined) return undefined;
        const currentStyle =
          edge.stroke === "dotted"
            ? "-.->"
            : edge.stroke === "thick"
              ? "==>"
              : edge.headEnd === "none"
                ? "---"
                : edge.headStart === "arrow" && edge.headEnd === "arrow"
                  ? "<-->"
                  : "-->";
        return h.div.class("floating-pill sub-pill").children(
          h.input
            .class("inline-label-input")
            .attr("aria-label", "Edge label")
            .attr("placeholder", "Edge label...")
            .value(model.labelDraft)
            .on("input", ({ value }) => Message.ChangedLabelDraft({ value }))
            .on("blur", Message.CommitLabelDraft())
            .on(
              "keydown",
              ({ key }) => (key === "Enter" ? Message.CommitLabelDraft() : undefined),
              { preventDefault: true },
            ),
          fModel.kind === "flowchart" ? h.span.class("pill-sep") : undefined,
          ...(fModel.kind === "flowchart"
            ? FLOW_EDGE_STYLES.map((item) =>
                h.button
                  .class("icon-btn arrow-op-btn", currentStyle === item.style && "is-active")
                  .attr("title", item.label)
                  .on("click", Message.SetSelectedFlowEdgeStyle({ style: item.style }))
                  .children(item.style),
              )
            : []),
          h.span.class("pill-sep"),
          h.button
            .class("icon-btn", edge.focal && "is-active")
            .attr("title", "Toggle focal highlight")
            .on("click", Message.ToggleSelectedCuratedFocal())
            .children(Icons.SparklesIcon(h)),
          h.button
            .class("icon-btn")
            .attr("title", "Reverse direction")
            .on("click", Message.ReverseMessage())
            .children(Icons.ReverseIcon(h)),
          h.button
            .class("icon-btn is-danger")
            .attr("title", "Delete edge")
            .attr("aria-label", "Delete edge")
            .on("click", Message.DeleteSelected())
            .children(Icons.TrashIcon(h)),
        );
      }

      if (sel._tag === "ErEntity" && latestRenderedDiagram?.kind === "er") {
        const entity = latestRenderedDiagram.model.entities.find((e) => e.id === sel.entityId);
        if (entity === undefined) return undefined;
        const isFocal = entity.role === "focal";
        return h.div.class("floating-pill sub-pill").children(
          h.span.class("type-badge").children(entity.join ? "JOIN" : "ENTITY"),
          renderDraftInput("Entity name"),
          h.span.class("pill-sep"),
          h.select
            .class("role-select")
            .attr("aria-label", "Entity role")
            .value(entity.role)
            .on("change", ({ value }) =>
              Message.SetSelectedCuratedRole({ role: value as ActorRole }),
            )
            .children(
              ...ACTOR_ROLES.map((r) =>
                h.option.attr("value", r).selected(r === entity.role).children(r),
              ),
            ),
          h.button
            .class("icon-btn", isFocal && "is-active")
            .attr("title", "Toggle focal entity")
            .on("click", Message.ToggleSelectedCuratedFocal())
            .children(Icons.SparklesIcon(h)),
          h.button
            .class("icon-btn")
            .attr("title", "Add a field")
            .on("click", Message.AddErField())
            .children(Icons.PlusIcon(h), "Field"),
          latestRenderedDiagram.pinned.pins[entity.id] !== undefined ? renderUnpinButton() : undefined,
          renderDeleteButton("Delete entity"),
        );
      }

      if (sel._tag === "ErField" && latestRenderedDiagram?.kind === "er") {
        const entity = latestRenderedDiagram.model.entities.find((e) => e.id === sel.entityId);
        if (entity === undefined || entity.fields[sel.fieldIndex] === undefined) return undefined;
        return h.div.class("floating-pill sub-pill").children(
          h.span.class("type-badge").children("FIELD"),
          renderDraftInput("Field: type, name, then keys", "type name PK", true),
          h.button
            .class("icon-btn")
            .attr("title", "Add a field")
            .on("click", Message.AddErField())
            .children(Icons.PlusIcon(h), "Field"),
          renderDeleteButton("Delete field"),
        );
      }

      if (sel._tag === "ErRelationship" && latestRenderedDiagram?.kind === "er") {
        const rel = latestRenderedDiagram.model.relationships.find(
          (r) => r.index === sel.relationshipIndex,
        );
        if (rel === undefined) return undefined;
        return h.div.class("floating-pill sub-pill").children(
          h.span.class("type-badge").children("RELATION"),
          h.input
            .class("inline-label-input")
            .attr("aria-label", "Relationship label")
            .attr("placeholder", "Relationship label...")
            .value(model.labelDraft)
            .on("input", ({ value }) => Message.ChangedLabelDraft({ value }))
            .on("blur", Message.CommitLabelDraft())
            .on(
              "keydown",
              ({ key }) => (key === "Enter" ? Message.CommitLabelDraft() : undefined),
              { preventDefault: true },
            ),
          h.span.class("pill-sep"),
          h.button
            .class("icon-btn", rel.focal && "is-active")
            .attr("title", "Toggle focal relationship")
            .on("click", Message.ToggleSelectedCuratedFocal())
            .children(Icons.SparklesIcon(h)),
          h.span.class("pill-sep"),
          ...(["from", "to"] as const).map((end) =>
            h.select
              .class("role-select")
              .attr("aria-label", `How many ${rel[end].entity}`)
              .value(rel[end].cardinality)
              .on("change", ({ value }) =>
                Message.SetSelectedErCardinality({ end, cardinality: value as ErCardinality }),
              )
              .children(
                ...ER_CARDINALITIES.map((item) =>
                  h.option
                    .attr("value", item.value)
                    .selected(item.value === rel[end].cardinality)
                    .children(`${item.label} ${rel[end].entity}`),
                ),
              ),
          ),
          h.button
            .class("icon-btn arrow-op-btn", !rel.identifying && "is-active")
            .attr("title", "Dashed line: the two can exist without each other")
            .attr("aria-label", "Non-identifying relationship")
            .attr("aria-pressed", rel.identifying ? "false" : "true")
            .on("click", Message.ToggleSelectedErIdentifying())
            .children(".."),
          renderDeleteButton("Delete relationship"),
        );
      }

      return undefined;
    };

    const renderToolSubBar = () => {
      if (!model.renderedInteractive) return undefined;
      if (model.tool === "arrow") {
        const isFlow = model.renderedKind === "flowchart";
        const isState =
          latestRenderedDiagram?.kind === "flowchart" &&
          latestRenderedDiagram.model.kind === "state";
        const isEr = model.renderedKind === "er";
        const unit = isEr ? "entity" : isState ? "state" : isFlow ? "node" : "actor";
        const hintText =
          model.arrowFromActorId === undefined
            ? model.isMobile
              ? `Tap source ${unit}`
              : `Click source ${unit}`
            : `From ${model.arrowFromActorId} -> ${model.isMobile ? "tap target" : "click target"}`;
        if (isEr) return h.div.class("floating-pill hint-banner").children(hintText);
        if (isFlow) {
          if (isState) {
            return h.div.class("floating-pill hint-banner").children(hintText);
          }
          if (model.isMobile) {
            return h.div.class("sub-stack").children(
              h.div.class("floating-pill hint-banner").children(hintText),
              h.div.class("floating-pill sub-pill").children(
                ...FLOW_EDGE_STYLES.map((item) =>
                  h.button
                    .class("icon-btn arrow-op-btn", model.flowEdgeStyle === item.style && "is-active")
                    .attr("title", item.label)
                    .on("click", Message.SetFlowEdgeStyle({ style: item.style }))
                    .children(item.style),
                ),
              ),
            );
          }
          return h.div.class("floating-pill sub-pill").children(
            ...FLOW_EDGE_STYLES.map((item) =>
              h.button
                .class("icon-btn arrow-op-btn", model.flowEdgeStyle === item.style && "is-active")
                .attr("title", item.label)
                .on("click", Message.SetFlowEdgeStyle({ style: item.style }))
                .children(`${item.label} ${item.style}`),
            ),
            h.span.class("pill-sep"),
            h.span.class("hint-banner").children(hintText),
          );
        }
        if (model.isMobile) {
          return h.div.class("sub-stack").children(
            h.div.class("floating-pill hint-banner").children(hintText),
            h.div.class("floating-pill sub-pill").children(
              ...SEQUENCE_ARROW_OPS.map((item) =>
                h.button
                  .class("icon-btn arrow-op-btn", model.arrowOp === item.op && "is-active")
                  .attr("title", item.label)
                  .on("click", Message.SetArrowOp({ op: item.op }))
                  .children(item.op),
              ),
            ),
          );
        }
        return h.div.class("floating-pill sub-pill").children(
          ...SEQUENCE_ARROW_OPS.map((item) =>
            h.button
              .class("icon-btn arrow-op-btn", model.arrowOp === item.op && "is-active")
              .attr("title", item.label)
              .on("click", Message.SetArrowOp({ op: item.op }))
              .children(`${item.shortLabel} ${item.op}`),
          ),
          h.span.class("pill-sep"),
          h.span.class("hint-banner").children(hintText),
        );
      }
      if (model.tool === "fragment") {
        return h.div.class("floating-pill sub-pill").children(
          h.button
            .class("icon-btn")
            .on("click", Message.PlaceFragment({ operator: "alt" }))
            .children("+ alt / else"),
          h.button
            .class("icon-btn")
            .on("click", Message.PlaceFragment({ operator: "opt" }))
            .children("+ opt"),
          h.button
            .class("icon-btn")
            .on("click", Message.PlaceFragment({ operator: "loop" }))
            .children("+ loop"),
          h.span.class("pill-sep"),
          h.button
            .class("icon-btn")
            .on("click", Message.PlaceBox())
            .children("+ box"),
        );
      }
      if (model.tool === "note") {
        return h.div
          .class("floating-pill hint-banner")
          .children("Click any actor card or lifeline to place a Note");
      }
      return renderSelectionInspector();
    };

    const renderPopovers = () => {
      if (model.popover === "none") return undefined;

      const q = model.exampleFilter.trim().toLowerCase();
      const filteredExamples = DIAGRAM_EXAMPLES.filter(
        (ex) =>
          q.length === 0 ||
          ex.name.toLowerCase().includes(q) ||
          ex.typeLabel.toLowerCase().includes(q) ||
          ex.description.toLowerCase().includes(q),
      );

      return h.div.children(
        h.div
          .class("popover-backdrop")
          .on("click", Message.SetPopover({ popover: "none" })),

        model.popover === "examples"
          ? h.div.class("popover-card popover-examples").children(
              h.div
                .class("popover-title")
                .children(
                  h.span.children(`Diagram Examples (${DIAGRAM_EXAMPLES.length})`),
                  h.button
                    .class("icon-btn")
                    .on("click", Message.SetPopover({ popover: "none" }))
                    .children(Icons.XIcon(h)),
                ),
              h.input
                .class("example-search")
                .attrs({
                  type: "search",
                  placeholder: "Filter by type (Sequence, ER, State, Gantt...)",
                })
                .value(model.exampleFilter)
                .on("input", ({ value }) => Message.ChangedExampleFilter({ value })),
              h.div.class("example-list").children(
                ...filteredExamples.map((ex) =>
                  h.button
                    .class("example-item", ex.id === model.activeExampleId && "is-selected")
                    .on("click", Message.SelectedExample({ id: ex.id }))
                    .children(
                      h.div.children(
                        h.div.class("example-item-title").children(ex.name),
                        h.div.class("example-item-desc").children(ex.description),
                      ),
                      h.span
                        .class("type-badge", !ex.curated && "is-fallback")
                        .children(ex.typeLabel),
                    ),
                ),
              ),
            )
          : undefined,

        model.popover === "theme"
          ? h.div.class("popover-card popover-top-right").children(
              h.div
                .class("popover-title")
                .children(
                  h.span.children("Theme & Appearance"),
                  h.button
                    .class("icon-btn")
                    .on("click", Message.SetPopover({ popover: "none" }))
                    .children(Icons.XIcon(h)),
                ),
              h.div.class("theme-grid").children(
                ...THEME_NAMES.map((name) =>
                  h.button
                    .class("theme-swatch-btn", model.theme === name && "is-active")
                    .on("click", Message.SetTheme({ theme: name }))
                    .children(
                      h.span
                        .class("theme-swatch-dot")
                        .style({ background: THEME_SWATCH_COLOR[name] }),
                      h.span.children(name),
                    ),
                ),
              ),
              h.div.class("mode-seg").children(
                h.button
                  .class("mode-seg-btn", model.polarity === "dark" && "is-active")
                  .on("click", Message.SetPolarity({ polarity: "dark" }))
                  .children(Icons.MoonIcon(h), "Dark"),
                h.button
                  .class("mode-seg-btn", model.polarity === "light" && "is-active")
                  .on("click", Message.SetPolarity({ polarity: "light" }))
                  .children(Icons.SunIcon(h), "Light"),
                h.button
                  .class("mode-seg-btn", model.polarity === "auto" && "is-active")
                  .on("click", Message.SetPolarity({ polarity: "auto" }))
                  .children(Icons.MonitorIcon(h), "Auto"),
              ),
              h.div.class("menu-list").children(
                h.button
                  .class("menu-item")
                  .on("click", Message.ToggledDots())
                  .children(
                    h.span
                      .style({ display: "inline-flex", alignItems: "center", gap: "8px" })
                      .children(Icons.GridIcon(h), "Dot grid"),
                    h.span.class("menu-item-meta").children(model.dots ? "On" : "Off"),
                  ),
                h.button
                  .class("menu-item")
                  .on("click", Message.ToggledLegend())
                  .children(
                    h.span
                      .style({ display: "inline-flex", alignItems: "center", gap: "8px" })
                      .children(Icons.ShapesIcon(h), "Legend footer"),
                    h.span.class("menu-item-meta").children(model.showLegend ? "On" : "Off"),
                  ),
              ),
            )
          : undefined,

        model.popover === "share"
          ? SharePanel(h, {
              props: {
                source: model.source,
                theme: model.theme,
                polarity: model.polarity,
                dots: model.dots,
                showLegend: model.showLegend,
                exampleId: model.activeExampleId,
                linkId: model.linkId,
              },
              onEmit: {
                Said: ({ text }) => Message.Said({ text }),
                LinkChanged: ({ id }) => Message.ChangedLink({ id }),
                Closed: () => Message.SetPopover({ popover: "none" }),
              },
            })
          : undefined,

        model.popover === "export"
          ? h.div.class("popover-card popover-top-right").children(
              h.div
                .class("popover-title")
                .children(
                  h.span.children("Export Diagram"),
                  h.button
                    .class("icon-btn")
                    .on("click", Message.SetPopover({ popover: "none" }))
                    .children(Icons.XIcon(h)),
                ),
              h.div.class("menu-list").children(
                h.button
                  .class("menu-item")
                  .on("click", Message.TriggerExport({ kind: "copy-svg" }))
                  .children(
                    h.span
                      .style({ display: "inline-flex", alignItems: "center", gap: "8px" })
                      .children(Icons.CopyIcon(h), "Copy SVG"),
                    h.span.class("menu-item-meta").children("clipboard"),
                  ),
                h.button
                  .class("menu-item")
                  .on("click", Message.TriggerExport({ kind: "svg" }))
                  .children(
                    h.span.children("Download SVG"),
                    h.span.class("menu-item-meta").children(".svg"),
                  ),
                h.button
                  .class("menu-item")
                  .on("click", Message.TriggerExport({ kind: "svg-auto" }))
                  .children(
                    h.span.children("Adaptive SVG (Dark/Light)"),
                    h.span.class("menu-item-meta").children(".auto.svg"),
                  ),
                h.button
                  .class("menu-item")
                  .on("click", Message.TriggerExport({ kind: "drawio" }))
                  .children(
                    h.span.children("Editable draw.io SVG"),
                    h.span.class("menu-item-meta").children(".drawio.svg"),
                  ),
                h.button
                  .class("menu-item")
                  .on("click", Message.TriggerExport({ kind: "png" }))
                  .children(
                    h.span.children("Retina PNG (2x)"),
                    h.span.class("menu-item-meta").children(".png"),
                  ),
                h.button
                  .class("menu-item")
                  .on("click", Message.TriggerExport({ kind: "html" }))
                  .children(
                    h.span.children("Standalone HTML"),
                    h.span.class("menu-item-meta").children(".html"),
                  ),
                h.button
                  .class("menu-item")
                  .on("click", Message.TriggerExport({ kind: "mmd" }))
                  .children(
                    h.span.children("Mermaid source"),
                    h.span.class("menu-item-meta").children(".mmd"),
                  ),
              ),
            )
          : undefined,
      );
    };

    const renderViewSwitch = () =>
      h.nav
        .class("seg view-switch")
        .attr("aria-label", "View")
        .children(
          ...VIEWS.map(([view, name], i) =>
            h.button
              .attrs({ type: "button", "aria-pressed": `${model.view === view}`, title: `${name} (${i + 1})` })
              .on("click", Message.SetView({ view }))
              .children(name),
          ),
        );

    /** Walk, Compare or Text, in place of the editing canvas. */
    const renderOtherView = (view: Exclude<Model["view"], "edit">) =>
      DiagramViews(h, {
        props: { view, source: model.source, baseline: model.baseline, theme: model.theme, mode: effectiveMode },
        onEmit: {
          Said: ({ text }) => Message.Said({ text }),
          ComparedFromHere: () => Message.ComparedFromHere(),
        },
      });

    const openDroppedFile = OpenDroppedFile().pipe(
      Mount.map((file) =>
        file._tag === "Opened"
          ? Message.OpenedFile({ name: file.name, source: file.source })
          : Message.Said({ text: `There’s no Mermaid source in ${file.name}` }),
      ),
    );

    /* ========================================================================
     * MOBILE LAYOUT (<= 768px): STRICTLY SINGLE-VIEW (DIAGRAM OR MERMAID)
     * ======================================================================== */
    if (model.isMobile) {
      const showsPane = (pane: Model["mobilePane"]): boolean => model.view === "edit" && model.mobilePane === pane;
      return h.div
        .class("arc-app")
        .style(cssVars)
        .onMount(SyncBrowserChrome({ color: browserChromeColor(cssVars["--ui-sheet"]!, model.popover !== "none") }))
        .children(
        h.div.class("mobile-shell").children(
          h.header.class("mobile-header").children(
            h.div
              .class("mobile-seg")
              .attr("role", "tablist")
              .children(
                h.button
                  .class("mobile-seg-btn", showsPane("diagram") && "is-active")
                  .attrs({ role: "tab", "aria-selected": `${showsPane("diagram")}` })
                  .on("click", Message.SetMobilePane({ pane: "diagram" }))
                  .children(Icons.ShapesIcon(h), "Diagram"),
                h.button
                  .class("mobile-seg-btn", showsPane("mermaid") && "is-active")
                  .attrs({ role: "tab", "aria-selected": `${showsPane("mermaid")}` })
                  .on("click", Message.SetMobilePane({ pane: "mermaid" }))
                  .children(Icons.CodeIcon(h), "Mermaid"),
              ),
            h.div.class("mobile-header-actions").children(
              h.button
                .class("mobile-icon-btn")
                .attr("aria-label", "Examples")
                .on("click", Message.SetPopover({ popover: "examples" }))
                .children(Icons.BookOpenIcon(h)),
              h.button
                .class("mobile-icon-btn")
                .attr("aria-label", "Theme")
                .on("click", Message.SetPopover({ popover: "theme" }))
                .children(Icons.PaletteIcon(h)),
              h.button
                .class("mobile-icon-btn")
                .attr("aria-label", "Export")
                .on("click", Message.SetPopover({ popover: "export" }))
                .children(Icons.DownloadIcon(h)),
            ),
          ),

          h.div.class("mobile-views").children(
            renderViewSwitch(),
            h.button
              .class("mobile-icon-btn")
              .attr("aria-label", "Share")
              .on("click", Message.SetPopover({ popover: "share" }))
              .children(Icons.LinkIcon(h)),
          ),

          h.main.class("mobile-body").onMount(openDroppedFile).children(
            model.view !== "edit"
              ? renderOtherView(model.view)
              : model.mobilePane === "diagram"
              ? h.div
                  .class("mobile-canvas-stage", model.dots && "has-dots")
                  .onMount(
                    CanvasViewportGestures({
                      isHandTool: model.tool === "hand",
                      isSelectTool: model.tool === "select",
                      isNoteTool: model.tool === "note",
                    }).pipe(
                      Mount.map((ev) => {
                        if (ev._tag === "Camera") return Message.ViewportCameraDelta(ev);
                        if (ev._tag === "DragEnd") return Message.DragEnded();
                        if (ev._tag === "NotePlace") return Message.PlaceNoteAtY(ev);
                        if (ev.kind === "endpoint") return Message.DragEndpointMoved(ev);
                        if (ev.kind === "curated-endpoint") return Message.DragCuratedEndpointMoved(ev);
                        if (ev.kind === "curated-node") return Message.DragCuratedNodeMoved(ev);
                        if (ev.kind === "group-resize") return Message.DragGroupResizeMoved(ev);
                        if (ev.kind === "box-resize") return Message.DragBoxResizeMoved(ev);
                        if (ev.kind === "actor") return Message.DragActorMoved(ev);
                        if (ev.kind === "note") return Message.DragNoteMoved(ev);
                        return Message.DragMessageMoved(ev);
                      }),
                    ),
                  )
                  .children(
                    h.div
                      .class("canvas-transform")
                      .style({
                        transform: `translate(${model.panX}px, ${model.panY}px) scale(${model.zoom})`,
                        "--canvas-zoom": String(model.zoom),
                      })
                      .children(
                        h.div
                          .class("canvas-frame")
                          // Counts finished renders, so a test can tell when a new diagram has replaced the old one.
                          .attr("data-render-rev", String(model.renderRev))
                          .children(renderDiagramContent()),
                      ),

                    h.div.class("floating-pill mobile-canvas-zoom").children(
                      renderRelayoutButton(false),
                      h.button
                        .class("icon-btn")
                        .attr("aria-label", "Zoom out")
                        .on("click", Message.ZoomBy({ delta: -0.15 }))
                        .children(Icons.MinusIcon(h)),
                      h.button
                        .class("icon-btn")
                        .attr("aria-label", "Fit view")
                        .on("click", Message.ResetView())
                        .children(Icons.FitIcon(h)),
                      h.button
                        .class("icon-btn")
                        .attr("aria-label", "Zoom in")
                        .on("click", Message.ZoomBy({ delta: 0.15 }))
                        .children(Icons.PlusIcon(h)),
                    ),

                    h.div.class("mobile-dock-wrap").children(
                      renderToolSubBar(),
                      model.renderedInteractive
                        ? h.div.class("floating-pill mobile-thumb-dock").children(
                            h.button
                              .class("mobile-tool-btn", model.tool === "select" && "is-active")
                              .attr("aria-label", "Select")
                              .on("click", Message.SetTool({ tool: "select" }))
                              .children(Icons.CursorIcon(h, 18)),
                            h.button
                              .class("mobile-tool-btn", model.tool === "hand" && "is-active")
                              .attr("aria-label", "Pan")
                              .on("click", Message.SetTool({ tool: "hand" }))
                              .children(Icons.HandIcon(h, 18)),
                            model.renderedKind !== "fallback"
                              ? h.button
                                  .class("mobile-tool-btn")
                                  .attr(
                                    "aria-label",
                                    model.renderedKind === "flowchart"
                                      ? "Add node"
                                      : model.renderedKind === "er"
                                        ? "Add entity"
                                        : "Add actor",
                                  )
                                  .on(
                                    "click",
                                    model.renderedKind === "flowchart"
                                      ? Message.PlaceFlowNode()
                                      : model.renderedKind === "er"
                                        ? Message.PlaceErEntity()
                                        : Message.PlaceActor(),
                                  )
                                  .children(
                                    model.renderedKind === "sequence"
                                      ? Icons.UserPlusIcon(h, 18)
                                      : Icons.PlusIcon(h, 18),
                                  )
                              : undefined,
                            model.renderedKind !== "fallback"
                              ? h.button
                                  .class("mobile-tool-btn", model.tool === "arrow" && "is-active")
                                  .attr("aria-label", "Connect arrow")
                                  .on("click", Message.SetTool({ tool: "arrow" }))
                                  .children(Icons.ArrowRightIcon(h, 18))
                              : undefined,
                            h.button
                              .class("mobile-tool-btn")
                              .attr("aria-label", "Undo")
                              .disabled(model.historyPast.length === 0)
                              .on("click", Message.Undo())
                              .children(Icons.UndoIcon(h, 18)),
                          )
                        : undefined,
                    ),
                  )
              : h.div.class("mobile-editor-pane").children(
                  h.div.class("mobile-editor-meta").children(
                    h.div.class("sheet-status-left").children(
                      h.span.class("status-dot", model.parseError === undefined ? "is-ok" : "is-err"),
                      h.span
                        .class("sheet-status-msg", model.parseError !== undefined && "is-err")
                        .children(
                          model.parseError !== undefined
                            ? model.parseError
                            : `${activeExample.name} · ${formatEngineBadge(model, model.renderedDiagramType)}`,
                        ),
                    ),
                    model.parseError === undefined && model.renderedWarnings.length > 0
                      ? h.span
                          .class("warning-pill")
                          .attr("title", model.renderedWarnings.join("\n"))
                          .children(`${model.renderedWarnings.length}w`)
                      : undefined,
                    h.div.style({ display: "flex", gap: "4px" }).children(
                      h.button
                        .class("icon-btn")
                        .attr("aria-label", "Undo")
                        .disabled(model.historyPast.length === 0)
                        .on("click", Message.Undo())
                        .children(Icons.UndoIcon(h)),
                      h.button
                        .class("icon-btn")
                        .attr("aria-label", "Redo")
                        .disabled(model.historyFuture.length === 0)
                        .on("click", Message.Redo())
                        .children(Icons.RedoIcon(h)),
                    ),
                  ),
                  renderCodeEditorSurface(),
                  h.div.class("mobile-quick-bar").children(
                    ...MOBILE_QUICK_SNIPPETS_BY_ENGINE[model.renderedEngine].map((item) =>
                      h.button
                        .class("quick-chip")
                        .on("click", Message.InsertedSnippet({ snippet: item.text }))
                        .children(item.label),
                    ),
                  ),
                ),
          ),
        ),
        renderPopovers(),
        renderLoadNotice(),
        model.toast !== undefined
          ? h.div.class("toast-pill").children(Icons.CheckIcon(h), model.toast)
          : undefined,
      );
    }

    /* ========================================================================
     * DESKTOP & IPAD LAYOUT: FOCUS CANVAS + MINIMIZABLE FLOATING MERMAID SHEET
     * ======================================================================== */
    const desktopHasSidebar = model.sidebarOpen && !model.isTablet;

    return h.div
      .class("arc-app")
      .style(cssVars)
      .onMount(SyncBrowserChrome({ color: browserChromeColor(cssVars["--ui-canvas"]!, model.popover !== "none") }))
      .children(
      h.div.class("drop-target").onMount(openDroppedFile).children("Drop it to open the diagram inside"),
      renderViewSwitch(),
      model.view !== "edit" ? renderOtherView(model.view) : undefined,

      // Full-bleed interactive canvas
      model.view !== "edit" ? undefined : h.div
        .class(
          "canvas-stage",
          model.dots && "has-dots",
          desktopHasSidebar && "has-sidebar",
          model.tool === "hand" && (model.panning ? "cursor-grabbing" : "cursor-grab"),
          (model.tool === "arrow" || model.tool === "actor" || model.tool === "note") &&
            "cursor-crosshair",
        )
        .onMount(
          CanvasViewportGestures({
            isHandTool: model.tool === "hand",
            isSelectTool: model.tool === "select",
            isNoteTool: model.tool === "note",
          }).pipe(
            Mount.map((ev) => {
              if (ev._tag === "Camera") return Message.ViewportCameraDelta(ev);
              if (ev._tag === "DragEnd") return Message.DragEnded();
              if (ev._tag === "NotePlace") return Message.PlaceNoteAtY(ev);
              if (ev.kind === "endpoint") return Message.DragEndpointMoved(ev);
                        if (ev.kind === "curated-endpoint") return Message.DragCuratedEndpointMoved(ev);
                        if (ev.kind === "curated-node") return Message.DragCuratedNodeMoved(ev);
              if (ev.kind === "group-resize") return Message.DragGroupResizeMoved(ev);
                        if (ev.kind === "box-resize") return Message.DragBoxResizeMoved(ev);
              if (ev.kind === "actor") return Message.DragActorMoved(ev);
              if (ev.kind === "note") return Message.DragNoteMoved(ev);
              return Message.DragMessageMoved(ev);
            }),
          ),
        )
        .children(
          h.div
            .class("canvas-transform")
            .style({
              transform: `translate(${model.panX}px, ${model.panY}px) scale(${model.zoom})`,
              "--canvas-zoom": String(model.zoom),
            })
            .children(
              h.div
                .class("canvas-frame")
                .attr("data-render-rev", String(model.renderRev))
                .children(renderDiagramContent()),
            ),
        ),

      // Left Mermaid Floating Sheet OR Minimized Top-Left Pill
      model.view !== "edit"
        ? undefined
        : model.sidebarOpen
        ? h.aside.class("editor-sheet").attr("aria-label", "Mermaid editor").children(
            h.div.class("sheet-header").children(
              h.div.class("sheet-header-left").children(
                h.span.class("brand-mark"),
                h.span.class("brand-name").children("arc-diagram"),
                h.span.class("status-dot", model.parseError === undefined ? "is-ok" : "is-err"),
              ),
              h.div.class("sheet-header-right").children(
                h.button
                  .class("icon-btn")
                  .attr("title", "Minimize Mermaid panel (Cmd+\\)")
                  .attr("aria-label", "Minimize Mermaid panel")
                  .on("click", Message.ToggledSidebar())
                  .children(Icons.PanelLeftCloseIcon(h), h.span.class("kbd-hint").children("⌘\\")),
              ),
            ),

            h.div.class("example-bar").children(
              h.button
                .class("example-trigger")
                .on("click", Message.SetPopover({ popover: "examples" }))
                .children(
                  Icons.BookOpenIcon(h),
                  h.span.class("example-trigger-name").children(activeExample.name),
                  h.span
                    .class("type-badge")
                    .children(formatEngineBadge(model, activeExample.typeLabel)),
                ),
            ),

            renderCodeEditorSurface(),

            h.div.class("sheet-footer").children(
              h.div.class("sheet-status-left").children(
                h.span.class("status-dot", model.parseError === undefined ? "is-ok" : "is-err"),
                h.span
                  .class("sheet-status-msg", model.parseError !== undefined && "is-err")
                  .attr(
                    "title",
                    model.parseError !== undefined ? model.parseError : formatEngineStatus(model),
                  )
                  .children(
                    model.parseError !== undefined ? model.parseError : formatEngineStatus(model),
                  ),
              ),
              model.parseError === undefined && model.renderedWarnings.length > 0
                ? h.span
                    .class("warning-pill")
                    .attr("title", model.renderedWarnings.join("\n"))
                    .children(
                      `${model.renderedWarnings.length} ${model.renderedWarnings.length === 1 ? "warn" : "warns"}`,
                    )
                : undefined,
              h.span.children(`${model.source.split(/\r?\n/).length} ln`),
            ),
          )
        : h.div.class("floating-pill minimized-pill").children(
            h.span.class("brand-mark"),
            h.span.class("brand-name").children("arc-diagram"),
            h.span.class("status-dot", model.parseError === undefined ? "is-ok" : "is-err"),
            h.span.class("pill-sep"),
            h.button
              .class("icon-btn")
              .attr("title", "Open Mermaid editor (Cmd+\\)")
              .on("click", Message.ToggledSidebar())
              .children(Icons.PanelLeftOpenIcon(h), "Mermaid"),
            h.button
              .class("icon-btn")
              .attr("title", "Switch example diagram")
              .on("click", Message.SetPopover({ popover: "examples" }))
              .children(Icons.BookOpenIcon(h), formatEngineBadge(model, activeExample.typeLabel)),
          ),

      // Top-Right Action Bar (Undo/Redo, Theme, Export)
      h.div.class("top-right-bar").children(
        h.div.class("floating-pill").children(
          h.button
            .class("icon-btn")
            .attr("title", "Undo (Cmd+Z)")
            .attr("aria-label", "Undo")
            .disabled(model.historyPast.length === 0)
            .on("click", Message.Undo())
            .children(Icons.UndoIcon(h)),
          h.button
            .class("icon-btn")
            .attr("title", "Redo (Cmd+Shift+Z)")
            .attr("aria-label", "Redo")
            .disabled(model.historyFuture.length === 0)
            .on("click", Message.Redo())
            .children(Icons.RedoIcon(h)),
          h.span.class("pill-sep"),
          h.button
            .class("icon-btn", model.popover === "theme" && "is-active")
            .attr("title", "Theme & polarity")
            .on("click", Message.SetPopover({ popover: "theme" }))
            .children(Icons.PaletteIcon(h), model.theme),
          h.span.class("pill-sep"),
          h.button
            .class("icon-btn")
            .attr("title", "Share as a link, a README picture or text")
            .on("click", Message.SetPopover({ popover: "share" }))
            .children(Icons.LinkIcon(h), "Share"),
          h.button
            .class("icon-btn is-accent")
            .on("click", Message.SetPopover({ popover: "export" }))
            .children(Icons.DownloadIcon(h), "Export"),
        ),
      ),

      // Bottom Unified HUD (Semantic Tool Dock + Zoom Controls — never overlap)
      model.view !== "edit" ? undefined : h.div.class("bottom-dock-stack", desktopHasSidebar && "with-sidebar").children(
        renderToolSubBar(),
        h.div.class("bottom-hud-row").children(
          h.div.class("floating-pill tool-dock").children(
            h.button
              .class("icon-btn tool-btn", model.tool === "select" && "is-active")
              .attr("title", "Select (V)")
              .on("click", Message.SetTool({ tool: "select" }))
              .children(Icons.CursorIcon(h), h.span.class("tool-key").children("V")),
            h.button
              .class("icon-btn tool-btn", model.tool === "hand" && "is-active")
              .attr("title", "Hand / Pan (H)")
              .on("click", Message.SetTool({ tool: "hand" }))
              .children(Icons.HandIcon(h), h.span.class("tool-key").children("H")),
            model.renderedKind !== "fallback" ? h.span.class("pill-sep") : undefined,
            model.renderedKind === "sequence"
              ? h.button
                  .class("icon-btn tool-btn", model.tool === "actor" && "is-active")
                  .attr("title", "Add participant (A)")
                  .on("click", Message.PlaceActor())
                  .children(Icons.UserPlusIcon(h), "Actor", h.span.class("tool-key").children("A"))
              : undefined,
            model.renderedKind === "flowchart"
              ? h.button
                  .class("icon-btn tool-btn")
                  .attr("title", "Add node (A)")
                  .on("click", Message.PlaceFlowNode())
                  .children(
                    Icons.PlusIcon(h),
                    latestRenderedDiagram?.kind === "flowchart" &&
                      latestRenderedDiagram.model.kind === "state"
                      ? "State"
                      : "Node",
                    h.span.class("tool-key").children("A"),
                  )
              : undefined,
            model.renderedKind === "er"
              ? h.button
                  .class("icon-btn tool-btn")
                  .attr("title", "Add entity (A)")
                  .on("click", Message.PlaceErEntity())
                  .children(Icons.PlusIcon(h), "Entity", h.span.class("tool-key").children("A"))
              : undefined,
            model.renderedKind !== "fallback"
              ? h.button
                  .class("icon-btn tool-btn", model.tool === "arrow" && "is-active")
                  .attr(
                    "title",
                    model.renderedKind === "flowchart"
                      ? "Connect two nodes (C)"
                      : model.renderedKind === "er"
                        ? "Relate two entities (C)"
                        : "Draw arrow between lifelines (C)",
                  )
                  .on("click", Message.SetTool({ tool: "arrow" }))
                  .children(
                    Icons.ArrowRightIcon(h),
                    model.renderedKind === "sequence" ? "Arrow" : "Connect",
                    h.span.class("tool-key").children("C"),
                  )
              : undefined,
            model.renderedKind === "sequence"
              ? h.button
                  .class("icon-btn tool-btn", model.tool === "fragment" && "is-active")
                  .attr("title", "Insert fragment block (F)")
                  .on("click", Message.SetTool({ tool: "fragment" }))
                  .children(Icons.BracketsIcon(h), "Block", h.span.class("tool-key").children("F"))
              : undefined,
            model.renderedKind === "sequence"
              ? h.button
                  .class("icon-btn tool-btn", model.tool === "note" && "is-active")
                  .attr("title", "Place note on actor (N)")
                  .on("click", Message.SetTool({ tool: "note" }))
                  .children(
                    Icons.StickyNoteIcon(h),
                    "Note",
                    h.span.class("tool-key").children("N"),
                  )
              : undefined,
          ),

          h.div.class("floating-pill zoom-pill").children(
            renderRelayoutButton(true),
            hasCuratedPins(model.source) && (model.renderedKind === "flowchart" || model.renderedKind === "er")
              ? h.span.class("pill-sep")
              : undefined,
            h.button
              .class("icon-btn")
              .attr("title", "Zoom out")
              .attr("aria-label", "Zoom out")
              .on("click", Message.ZoomBy({ delta: -0.15 }))
              .children(Icons.MinusIcon(h)),
            h.span.class("zoom-readout").children(`${Math.round(model.zoom * 100)}%`),
            h.button
              .class("icon-btn")
              .attr("title", "Zoom in")
              .attr("aria-label", "Zoom in")
              .on("click", Message.ZoomBy({ delta: 0.15 }))
              .children(Icons.PlusIcon(h)),
            h.button
              .class("icon-btn")
              .attr("title", "Fit view (Cmd+0)")
              .attr("aria-label", "Fit view")
              .on("click", Message.ResetView())
              .children(Icons.FitIcon(h)),
          ),
        ),
      ),

      renderPopovers(),

      renderLoadNotice(),
      model.toast !== undefined
        ? h.div.class("toast-pill").children(Icons.CheckIcon(h), model.toast)
        : undefined,
    );
  },
});
