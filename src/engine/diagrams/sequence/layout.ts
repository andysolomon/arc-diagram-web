import type {
  ArrowHead,
  FragmentOperator,
  MessageStyleKind,
  SequenceActor,
  SequenceDiagramModel,
  SequenceStatement,
} from "./model.ts";

export interface PositionedActor {
  readonly actor: SequenceActor;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly tagWidth: number;
}

export interface PositionedBox {
  readonly label: string;
  readonly participants: ReadonlyArray<string>;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly hasCustomBounds?: boolean | undefined;
}

export interface PositionedActivation {
  readonly actorId: string;
  readonly depth: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PositionedMessage {
  readonly index: number;
  readonly fromId: string;
  readonly toId: string;
  readonly text: string;
  readonly displayText: string;
  readonly uppercase: boolean;
  readonly styleKind: MessageStyleKind;
  readonly dashed: boolean;
  readonly headEnd: ArrowHead;
  readonly headStart: ArrowHead;
  readonly isSelf: boolean;
  readonly insideFragment: boolean;
  readonly y: number;
  readonly x1: number;
  readonly x2: number;
  readonly selfLoopWidth: number;
  readonly selfLoopHeight: number;
  readonly labelX: number;
  readonly labelY: number;
  readonly maskX: number;
  readonly maskY: number;
  readonly maskWidth: number;
  readonly maskHeight: number;
}

export interface PositionedFragmentDivider {
  readonly y: number;
  readonly guardText: string;
  readonly guardY: number;
}

export interface PositionedFragment {
  readonly operator: FragmentOperator;
  readonly operatorLabel: string;
  readonly tabWidth: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly firstGuardText: string;
  readonly firstGuardY: number;
  readonly dividers: ReadonlyArray<PositionedFragmentDivider>;
}

export interface PositionedNote {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly lines: ReadonlyArray<string>;
}

export interface LegendItem {
  readonly kind: "focal-actor" | "activation" | "link" | "call" | "return" | "async" | "focal-message";
  readonly label: string;
  readonly x: number;
}

export interface SequenceLayout {
  readonly width: number;
  readonly height: number;
  readonly topY: number;
  readonly lifelineTopY: number;
  readonly lifelineBottomY: number;
  readonly actors: ReadonlyArray<PositionedActor>;
  readonly boxes: ReadonlyArray<PositionedBox>;
  readonly activations: ReadonlyArray<PositionedActivation>;
  readonly fragments: ReadonlyArray<PositionedFragment>;
  readonly messages: ReadonlyArray<PositionedMessage>;
  readonly notes: ReadonlyArray<PositionedNote>;
  readonly legend?: {
    readonly separatorY: number;
    readonly eyebrowY: number;
    readonly rowY: number;
    readonly items: ReadonlyArray<LegendItem>;
  } | undefined;
}

export interface LayoutOptions {
  readonly showLegend?: boolean | undefined;
}

const snap4 = (value: number): number => Math.ceil(value / 4) * 4;
const round4 = (value: number): number => Math.round(value / 4) * 4;

const isWideChar = (cp: number): boolean =>
  (cp >= 0x1100 && cp <= 0x115f) ||
  (cp >= 0x2e80 && cp <= 0xa4cf) ||
  (cp >= 0xac00 && cp <= 0xd7a3) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0xfe10 && cp <= 0xfe6f) ||
  (cp >= 0xff00 && cp <= 0xff60) ||
  (cp >= 0xffe0 && cp <= 0xffe6);

const hasNonLatinScript = (text: string): boolean => {
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isWideChar(cp) || (cp >= 0x0400 && cp <= 0x04ff)) return true;
  }
  return false;
};

/**
 * Per-character text width estimate:
 * wide CJK/Hangul characters count as 1.0em, Latin/mono characters count as advance * em.
 */
export const estimateTextWidth = (
  text: string,
  fontSize: number,
  advance = 0.62,
  letterSpacingEm = 0,
): number => {
  let units = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isWideChar(cp)) {
      units += 1.0;
    } else if (cp === 0x20) {
      units += advance * 0.6;
    } else {
      units += advance + letterSpacingEm;
    }
  }
  return snap4(Math.ceil(units * fontSize));
};

const formatMessageText = (
  text: string,
  autonumber?: number,
): { readonly displayText: string; readonly uppercase: boolean } => {
  const prefix = autonumber !== undefined ? `${String(autonumber).padStart(2, "0")} · ` : "";
  const full = `${prefix}${text}`;
  const nonLatin = hasNonLatinScript(full);
  return {
    displayText: nonLatin ? full : full.toUpperCase(),
    uppercase: !nonLatin,
  };
};

const collectParticipatingActors = (statements: ReadonlyArray<SequenceStatement>): Set<string> => {
  const ids = new Set<string>();
  for (const stmt of statements) {
    if (stmt.kind === "message") {
      ids.add(stmt.from);
      ids.add(stmt.to);
    } else if (stmt.kind === "note") {
      for (const p of stmt.participants) ids.add(p);
    } else if (stmt.kind === "activation") {
      ids.add(stmt.participant);
    } else if (stmt.kind === "fragment") {
      for (const sec of stmt.sections) {
        for (const id of collectParticipatingActors(sec.statements)) ids.add(id);
      }
    }
  }
  return ids;
};

const collectAllMessages = (
  statements: ReadonlyArray<SequenceStatement>,
): ReadonlyArray<{ readonly from: string; readonly to: string; readonly displayText: string }> => {
  const out: Array<{ readonly from: string; readonly to: string; readonly displayText: string }> = [];
  for (const stmt of statements) {
    if (stmt.kind === "message") {
      out.push({
        from: stmt.from,
        to: stmt.to,
        displayText: formatMessageText(stmt.text, stmt.autonumber).displayText,
      });
    } else if (stmt.kind === "fragment") {
      for (const sec of stmt.sections) {
        out.push(...collectAllMessages(sec.statements));
      }
    }
  }
  return out;
};

const wrapNoteText = (text: string, maxChars: number): ReadonlyArray<string> => {
  const rawLines = text.replace(/<br\s*\/?>/gi, "\n").split(/\r?\n/);
  const wrapped: Array<string> = [];
  for (const line of rawLines) {
    const words = line.trim().split(/\s+/);
    let current = "";
    for (const word of words) {
      if (current.length === 0) {
        current = word;
      } else if (current.length + 1 + word.length <= maxChars) {
        current = `${current} ${word}`;
      } else {
        wrapped.push(current);
        current = word;
      }
    }
    if (current.length > 0) wrapped.push(current);
  }
  return wrapped.length > 0 ? wrapped : [text];
};

const OPERATOR_LABELS: Readonly<Record<FragmentOperator, string>> = {
  alt: "ALT",
  opt: "OPT",
  loop: "LOOP",
  par: "PAR",
  critical: "CRIT",
  break: "BREAK",
  rect: "GROUP",
};

/**
 * Computes a deterministic 4px-grid layout for a curated SequenceDiagramModel.
 */
export const layoutSequenceDiagram = (
  model: SequenceDiagramModel,
  options: LayoutOptions = {},
): SequenceLayout => {
  const hasBoxes = model.boxes.length > 0;
  const sideMargin = 56;
  const actorHeight = 56;
  const topY = hasBoxes ? 68 : 48;
  const lifelineTopY = topY + actorHeight;

  // 1. Compute actor box widths and column spacing
  const actorWidths = model.actors.map((actor) => {
    const nameW = estimateTextWidth(actor.label, 12, 0.62) + 32;
    const subW =
      actor.sublabel !== undefined ? estimateTextWidth(actor.sublabel, 9, 0.62) + 28 : 0;
    const tagW = estimateTextWidth(actor.tag, 7, 0.65, 0.08) + 28;
    return Math.max(144, snap4(Math.max(nameW, subW, tagW)));
  });

  // Ensure adjacent lifeline gaps accommodate direct message labels comfortably
  const indexById = new Map<string, number>(model.actors.map((a, idx) => [a.id, idx]));
  const gapAfter: Array<number> = model.actors.map(() => 72);
  const allMessages = collectAllMessages(model.statements);

  for (const msg of allMessages) {
    const i1 = indexById.get(msg.from);
    const i2 = indexById.get(msg.to);
    if (i1 === undefined || i2 === undefined || i1 === i2) continue;
    const left = Math.min(i1, i2);
    const right = Math.max(i1, i2);
    if (right - left === 1) {
      const neededLabelW = estimateTextWidth(msg.displayText, 8.5, 0.62, 0.08) + 40;
      const halfWidths = (actorWidths[left]! + actorWidths[right]!) / 2;
      const neededGap = snap4(Math.max(72, neededLabelW - halfWidths));
      gapAfter[left] = Math.max(gapAfter[left]!, Math.min(neededGap, 180));
    }
  }

  // Extra right margin if the rightmost actor has self-messages or right notes
  let extraRightMargin = 0;
  const lastActorId = model.actors[model.actors.length - 1]?.id;
  for (const msg of allMessages) {
    if (msg.from === lastActorId && msg.to === lastActorId) {
      const needed = 48 + estimateTextWidth(msg.displayText, 8.5, 0.62, 0.08) + 24;
      extraRightMargin = Math.max(extraRightMargin, snap4(needed));
    }
  }

  // Ensure total actor row width feels balanced even when there are only 2-3 actors
  const baseRowWidth =
    actorWidths.reduce((sum, w) => sum + w, 0) +
    gapAfter.slice(0, Math.max(0, model.actors.length - 1)).reduce((sum, g) => sum + g, 0);
  const minBalancedRowWidth =
    model.actors.length === 3 ? 752 : model.actors.length === 2 ? 560 : model.actors.length >= 4 ? 760 : 280;
  if (model.actors.length >= 2 && baseRowWidth < minBalancedRowWidth) {
    const extraPerGap = snap4((minBalancedRowWidth - baseRowWidth) / (model.actors.length - 1));
    for (let i = 0; i < model.actors.length - 1; i += 1) {
      gapAfter[i] = (gapAfter[i] ?? 72) + extraPerGap;
    }
  }

  // Position actor boxes
  const actors: Array<PositionedActor> = [];
  let cursorX = sideMargin;
  for (let i = 0; i < model.actors.length; i += 1) {
    const actor = model.actors[i]!;
    const width = actorWidths[i]!;
    const x = round4(cursorX);
    const cx = round4(x + width / 2);
    const tagWidth = Math.max(28, snap4(estimateTextWidth(actor.tag, 7, 0.65, 0.08) + 12));
    actors.push({
      actor,
      x,
      y: topY,
      width,
      height: actorHeight,
      cx,
      tagWidth,
    });
    cursorX = x + width + (gapAfter[i] ?? 72);
  }

  const actorById = new Map<string, PositionedActor>(actors.map((a) => [a.actor.id, a]));
  const rightmostActor = actors[actors.length - 1]!;
  let canvasWidth = snap4(rightmostActor.x + rightmostActor.width + sideMargin + extraRightMargin);

  // 2. Walk statements vertically on the 4px grid
  const messages: Array<PositionedMessage> = [];
  const fragments: Array<PositionedFragment> = [];
  const notes: Array<PositionedNote> = [];
  const openActivations = new Map<string, Array<{ readonly startY: number; readonly depth: number }>>();
  const activations: Array<PositionedActivation> = [];

  const getActivationDepth = (actorId: string): number => openActivations.get(actorId)?.length ?? 0;

  const pushActivation = (actorId: string, y: number): void => {
    const stack = openActivations.get(actorId) ?? [];
    stack.push({ startY: y, depth: stack.length });
    openActivations.set(actorId, stack);
  };

  const popActivation = (actorId: string, endY: number): void => {
    const stack = openActivations.get(actorId);
    if (stack === undefined || stack.length === 0) return;
    const entry = stack.pop()!;
    const actor = actorById.get(actorId);
    if (actor === undefined) return;
    const width = 8;
    const x = actor.cx - 4 + entry.depth * 4;
    const height = Math.max(24, snap4(endY - entry.startY));
    activations.push({
      actorId,
      depth: entry.depth,
      x,
      y: entry.startY,
      width,
      height,
    });
  };

  const anchorEdgeX = (actorId: string, towardRight: boolean): number => {
    const actor = actorById.get(actorId);
    if (actor === undefined) return 0;
    const depth = getActivationDepth(actorId);
    if (depth === 0) return actor.cx;
    const barLeft = actor.cx - 4 + (depth - 1) * 4;
    const barRight = barLeft + 8;
    return towardRight ? barRight : barLeft;
  };

  const findCleanLabelCenter = (
    fromIdx: number,
    toIdx: number,
    maskWidth: number,
  ): number => {
    const leftIdx = Math.min(fromIdx, toIdx);
    const rightIdx = Math.max(fromIdx, toIdx);
    const leftCx = actors[leftIdx]!.cx;
    const rightCx = actors[rightIdx]!.cx;

    if (rightIdx - leftIdx === 1) {
      return round4((leftCx + rightCx) / 2);
    }

    // For multi-span arrows, pick a clear gap between two adjacent lifelines
    // so the label does not sit awkwardly directly on top of a middle lifeline.
    let bestCenter = round4((leftCx + rightCx) / 2);
    let bestScore = -1;
    for (let i = leftIdx; i < rightIdx; i += 1) {
      const gapStart = actors[i]!.cx + 12;
      const gapEnd = actors[i + 1]!.cx - 12;
      const gapWidth = gapEnd - gapStart;
      // Prefer the rightmost clear gap when wide enough, otherwise pick the widest gap.
      const score = gapWidth >= maskWidth ? gapWidth + (i === rightIdx - 1 ? 20 : 0) : gapWidth * 0.5;
      if (score > bestScore) {
        bestScore = score;
        bestCenter = round4((actors[i]!.cx + actors[i + 1]!.cx) / 2);
      }
    }
    return bestCenter;
  };

  let y = lifelineTopY + 48;

  const walk = (statements: ReadonlyArray<SequenceStatement>, depth: number): void => {
    for (const stmt of statements) {
      switch (stmt.kind) {
        case "activation": {
          if (stmt.active) {
            pushActivation(stmt.participant, Math.max(lifelineTopY + 12, y - 4));
          } else {
            popActivation(stmt.participant, y);
          }
          break;
        }
        case "message": {
          const fromActor = actorById.get(stmt.from);
          const toActor = actorById.get(stmt.to);
          if (fromActor === undefined || toActor === undefined) break;

          const fromIdx = indexById.get(stmt.from)!;
          const toIdx = indexById.get(stmt.to)!;
          const isSelf = stmt.from === stmt.to;
          const { displayText, uppercase } = formatMessageText(stmt.text, stmt.autonumber);
          const fontSize = uppercase ? 8.5 : 11;
          const maskWidth = snap4(
            estimateTextWidth(displayText, fontSize, 0.62, uppercase ? 0.08 : 0) + 16,
          );
          const maskHeight = uppercase ? 14 : 18;

          if (stmt.activation === "activate") {
            pushActivation(stmt.to, y - 4);
          }

          if (isSelf) {
            const xStart = anchorEdgeX(stmt.from, true);
            const loopW = 36;
            const loopH = 32;
            const maskX = round4(xStart + loopW + 8);
            const maskY = round4(y + loopH / 2 - maskHeight / 2);
            const labelX = round4(maskX + maskWidth / 2);
            const labelY = round4(maskY + (uppercase ? 10 : 13));

            messages.push({
              index: stmt.index,
              fromId: stmt.from,
              toId: stmt.to,
              text: stmt.text,
              displayText,
              uppercase,
              styleKind: stmt.styleKind,
              dashed: stmt.dashed,
              headEnd: stmt.headEnd,
              headStart: stmt.headStart,
              isSelf: true,
              insideFragment: depth > 0,
              y,
              x1: xStart,
              x2: xStart,
              selfLoopWidth: loopW,
              selfLoopHeight: loopH,
              labelX,
              labelY,
              maskX,
              maskY,
              maskWidth,
              maskHeight,
            });
            canvasWidth = Math.max(canvasWidth, snap4(maskX + maskWidth + sideMargin));
            y = snap4(y + loopH + 40);
          } else {
            const goingRight = toIdx > fromIdx;
            const x1 = anchorEdgeX(stmt.from, goingRight);
            const x2 = anchorEdgeX(stmt.to, !goingRight);
            const labelCenter = findCleanLabelCenter(fromIdx, toIdx, maskWidth);
            const maskX = round4(labelCenter - maskWidth / 2);
            const maskY = round4(y - maskHeight - 4);
            const labelX = labelCenter;
            const labelY = round4(maskY + (uppercase ? 10 : 13));

            messages.push({
              index: stmt.index,
              fromId: stmt.from,
              toId: stmt.to,
              text: stmt.text,
              displayText,
              uppercase,
              styleKind: stmt.styleKind,
              dashed: stmt.dashed,
              headEnd: stmt.headEnd,
              headStart: stmt.headStart,
              isSelf: false,
              insideFragment: depth > 0,
              y,
              x1,
              x2,
              selfLoopWidth: 0,
              selfLoopHeight: 0,
              labelX,
              labelY,
              maskX,
              maskY,
              maskWidth,
              maskHeight,
            });

            if (stmt.activation === "deactivate") {
              popActivation(stmt.from, y + 4);
            }

            y = snap4(y + 52);
          }
          break;
        }
        case "note": {
          const lines = wrapNoteText(stmt.text, 30);
          const maxLineW = Math.max(...lines.map((l) => estimateTextWidth(l, 10, 0.6)));
          const noteW = Math.max(120, snap4(maxLineW + 24));
          const noteH = snap4(lines.length * 14 + 16);

          const pActors = stmt.participants
            .map((id) => actorById.get(id))
            .filter((a): a is PositionedActor => a !== undefined);
          if (pActors.length === 0) break;

          let noteX: number;
          if (stmt.placement === "over") {
            const minCx = Math.min(...pActors.map((a) => a.cx));
            const maxCx = Math.max(...pActors.map((a) => a.cx));
            const spanW = Math.max(noteW, snap4(maxCx - minCx + 96));
            noteX = round4((minCx + maxCx) / 2 - spanW / 2);
            notes.push({
              x: Math.max(16, noteX),
              y: y - 16,
              width: spanW,
              height: noteH,
              lines,
            });
            canvasWidth = Math.max(canvasWidth, snap4(noteX + spanW + sideMargin));
          } else if (stmt.placement === "right") {
            const anchor = pActors[0]!;
            noteX = round4(anchor.cx + 16);
            notes.push({
              x: noteX,
              y: y - 16,
              width: noteW,
              height: noteH,
              lines,
            });
            canvasWidth = Math.max(canvasWidth, snap4(noteX + noteW + sideMargin));
          } else {
            const anchor = pActors[0]!;
            noteX = Math.max(16, round4(anchor.cx - noteW - 16));
            notes.push({
              x: noteX,
              y: y - 16,
              width: noteW,
              height: noteH,
              lines,
            });
          }

          y = snap4(y + noteH + 20);
          break;
        }
        case "fragment": {
          const involvedIds = collectParticipatingActors([stmt]);
          const involvedActors =
            involvedIds.size > 0
              ? actors.filter((a) => involvedIds.has(a.actor.id))
              : actors;

          const minCx = Math.min(...involvedActors.map((a) => a.cx));
          const maxCx = Math.max(...involvedActors.map((a) => a.cx));
          const inset = Math.max(24, 56 - depth * 12);
          const frameX = Math.max(16, round4(minCx - inset));
          const frameRight = round4(maxCx + inset);
          const frameW = Math.max(160, snap4(frameRight - frameX));
          const frameTopY = round4(y - 16);

          const opLabel = OPERATOR_LABELS[stmt.operator];
          const tabWidth = Math.max(40, snap4(estimateTextWidth(opLabel, 8, 0.65, 0.12) + 16));

          const firstSec = stmt.sections[0];
          const firstGuardText =
            firstSec !== undefined && firstSec.label.length > 0 ? `[${firstSec.label}]` : "";
          const firstGuardY = round4(frameTopY + 36);

          y = snap4(frameTopY + (firstGuardText.length > 0 ? 64 : 44));
          if (firstSec !== undefined) {
            walk(firstSec.statements, depth + 1);
          }

          const dividers: Array<PositionedFragmentDivider> = [];
          for (let s = 1; s < stmt.sections.length; s += 1) {
            const sec = stmt.sections[s]!;
            const divY = round4(y - 16);
            const guardText =
              sec.label.length > 0
                ? `[${stmt.operator === "alt" ? "else · " : ""}${sec.label}]`
                : "[else]";
            const guardY = round4(divY + 24);
            dividers.push({ y: divY, guardText, guardY });
            y = snap4(divY + 52);
            walk(sec.statements, depth + 1);
          }

          const frameBottomY = round4(y - 8);
          const frameH = Math.max(64, snap4(frameBottomY - frameTopY));

          fragments.push({
            operator: stmt.operator,
            operatorLabel: opLabel,
            tabWidth,
            x: frameX,
            y: frameTopY,
            width: frameW,
            height: frameH,
            firstGuardText,
            firstGuardY,
            dividers,
          });

          canvasWidth = Math.max(canvasWidth, snap4(frameX + frameW + sideMargin));
          y = snap4(frameBottomY + 40);
          break;
        }
      }
    }
  };

  walk(model.statements, 0);

  // Close any activations left open at the end of the diagram
  const endActY = round4(Math.max(lifelineTopY + 48, y - 24));
  for (const [actorId, stack] of openActivations.entries()) {
    while (stack.length > 0) {
      popActivation(actorId, endActY);
    }
  }

  const lifelineBottomY = round4(Math.max(lifelineTopY + 80, y - 16));

  // 3. Position participant group boxes (enforcing Canvas <-> Mermaid membership sync)
  const positionedBoxes: Array<PositionedBox> = [];
  for (const box of model.boxes) {
    const members = box.participants
      .map((id) => actorById.get(id))
      .filter((a): a is PositionedActor => a !== undefined);
    if (members.length === 0) continue;
    const memberIdSet = new Set(members.map((m) => m.actor.id));
    const defaultMinX = Math.min(...members.map((m) => m.x)) - 12;
    const defaultMaxX = Math.max(...members.map((m) => m.x + m.width)) + 12;
    const defaultX = round4(Math.max(12, defaultMinX));
    const defaultY = round4(topY - 28);
    const defaultWidth = snap4(defaultMaxX - Math.max(12, defaultMinX));
    const defaultHeight = snap4(lifelineBottomY - (topY - 28) + 12);

    const b = box.bounds;
    let x = defaultX;
    let width = defaultWidth;
    if (b?.x !== undefined || b?.width !== undefined) {
      const candX = b?.x !== undefined ? round4(Math.max(8, b.x)) : defaultX;
      const candW = b?.width !== undefined ? Math.max(80, round4(b.width)) : defaultWidth;
      const candRight = candX + candW;
      // Box Sync Invariant: custom horizontal bounds are only valid if they enclose every
      // declared Mermaid box member's lifeline and zero non-member lifelines.
      const enclosesAllMembers = members.every((m) => m.cx >= candX && m.cx <= candRight);
      const excludesAllNonMembers = actors.every(
        (a) => memberIdSet.has(a.actor.id) || a.cx < candX || a.cx > candRight,
      );
      if (enclosesAllMembers && excludesAllNonMembers) {
        x = candX;
        width = candW;
      }
    }
    const y = b?.y !== undefined ? round4(Math.max(8, b.y)) : defaultY;
    const height = b?.height !== undefined ? Math.max(48, round4(b.height)) : defaultHeight;

    const hasCustomBounds =
      b !== undefined &&
      (b.x !== undefined || b.y !== undefined || b.width !== undefined || b.height !== undefined);

    canvasWidth = Math.max(canvasWidth, snap4(x + width + 24));
    positionedBoxes.push({
      label: box.label,
      participants: members.map((m) => m.actor.id),
      x,
      y,
      width,
      height,
      ...(hasCustomBounds ? { hasCustomBounds: true } : {}),
    });
  }

  // 4. Build bottom legend containing only items actually present in this diagram
  const showLegend = options.showLegend ?? messages.length >= 2;
  let legend: SequenceLayout["legend"];
  let totalHeight = snap4(lifelineBottomY + 40);

  if (showLegend) {
    const usedItems: Array<Omit<LegendItem, "x">> = [];
    if (actors.some((a) => a.actor.role === "focal")) {
      usedItems.push({ kind: "focal-actor", label: "Focal actor" });
    }
    if (activations.length > 0) {
      usedItems.push({ kind: "activation", label: "Activation" });
    }
    if (messages.some((m) => m.styleKind === "link")) {
      usedItems.push({ kind: "link", label: "HTTP / API call" });
    } else if (messages.some((m) => m.styleKind === "call")) {
      usedItems.push({ kind: "call", label: "Sync call" });
    }
    if (messages.some((m) => m.styleKind === "return")) {
      usedItems.push({ kind: "return", label: "Return" });
    }
    if (messages.some((m) => m.styleKind === "async")) {
      usedItems.push({ kind: "async", label: "Async" });
    }
    if (messages.some((m) => m.styleKind === "focal")) {
      usedItems.push({ kind: "focal-message", label: "Primary response" });
    }

    if (usedItems.length > 0) {
      const separatorY = round4(lifelineBottomY + 16);
      const eyebrowY = round4(separatorY + 16);
      const rowY = round4(separatorY + 40);
      const items: Array<LegendItem> = [];
      let lx = sideMargin;
      for (const item of usedItems) {
        items.push({ ...item, x: lx });
        lx = snap4(lx + 44 + estimateTextWidth(item.label, 9, 0.62) + 28);
      }
      canvasWidth = Math.max(canvasWidth, snap4(lx + sideMargin - 28));
      legend = { separatorY, eyebrowY, rowY, items };
      totalHeight = snap4(rowY + 32);
    }
  }

  // Ensure custom-resized boxes never clip past the bottom of the canvas
  for (const box of positionedBoxes) {
    totalHeight = Math.max(totalHeight, snap4(box.y + box.height + 24));
  }

  return {
    width: canvasWidth,
    height: totalHeight,
    topY,
    lifelineTopY,
    lifelineBottomY,
    actors,
    boxes: positionedBoxes,
    activations,
    fragments,
    messages,
    notes,
    legend,
  };
};
