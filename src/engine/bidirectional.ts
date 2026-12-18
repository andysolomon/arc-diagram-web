import type { ActorRole } from "./themes.ts";

/**
 * Arrow operator tokens supported by Mermaid sequenceDiagram and our curated canvas toolbar.
 */
export type SequenceArrowOp = "->>" | "-->>" | "--)" | "<<->>" | "-x";

export const SEQUENCE_ARROW_OPS: ReadonlyArray<{
  readonly op: SequenceArrowOp;
  readonly label: string;
  readonly shortLabel: string;
}> = [
  { op: "->>", label: "Sync call", shortLabel: "Sync" },
  { op: "-->>", label: "Return", shortLabel: "Return" },
  { op: "--)", label: "Async fire", shortLabel: "Async" },
  { op: "<<->>", label: "Bidirectional", shortLabel: "Bidir" },
  { op: "-x", label: "Drop / fail", shortLabel: "Cross" },
];

export interface IndexedActorLine {
  readonly id: string;
  readonly line: number; // 1-based line number
  readonly annotationLine?: number | undefined; // 1-based line of %% @arc actor <id>
}

export interface IndexedMessageLine {
  readonly index: number; // 1-based message index matching PositionedMessage.index
  readonly line: number; // 1-based line number
  readonly indent: string;
  readonly from: string;
  readonly arrow: string;
  readonly activationModifier: "+" | "-" | "";
  readonly to: string;
  readonly text: string;
}

export interface IndexedNoteLine {
  readonly noteIndex: number; // 0-based order matching layout.notes
  readonly line: number; // 1-based line number
  readonly indent: string;
  readonly placement: string;
  readonly participants: string;
  readonly text: string;
}

export interface IndexedFragmentLine {
  readonly fragmentIndex: number; // 0-based order
  readonly operator: string;
  readonly indent: string;
  readonly startLine: number; // 1-based
  readonly endLine: number; // 1-based
  readonly label: string;
}

export interface IndexedBoxLine {
  readonly boxIndex: number; // 0-based order matching layout.boxes
  readonly indent: string;
  readonly startLine: number; // 1-based
  readonly endLine: number; // 1-based
  readonly label: string;
}

export interface SequenceSourceIndex {
  readonly lines: ReadonlyArray<string>;
  readonly actors: ReadonlyArray<IndexedActorLine>;
  readonly messages: ReadonlyArray<IndexedMessageLine>;
  readonly notes: ReadonlyArray<IndexedNoteLine>;
  readonly fragments: ReadonlyArray<IndexedFragmentLine>;
  readonly boxes: ReadonlyArray<IndexedBoxLine>;
  readonly focalMessageLine?: number | undefined;
  readonly focalMessages: ReadonlyArray<number>;
}

const PARTICIPANT_RE =
  /^(\s*)(participant|actor|boundary|control|entity|database|collections|queue)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+(.+))?$/;

// Order longer arrow operators before shorter prefixes so `->>` matches before `->`.
// Participant IDs cannot end with `-` so greedy matching never steals the leading `-` of `-->>` or `--)`.
const ID_PAT = "[A-Za-z0-9_]+(?:[.-][A-Za-z0-9_]+)*";
const MESSAGE_RE = new RegExp(
  `^(\\s*)(${ID_PAT})\\s*(<<->>|<<-->>|-->>|->>|-->|->|--x|-x|--\\)|-\\))([+-]?)\\s*(${ID_PAT})\\s*:\\s*(.*)$`,
);

const NOTE_RE = /^(\s*)Note\s+(right of|left of|over)\s+([^:]+):\s*(.*)$/i;
const BOX_OPEN_RE = /^(\s*)box(?:\s+(.*))?$/;
const FRAGMENT_OPEN_RE = /^(\s*)(alt|opt|loop|par|critical|break|rect)\b(.*)$/;
const BLOCK_END_RE = /^(\s*)end\s*$/;
const ARC_ACTOR_RE = /^(\s*)%%\s*@arc\s+actor\s+([A-Za-z0-9_.-]+)\s+(.+)$/;
const ARC_FOCAL_MSG_RE = /^(\s*)%%\s*@arc\s+focal-message\s*:\s*(.+)$/;

/**
 * Indexes a Mermaid sequenceDiagram source string to produce a 1-based line map
 * linking every actor, message, note, and fragment to its exact source line.
 */
export const indexMermaidSequence = (source: string): SequenceSourceIndex => {
  const lines = source.split(/\r?\n/);
  const actorMap = new Map<string, { line: number; annotationLine?: number | undefined }>();
  const annotationLines = new Map<string, number>();
  const actorOrder: Array<string> = [];
  const messages: Array<IndexedMessageLine> = [];
  const notes: Array<IndexedNoteLine> = [];
  const fragments: Array<IndexedFragmentLine> = [];
  const boxes: Array<IndexedBoxLine> = [];
  const blockStack: Array<
    | { readonly kind: "fragment"; readonly index: number }
    | { readonly kind: "box"; readonly index: number }
  > = [];

  let focalMessageLine: number | undefined = undefined;
  const focalMessages: Array<number> = [];
  let msgCounter = 0;

  const ensureActor = (id: string, line: number) => {
    if (!actorMap.has(id)) {
      actorMap.set(id, { line, annotationLine: annotationLines.get(id) });
      actorOrder.push(id);
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const lineNo = i + 1;
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;

    const arcActor = ARC_ACTOR_RE.exec(raw);
    if (arcActor !== null && arcActor[2] !== undefined) {
      const id = arcActor[2];
      annotationLines.set(id, lineNo);
      const existing = actorMap.get(id);
      if (existing !== undefined) {
        existing.annotationLine = lineNo;
      }
      continue;
    }

    const arcFocal = ARC_FOCAL_MSG_RE.exec(raw);
    if (arcFocal !== null && arcFocal[2] !== undefined) {
      focalMessageLine = lineNo;
      for (const tok of arcFocal[2].split(/[,\s]+/)) {
        const n = Number(tok.trim());
        if (Number.isInteger(n) && n > 0 && !focalMessages.includes(n)) {
          focalMessages.push(n);
        }
      }
      continue;
    }

    if (trimmed.startsWith("%%")) continue;

    const part = PARTICIPANT_RE.exec(raw);
    if (part !== null && part[3] !== undefined) {
      const id = part[3];
      const existing = actorMap.get(id);
      if (existing !== undefined) {
        existing.line = lineNo;
      } else {
        actorMap.set(id, { line: lineNo, annotationLine: annotationLines.get(id) });
        actorOrder.push(id);
      }
      continue;
    }

    const note = NOTE_RE.exec(raw);
    if (
      note !== null &&
      note[1] !== undefined &&
      note[2] !== undefined &&
      note[3] !== undefined &&
      note[4] !== undefined
    ) {
      notes.push({
        noteIndex: notes.length,
        line: lineNo,
        indent: note[1],
        placement: note[2],
        participants: note[3].trim(),
        text: note[4].trim(),
      });
      continue;
    }

    const boxOpen = BOX_OPEN_RE.exec(raw);
    if (boxOpen !== null) {
      const idx = boxes.length;
      boxes.push({
        boxIndex: idx,
        indent: boxOpen[1] ?? "",
        startLine: lineNo,
        endLine: lineNo,
        label: (boxOpen[2] ?? "").trim(),
      });
      blockStack.push({ kind: "box", index: idx });
      continue;
    }

    const fragOpen = FRAGMENT_OPEN_RE.exec(raw);
    if (fragOpen !== null && fragOpen[2] !== undefined) {
      const idx = fragments.length;
      fragments.push({
        fragmentIndex: idx,
        operator: fragOpen[2],
        indent: fragOpen[1] ?? "",
        startLine: lineNo,
        endLine: lineNo,
        label: (fragOpen[3] ?? "").trim(),
      });
      blockStack.push({ kind: "fragment", index: idx });
      continue;
    }

    if (BLOCK_END_RE.test(raw)) {
      const open = blockStack.pop();
      if (open !== undefined) {
        if (open.kind === "fragment") {
          const existing = fragments[open.index];
          if (existing !== undefined) {
            fragments[open.index] = { ...existing, endLine: lineNo };
          }
        } else {
          const existing = boxes[open.index];
          if (existing !== undefined) {
            boxes[open.index] = { ...existing, endLine: lineNo };
          }
        }
      }
      continue;
    }

    const msg = MESSAGE_RE.exec(raw);
    if (
      msg !== null &&
      msg[1] !== undefined &&
      msg[2] !== undefined &&
      msg[3] !== undefined &&
      msg[4] !== undefined &&
      msg[5] !== undefined &&
      msg[6] !== undefined
    ) {
      msgCounter += 1;
      ensureActor(msg[2], lineNo);
      ensureActor(msg[5], lineNo);
      messages.push({
        index: msgCounter,
        line: lineNo,
        indent: msg[1],
        from: msg[2],
        arrow: msg[3],
        activationModifier: msg[4] === "+" || msg[4] === "-" ? msg[4] : "",
        to: msg[5],
        text: msg[6],
      });
    }
  }

  const actors: Array<IndexedActorLine> = actorOrder.map((id) => {
    const info = actorMap.get(id)!;
    return {
      id,
      line: info.line,
      annotationLine: info.annotationLine,
    };
  });

  return {
    lines,
    actors,
    messages,
    notes,
    fragments,
    boxes,
    focalMessageLine,
    focalMessages,
  };
};

export type SyncedElement =
  | { readonly kind: "actor"; readonly actorId: string; readonly line: number }
  | { readonly kind: "message"; readonly messageIndex: number; readonly line: number }
  | { readonly kind: "note"; readonly noteIndex: number; readonly line: number }
  | { readonly kind: "fragment"; readonly fragmentIndex: number; readonly line: number }
  | { readonly kind: "box"; readonly boxIndex: number; readonly line: number };

/**
 * Given a 1-based cursor line in the Mermaid editor, finds the matching canvas element.
 */
export const findElementAtLine = (
  index: SequenceSourceIndex,
  line: number,
): SyncedElement | undefined => {
  const msg = index.messages.find((m) => m.line === line);
  if (msg !== undefined) return { kind: "message", messageIndex: msg.index, line };

  const note = index.notes.find((n) => n.line === line);
  if (note !== undefined) return { kind: "note", noteIndex: note.noteIndex, line };

  const actor = index.actors.find((a) => a.line === line || a.annotationLine === line);
  if (actor !== undefined) return { kind: "actor", actorId: actor.id, line };

  const box = index.boxes.find((b) => b.startLine === line || b.endLine === line);
  if (box !== undefined) return { kind: "box", boxIndex: box.boxIndex, line };

  const frag = index.fragments.find((f) => f.startLine === line || f.endLine === line);
  if (frag !== undefined) return { kind: "fragment", fragmentIndex: frag.fragmentIndex, line };

  return undefined;
};

const rebuildMessageLine = (m: IndexedMessageLine, patch: Partial<IndexedMessageLine>): string => {
  const indent = patch.indent ?? m.indent;
  const from = patch.from ?? m.from;
  const arrow = patch.arrow ?? m.arrow;
  const mod = patch.activationModifier ?? m.activationModifier;
  const to = patch.to ?? m.to;
  const text = patch.text ?? m.text;
  return `${indent}${from}${arrow}${mod}${to}: ${text}`;
};

/**
 * Switches a message's Mermaid arrow operator (`->>`, `-->>`, `--)`, `<<->>`, `-x`).
 */
export const setMessageArrow = (
  source: string,
  messageIndex: number,
  arrow: SequenceArrowOp,
): string => {
  const idx = indexMermaidSequence(source);
  const target = idx.messages.find((m) => m.index === messageIndex);
  if (target === undefined) return source;
  const next = [...idx.lines];
  next[target.line - 1] = rebuildMessageLine(target, { arrow });
  return next.join("\n");
};

/**
 * Toggles the `+` activation shorthand on a message line (`A->>+B:` <-> `A->>B:`).
 * When turning off `+` for target `B`, also removes the first matching `-` deactivation
 * from `B` so Mermaid v13 never errors on an unmatched deactivation.
 */
export const toggleMessageActivation = (source: string, messageIndex: number): string => {
  const idx = indexMermaidSequence(source);
  const target = idx.messages.find((m) => m.index === messageIndex);
  if (target === undefined) return source;
  const nextMod: "+" | "" = target.activationModifier === "+" ? "" : "+";
  const next = [...idx.lines];
  next[target.line - 1] = rebuildMessageLine(target, { activationModifier: nextMod });

  if (nextMod === "") {
    const matchingDeact = idx.messages.find(
      (m) => m.index > target.index && m.from === target.to && m.activationModifier === "-",
    );
    if (matchingDeact !== undefined) {
      next[matchingDeact.line - 1] = rebuildMessageLine(matchingDeact, { activationModifier: "" });
    }
  }
  return next.join("\n");
};

/**
 * Updates a message's label text while preserving indentation, actors, and arrow operator.
 */
export const renameMessage = (source: string, messageIndex: number, newText: string): string => {
  const trimmed = newText.trim();
  if (trimmed.length === 0) return source;
  const idx = indexMermaidSequence(source);
  const target = idx.messages.find((m) => m.index === messageIndex);
  if (target === undefined) return source;
  const next = [...idx.lines];
  next[target.line - 1] = rebuildMessageLine(target, { text: trimmed });
  return next.join("\n");
};

/**
 * Flips a message's source and target participants.
 */
export const reverseMessageDirection = (source: string, messageIndex: number): string => {
  const idx = indexMermaidSequence(source);
  const target = idx.messages.find((m) => m.index === messageIndex);
  if (target === undefined || target.from === target.to) return source;
  const next = [...idx.lines];
  next[target.line - 1] = rebuildMessageLine(target, { from: target.to, to: target.from });
  return next.join("\n");
};

/**
 * Toggles a message index in `%% @arc focal-message: ...`.
 */
export const toggleFocalMessage = (source: string, messageIndex: number): string => {
  const idx = indexMermaidSequence(source);
  const next = [...idx.lines];
  const current = new Set(idx.focalMessages);
  if (current.has(messageIndex)) {
    current.delete(messageIndex);
  } else {
    current.add(messageIndex);
  }
  const sorted = [...current].sort((a, b) => a - b);

  if (idx.focalMessageLine !== undefined) {
    if (sorted.length === 0) {
      next.splice(idx.focalMessageLine - 1, 1);
    } else {
      next[idx.focalMessageLine - 1] = `  %% @arc focal-message: ${sorted.join(",")}`;
    }
    return next.join("\n");
  }

  if (sorted.length === 0) return source;
  const headerIdx = next.findIndex((l) => /^\s*sequenceDiagram\b/.test(l));
  const insertAt = headerIdx >= 0 ? headerIdx + 1 : 0;
  next.splice(insertAt, 0, `  %% @arc focal-message: ${sorted.join(",")}`);
  return next.join("\n");
};

/**
 * Moves a message up (`direction = -1`) or down (`direction = 1`) by swapping with its neighboring message line.
 */
export const reorderMessage = (
  source: string,
  messageIndex: number,
  direction: -1 | 1,
): { readonly source: string; readonly newIndex: number } => {
  const idx = indexMermaidSequence(source);
  const pos = idx.messages.findIndex((m) => m.index === messageIndex);
  const swapPos = pos + direction;
  if (pos < 0 || swapPos < 0 || swapPos >= idx.messages.length) {
    return { source, newIndex: messageIndex };
  }
  const a = idx.messages[pos]!;
  const b = idx.messages[swapPos]!;
  const next = [...idx.lines];
  const lineA = next[a.line - 1] ?? "";
  const lineB = next[b.line - 1] ?? "";
  // Preserve each destination line's indentation when swapping across/within blocks
  next[a.line - 1] = `${a.indent}${lineB.trimStart()}`;
  next[b.line - 1] = `${b.indent}${lineA.trimStart()}`;
  return { source: next.join("\n"), newIndex: b.index };
};

/**
 * Ensures no message or `deactivate` line tries to deactivate a participant that isn't currently active,
 * keeping Mermaid v13 strictly valid after dragging endpoints or reordering messages.
 */
const sanitizeActivations = (lines: Array<string>): Array<string> => {
  const depth = new Map<string, number>();
  const ACTIVATE_RE = /^(\s*)activate\s+([A-Za-z0-9_.-]+)\s*$/;
  const DEACTIVATE_RE = /^(\s*)deactivate\s+([A-Za-z0-9_.-]+)\s*$/;

  const out: Array<string> = [];
  for (const raw of lines) {
    const act = ACTIVATE_RE.exec(raw);
    if (act !== null && act[2] !== undefined) {
      depth.set(act[2], (depth.get(act[2]) ?? 0) + 1);
      out.push(raw);
      continue;
    }
    const deact = DEACTIVATE_RE.exec(raw);
    if (deact !== null && deact[2] !== undefined) {
      const cur = depth.get(deact[2]) ?? 0;
      if (cur > 0) {
        depth.set(deact[2], cur - 1);
        out.push(raw);
      }
      continue;
    }
    const msg = MESSAGE_RE.exec(raw);
    if (
      msg !== null &&
      msg[1] !== undefined &&
      msg[2] !== undefined &&
      msg[3] !== undefined &&
      msg[4] !== undefined &&
      msg[5] !== undefined &&
      msg[6] !== undefined
    ) {
      const from = msg[2];
      const mod = msg[4];
      const to = msg[5];
      if (mod === "+") {
        depth.set(to, (depth.get(to) ?? 0) + 1);
        out.push(raw);
      } else if (mod === "-") {
        const cur = depth.get(from) ?? 0;
        if (cur > 0) {
          depth.set(from, cur - 1);
          out.push(raw);
        } else {
          out.push(`${msg[1]}${from}${msg[3]}${to}: ${msg[6]}`);
        }
      } else {
        out.push(raw);
      }
      continue;
    }
    out.push(raw);
  }
  return out;
};

/**
 * Reconnects either the source ("from") or target ("to") endpoint of a message to any actor
 * (including creating or breaking a self-loop) while keeping Mermaid activations valid.
 */
export const retargetMessageEndpoint = (
  source: string,
  messageIndex: number,
  end: "from" | "to",
  newActorId: string,
): string => {
  const idx = indexMermaidSequence(source);
  const target = idx.messages.find((m) => m.index === messageIndex);
  if (target === undefined) return source;
  if (end === "from" && target.from === newActorId) return source;
  if (end === "to" && target.to === newActorId) return source;

  const next = [...idx.lines];
  const nextFrom = end === "from" ? newActorId : target.from;
  const nextTo = end === "to" ? newActorId : target.to;
  // Self-loops shouldn't carry +/- activation shorthands
  const nextMod = nextFrom === nextTo ? "" : target.activationModifier;
  next[target.line - 1] = rebuildMessageLine(target, {
    from: nextFrom,
    to: nextTo,
    activationModifier: nextMod,
  });
  return sanitizeActivations(next).join("\n");
};

/**
 * Moves a message directly to another 1-based message slot (`targetMessageIndex`).
 */
export const moveMessageToIndex = (
  source: string,
  fromMessageIndex: number,
  targetMessageIndex: number,
): { readonly source: string; readonly newIndex: number } => {
  if (fromMessageIndex === targetMessageIndex) {
    return { source, newIndex: fromMessageIndex };
  }
  let cur = source;
  let curIdx = fromMessageIndex;
  const step: -1 | 1 = targetMessageIndex > fromMessageIndex ? 1 : -1;
  while (curIdx !== targetMessageIndex) {
    const res = reorderMessage(cur, curIdx, step);
    if (res.newIndex === curIdx) break;
    cur = res.source;
    curIdx = res.newIndex;
  }
  const sanitized = sanitizeActivations(cur.split(/\r?\n/)).join("\n");
  return { source: sanitized, newIndex: curIdx };
};

/**
 * Moves an actor column directly to `targetColumnIndex` (0-based) by stepping its participant declaration.
 */
export const moveActorToIndex = (
  source: string,
  actorId: string,
  targetColumnIndex: number,
): string => {
  const idx = indexMermaidSequence(source);
  const currentPos = idx.actors.findIndex((a) => a.id === actorId);
  if (currentPos < 0 || targetColumnIndex < 0 || targetColumnIndex >= idx.actors.length) {
    return source;
  }
  if (currentPos === targetColumnIndex) return source;
  let cur = source;
  const dir: -1 | 1 = targetColumnIndex > currentPos ? 1 : -1;
  const steps = Math.abs(targetColumnIndex - currentPos);
  for (let s = 0; s < steps; s++) {
    const next = reorderActor(cur, actorId, dir);
    if (next === cur) break;
    cur = next;
  }
  return cur;
};

/**
 * Deletes a message line from the Mermaid source and sanitizes any orphaned activations.
 */
export const deleteMessage = (source: string, messageIndex: number): string => {
  const idx = indexMermaidSequence(source);
  const target = idx.messages.find((m) => m.index === messageIndex);
  if (target === undefined) return source;
  const next = [...idx.lines];
  next.splice(target.line - 1, 1);
  return sanitizeActivations(next).join("\n");
};

/**
 * Inserts a new Mermaid message between two actors (supports self-loops when fromId === toId).
 */
export const insertMessage = (
  source: string,
  fromId: string,
  toId: string,
  arrow: SequenceArrowOp,
  text: string,
  afterMessageIndex?: number | undefined,
): { readonly source: string; readonly insertedIndex: number; readonly line: number } => {
  const idx = indexMermaidSequence(source);
  const next = [...idx.lines];
  const cleanText = text.trim().length > 0 ? text.trim() : fromId === toId ? "Self check" : "Request";

  let insertAt = next.length;
  let indent = "  ";
  let insertedIndex = idx.messages.length + 1;

  if (afterMessageIndex !== undefined) {
    const anchor = idx.messages.find((m) => m.index === afterMessageIndex);
    if (anchor !== undefined) {
      insertAt = anchor.line;
      indent = anchor.indent;
      insertedIndex = anchor.index + 1;
    }
  } else if (idx.messages.length > 0) {
    const last = idx.messages[idx.messages.length - 1]!;
    insertAt = last.line;
    indent = last.indent;
  }

  // Trim trailing empty lines if appending at end
  while (insertAt === next.length && insertAt > 0 && (next[insertAt - 1] ?? "").trim() === "") {
    insertAt -= 1;
  }

  const newLine = `${indent}${fromId}${arrow}${toId}: ${cleanText}`;
  next.splice(insertAt, 0, newLine);
  return { source: next.join("\n"), insertedIndex, line: insertAt + 1 };
};

/**
 * Inserts a new participant declaration (plus optional `%% @arc actor` role/tag comment).
 */
export const addActor = (
  source: string,
  options?: {
    readonly id?: string | undefined;
    readonly label?: string | undefined;
    readonly role?: ActorRole | undefined;
    readonly tag?: string | undefined;
  },
): { readonly source: string; readonly actorId: string; readonly line: number } => {
  const idx = indexMermaidSequence(source);
  const existingIds = new Set(idx.actors.map((a) => a.id));

  let id = options?.id?.replace(/[^A-Za-z0-9_]/g, "") ?? "";
  if (id.length === 0 || existingIds.has(id)) {
    let n = idx.actors.length + 1;
    while (existingIds.has(`Svc${n}`)) n += 1;
    id = `Svc${n}`;
  }
  const label = options?.label?.trim() || `Service ${idx.actors.length + 1}`;
  const role: ActorRole = options?.role ?? "backend";
  const tag = options?.tag?.trim() || "SERVICE";

  const next = [...idx.lines];
  // Insert right after the last explicit participant declaration, or right after sequenceDiagram header
  let lastDeclIdx = -1;
  for (let i = 0; i < next.length; i++) {
    const line = next[i] ?? "";
    if (PARTICIPANT_RE.test(line)) lastDeclIdx = i;
  }
  let insertAt: number;
  if (lastDeclIdx >= 0) {
    insertAt = lastDeclIdx + 1;
  } else {
    const headerIdx = next.findIndex((l) => /^\s*sequenceDiagram\b/.test(l));
    insertAt = headerIdx >= 0 ? headerIdx + 1 : 0;
  }

  const participantLine = `  participant ${id} as ${label}`;
  next.splice(insertAt, 0, participantLine);

  // Also add an @arc actor annotation right below existing @arc actor lines if role != backend or tag provided
  const arcLine = `  %% @arc actor ${id} role=${role} tag=${tag}`;
  let lastArcIdx = -1;
  for (let i = 0; i < next.length; i++) {
    if (ARC_ACTOR_RE.test(next[i] ?? "")) lastArcIdx = i;
  }
  if (lastArcIdx >= 0) {
    next.splice(lastArcIdx + 1, 0, arcLine);
  } else {
    next.splice(insertAt + 1, 0, arcLine);
  }

  return { source: next.join("\n"), actorId: id, line: insertAt + 1 };
};

/**
 * Sets or updates the `role=` metadata for an actor via `%% @arc actor <id> ...`.
 */
export const setActorRole = (source: string, actorId: string, role: ActorRole): string => {
  const idx = indexMermaidSequence(source);
  const actor = idx.actors.find((a) => a.id === actorId);
  const next = [...idx.lines];

  if (actor?.annotationLine !== undefined) {
    const existing = next[actor.annotationLine - 1] ?? "";
    if (/\brole=[A-Za-z0-9_-]+/.test(existing)) {
      next[actor.annotationLine - 1] = existing.replace(/\brole=[A-Za-z0-9_-]+/, `role=${role}`);
    } else {
      next[actor.annotationLine - 1] = `${existing} role=${role}`;
    }
    return next.join("\n");
  }

  const headerIdx = next.findIndex((l) => /^\s*sequenceDiagram\b/.test(l));
  const insertAt = actor !== undefined ? actor.line : headerIdx >= 0 ? headerIdx + 1 : 0;
  next.splice(insertAt, 0, `  %% @arc actor ${actorId} role=${role}`);
  return next.join("\n");
};

/**
 * Renames an actor's display label (`participant ID as New Label`).
 */
export const renameActor = (source: string, actorId: string, newLabel: string): string => {
  const clean = newLabel.trim();
  if (clean.length === 0) return source;
  const idx = indexMermaidSequence(source);
  const next = [...idx.lines];

  for (let i = 0; i < next.length; i++) {
    const raw = next[i] ?? "";
    const match = PARTICIPANT_RE.exec(raw);
    if (match !== null && match[3] === actorId) {
      const indent = match[1] ?? "  ";
      const kind = match[2] ?? "participant";
      next[i] = `${indent}${kind} ${actorId} as ${clean}`;
      return next.join("\n");
    }
  }

  // Actor was implicit (no participant line yet) -> insert an explicit participant line
  const headerIdx = next.findIndex((l) => /^\s*sequenceDiagram\b/.test(l));
  const insertAt = headerIdx >= 0 ? headerIdx + 1 : 0;
  next.splice(insertAt, 0, `  participant ${actorId} as ${clean}`);
  return next.join("\n");
};

/**
 * Reorders two adjacent actors horizontally by swapping their participant declaration lines.
 */
export const reorderActor = (source: string, actorId: string, direction: -1 | 1): string => {
  const idx = indexMermaidSequence(source);
  const next = [...idx.lines];
  const declLines: Array<{ readonly id: string; readonly lineIdx: number }> = [];
  for (let i = 0; i < next.length; i++) {
    const m = PARTICIPANT_RE.exec(next[i] ?? "");
    if (m !== null && m[3] !== undefined) {
      declLines.push({ id: m[3], lineIdx: i });
    }
  }
  const pos = declLines.findIndex((d) => d.id === actorId);
  const swapPos = pos + direction;
  if (pos < 0 || swapPos < 0 || swapPos >= declLines.length) return source;

  const a = declLines[pos]!;
  const b = declLines[swapPos]!;
  const tmp = next[a.lineIdx]!;
  next[a.lineIdx] = next[b.lineIdx]!;
  next[b.lineIdx] = tmp;
  return next.join("\n");
};

/**
 * Deletes an actor declaration, its `@arc actor` line, any messages referencing it,
 * any notes solely attached to it, and sanitizes orphaned activations.
 */
export const deleteActor = (source: string, actorId: string): string => {
  const lines = source.split(/\r?\n/);
  const filtered: Array<string> = [];
  for (const raw of lines) {
    const part = PARTICIPANT_RE.exec(raw);
    if (part !== null && part[3] === actorId) continue;
    const arc = ARC_ACTOR_RE.exec(raw);
    if (arc !== null && arc[2] === actorId) continue;
    const msg = MESSAGE_RE.exec(raw);
    if (msg !== null && (msg[2] === actorId || msg[5] === actorId)) continue;
    const note = NOTE_RE.exec(raw);
    if (note !== null && note[3] !== undefined) {
      const ids = note[3]
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s !== actorId);
      if (ids.length === 0) continue;
      if (ids.length !== note[3].split(",").length) {
        filtered.push(`${note[1] ?? ""}Note ${note[2] ?? "over"} ${ids.join(",")}: ${note[4] ?? ""}`);
        continue;
      }
    }
    const actStmt = /^\s*(?:activate|deactivate)\s+([A-Za-z0-9_.-]+)\s*$/i.exec(raw);
    if (actStmt !== null && actStmt[1] === actorId) continue;
    filtered.push(raw);
  }
  return sanitizeActivations(filtered).join("\n");
};

/**
 * Inserts a valid Mermaid fragment (`alt` / `opt` / `loop`) containing a starter message.
 */
export const insertFragment = (
  source: string,
  operator: "alt" | "opt" | "loop",
  label?: string | undefined,
): { readonly source: string; readonly line: number } => {
  const idx = indexMermaidSequence(source);
  const next = [...idx.lines];
  const first = idx.actors[0]?.id ?? "A";
  const second = idx.actors[1]?.id ?? first;
  const guard =
    label?.trim() ||
    (operator === "alt"
      ? "200 OK"
      : operator === "loop"
        ? "Retry up to 3x"
        : "Cache miss");

  let insertAt = next.length;
  while (insertAt > 0 && (next[insertAt - 1] ?? "").trim() === "") {
    insertAt -= 1;
  }

  const block =
    operator === "alt"
      ? [
          `  alt ${guard}`,
          `    ${first}->>${second}: Handle success`,
          `  else Error`,
          `    ${second}--x${first}: Return failure`,
          `  end`,
        ]
      : [`  ${operator} ${guard}`, `    ${first}->>${second}: Process step`, `  end`];

  next.splice(insertAt, 0, ...block);
  return { source: next.join("\n"), line: insertAt + 1 };
};

/**
 * Wraps the first two top-level participant declarations in a Mermaid `box <label> ... end` group.
 */
export const insertActorBox = (
  source: string,
  label = "Core Group",
): { readonly source: string; readonly line: number } => {
  const lines = source.split(/\r?\n/);
  const declIndexes: Array<number> = [];
  let inBox = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = (lines[i] ?? "").trim();
    if (/^box\b/i.test(trimmed)) inBox = true;
    else if (inBox && /^end\s*$/i.test(trimmed)) inBox = false;
    else if (!inBox && PARTICIPANT_RE.test(lines[i] ?? "")) {
      declIndexes.push(i);
      if (declIndexes.length === 2) break;
    }
  }
  if (declIndexes.length === 0) {
    return { source, line: 1 };
  }
  const start = declIndexes[0]!;
  const end = declIndexes[declIndexes.length - 1]!;
  const wrapped = lines.slice(start, end + 1).map((l) => `  ${l}`);
  const next = [...lines];
  next.splice(start, end - start + 1, `  box ${label}`, ...wrapped, `  end`);
  return { source: next.join("\n"), line: start + 1 };
};

/**
 * Inserts a Mermaid Note over an actor at a specific timeline slot:
 * - `afterMessageIndex === 0`: before the first message
 * - `afterMessageIndex > 0`: right after message `afterMessageIndex`
 * - `undefined`: at the bottom of the sequence
 */
export const insertNote = (
  source: string,
  actorId: string,
  text = "Add note details",
  afterMessageIndex?: number | undefined,
): { readonly source: string; readonly line: number; readonly noteIndex: number } => {
  const idx = indexMermaidSequence(source);
  const next = [...idx.lines];
  let insertAt = next.length;
  let indent = "  ";

  if (afterMessageIndex === 0 && idx.messages.length > 0) {
    const first = idx.messages[0]!;
    insertAt = first.line - 1;
    indent = first.indent;
  } else if (afterMessageIndex !== undefined && afterMessageIndex > 0) {
    const anchor = idx.messages.find((m) => m.index === afterMessageIndex);
    if (anchor !== undefined) {
      insertAt = anchor.line;
      indent = anchor.indent;
    }
  } else {
    while (insertAt > 0 && (next[insertAt - 1] ?? "").trim() === "") {
      insertAt -= 1;
    }
  }

  const targetId = actorId || idx.actors[0]?.id || "A";
  next.splice(insertAt, 0, `${indent}Note over ${targetId}: ${text}`);
  const nextSource = next.join("\n");
  const insertedLine = insertAt + 1;
  const newIdx = indexMermaidSequence(nextSource);
  const noteIndex = Math.max(
    0,
    newIdx.notes.findIndex((n) => n.line === insertedLine),
  );
  return { source: nextSource, line: insertedLine, noteIndex };
};

/**
 * Moves a Note one step up (`direction = -1`) or down (`direction = 1`) along the timeline.
 */
export const moveNoteVertical = (
  source: string,
  noteIndex: number,
  direction: -1 | 1,
): { readonly source: string; readonly newNoteIndex: number } => {
  const idx = indexMermaidSequence(source);
  const target = idx.notes.find((n) => n.noteIndex === noteIndex);
  if (target === undefined) return { source, newNoteIndex: noteIndex };

  const lines = [...idx.lines];
  const curIdx = target.line - 1;
  const noteLine = lines[curIdx]!;

  // Find first body line (after sequenceDiagram & participant/box declarations)
  let bodyStart = 0;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    if (
      /^\s*sequenceDiagram\b/.test(raw) ||
      /^\s*autonumber\b/.test(raw) ||
      /^\s*%%/.test(raw) ||
      PARTICIPANT_RE.test(raw) ||
      BOX_OPEN_RE.test(raw)
    ) {
      bodyStart = i + 1;
    }
    if (idx.boxes.some((b) => b.endLine - 1 === i)) {
      bodyStart = Math.max(bodyStart, i + 1);
    }
  }

  let destIdx = curIdx + direction;
  while (destIdx >= bodyStart && destIdx < lines.length && (lines[destIdx] ?? "").trim() === "") {
    destIdx += direction;
  }
  if (destIdx < bodyStart || destIdx >= lines.length) {
    return { source, newNoteIndex: noteIndex };
  }

  // Adjust indentation to match destination context
  const destIndent = /^(\s*)/.exec(lines[destIdx] ?? "")?.[1] ?? "  ";
  const movedLine = `${destIndent}${noteLine.trimStart()}`;
  lines.splice(curIdx, 1);
  lines.splice(destIdx, 0, movedLine);
  const nextSource = lines.join("\n");
  const newIdx = indexMermaidSequence(nextSource);
  const newNoteIndex = Math.max(
    0,
    newIdx.notes.findIndex((n) => n.line === destIdx + 1),
  );
  return { source: nextSource, newNoteIndex };
};

/**
 * Shifts a Note horizontally to the previous (`-1`) or next (`1`) actor lifeline.
 */
export const moveNoteHorizontal = (
  source: string,
  noteIndex: number,
  direction: -1 | 1,
): string => {
  const idx = indexMermaidSequence(source);
  const target = idx.notes.find((n) => n.noteIndex === noteIndex);
  if (target === undefined || idx.actors.length === 0) return source;
  const primaryId = target.participants.split(",")[0]?.trim() ?? "";
  const curPos = idx.actors.findIndex((a) => a.id === primaryId);
  if (curPos < 0) return source;
  const nextPos = curPos + direction;
  if (nextPos < 0 || nextPos >= idx.actors.length) return source;
  const nextActorId = idx.actors[nextPos]!.id;
  const next = [...idx.lines];
  next[target.line - 1] = `${target.indent}Note over ${nextActorId}: ${target.text}`;
  return next.join("\n");
};

/**
 * Moves a Note directly to any actor lifeline AND any vertical timeline slot (`afterMessageIndex`).
 */
export const moveNoteToPosition = (
  source: string,
  noteIndex: number,
  targetActorId: string,
  afterMessageIndex: number,
): { readonly source: string; readonly newNoteIndex: number } => {
  const idx = indexMermaidSequence(source);
  const target = idx.notes.find((n) => n.noteIndex === noteIndex);
  if (target === undefined) return { source, newNoteIndex: noteIndex };

  // Remove note first, then re-insert at the desired actor & vertical slot
  const withoutNote = deleteNote(source, noteIndex);
  const inserted = insertNote(withoutNote, targetActorId, target.text, afterMessageIndex);
  return { source: inserted.source, newNoteIndex: inserted.noteIndex };
};

/**
 * Updates a note's text by its 0-based note index.
 */
export const renameNote = (source: string, noteIndex: number, newText: string): string => {
  const clean = newText.trim();
  if (clean.length === 0) return source;
  const idx = indexMermaidSequence(source);
  const target = idx.notes.find((n) => n.noteIndex === noteIndex);
  if (target === undefined) return source;
  const next = [...idx.lines];
  next[target.line - 1] = `${target.indent}Note ${target.placement} ${target.participants}: ${clean}`;
  return next.join("\n");
};

/**
 * Deletes a note line by its 0-based note index.
 */
export const deleteNote = (source: string, noteIndex: number): string => {
  const idx = indexMermaidSequence(source);
  const target = idx.notes.find((n) => n.noteIndex === noteIndex);
  if (target === undefined) return source;
  const next = [...idx.lines];
  next.splice(target.line - 1, 1);
  return next.join("\n");
};

/**
 * Renames a Mermaid `box <label>` container by its 0-based box index.
 */
export const renameBox = (source: string, boxIndex: number, newLabel: string): string => {
  const clean = newLabel.trim();
  if (clean.length === 0) return source;
  const idx = indexMermaidSequence(source);
  const target = idx.boxes.find((b) => b.boxIndex === boxIndex);
  if (target === undefined) return source;
  const next = [...idx.lines];
  next[target.startLine - 1] = `${target.indent}box ${clean}`;
  return next.join("\n");
};

/**
 * Unwraps a Mermaid `box ... end` group while preserving all participants inside it,
 * and cleans up any `%% @arc box <boxIndex> ...` bounds override comment.
 */
export const unwrapBox = (source: string, boxIndex: number): string => {
  const idx = indexMermaidSequence(source);
  const target = idx.boxes.find((b) => b.boxIndex === boxIndex);
  if (target === undefined) return source;
  const next = [...idx.lines];
  if (target.endLine > target.startLine) {
    for (let lineIdx = target.startLine; lineIdx < target.endLine - 1; lineIdx++) {
      const line = next[lineIdx] ?? "";
      next[lineIdx] = line.startsWith("  ") ? line.slice(2) : line;
    }
    next.splice(target.endLine - 1, 1);
  }
  next.splice(target.startLine - 1, 1);
  // Remove override for removed box and decrement higher box override indices
  const boxOverrideRe = /^(\s*%%\s*@arc\s+box\s+)(\d+)(\s+.+)$/i;
  const cleaned: Array<string> = [];
  for (const line of next) {
    const m = boxOverrideRe.exec(line);
    if (m !== null) {
      const n = Number.parseInt(m[2] ?? "", 10);
      if (n === boxIndex) continue;
      if (n > boxIndex) {
        cleaned.push(`${m[1]}${n - 1}${m[3]}`);
        continue;
      }
    }
    cleaned.push(line);
  }
  return cleaned.join("\n");
};

export interface BoxBoundsInput {
  readonly x?: number | undefined;
  readonly y?: number | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}

/**
 * Updates which participants belong inside a Mermaid `box ... end` block so the Mermaid source
 * stays 100% in sync when a user stretches or shrinks a box horizontally across lifelines.
 * Preserves column ordering, `participant`/`actor`/`database`/`queue` kinds, `as` labels, and other boxes.
 */
export const setBoxParticipants = (
  source: string,
  boxIndex: number,
  memberIds: ReadonlyArray<string>,
): string => {
  const idx = indexMermaidSequence(source);
  const targetBox = idx.boxes.find((b) => b.boxIndex === boxIndex);
  if (targetBox === undefined || targetBox.endLine <= targetBox.startLine) return source;

  // Map every actor to its column index, declaration line index (0-based), and owning box (if any)
  const colIndexById = new Map<string, number>();
  idx.actors.forEach((a, i) => colIndexById.set(a.id, i));

  const declLineIdxById = new Map<string, number>();
  const declTextById = new Map<string, string>();
  for (let i = 0; i < idx.lines.length; i++) {
    const m = PARTICIPANT_RE.exec(idx.lines[i] ?? "");
    if (m !== null && m[3] !== undefined) {
      declLineIdxById.set(m[3], i);
      declTextById.set(m[3], (idx.lines[i] ?? "").trim());
    }
  }

  // Actors owned by OTHER boxes cannot be stolen by this box
  const otherBoxActorIds = new Set<string>();
  const currentTargetBoxActorIds = new Set<string>();
  for (const b of idx.boxes) {
    for (let li = b.startLine; li < b.endLine - 1; li++) {
      const m = PARTICIPANT_RE.exec(idx.lines[li] ?? "");
      if (m !== null && m[3] !== undefined) {
        if (b.boxIndex === boxIndex) {
          currentTargetBoxActorIds.add(m[3]);
        } else {
          otherBoxActorIds.add(m[3]);
        }
      }
    }
  }

  // Filter requested members to valid actors not in other boxes, sorted by column order
  const validCols = memberIds
    .filter((id) => colIndexById.has(id) && !otherBoxActorIds.has(id))
    .map((id) => colIndexById.get(id)!)
    .sort((a, b) => a - b);

  if (validCols.length === 0) return source;

  const spanStart = validCols[0]!;
  const spanEnd = validCols[validCols.length - 1]!;

  // Mermaid `box` must wrap a contiguous span of participants without swallowing another box's actors.
  // If another box sits strictly between spanStart and spanEnd, trim to the contiguous segment
  // that overlaps currentTargetBoxActorIds (or starts from spanStart).
  const desiredIds: Array<string> = [];
  for (let c = spanStart; c <= spanEnd; c++) {
    const id = idx.actors[c]!.id;
    if (otherBoxActorIds.has(id)) {
      // Stop expanding across another box boundary
      if (desiredIds.some((d) => currentTargetBoxActorIds.has(d))) break;
      desiredIds.length = 0;
      continue;
    }
    desiredIds.push(id);
  }
  if (desiredIds.length === 0) return source;

  // Check if membership is already identical
  const currentOrdered = idx.actors
    .map((a) => a.id)
    .filter((id) => currentTargetBoxActorIds.has(id));
  if (
    currentOrdered.length === desiredIds.length &&
    currentOrdered.every((id, i) => id === desiredIds[i])
  ) {
    return source;
  }

  const desiredSet = new Set(desiredIds);
  const firstDesiredCol = colIndexById.get(desiredIds[0]!)!;
  const lastDesiredCol = colIndexById.get(desiredIds[desiredIds.length - 1]!)!;

  // Actors leaving the box to the left or right (keep original order)
  const leavingLeft: Array<string> = [];
  const leavingRight: Array<string> = [];
  for (const id of currentOrdered) {
    if (desiredSet.has(id)) continue;
    const col = colIndexById.get(id)!;
    if (col < firstDesiredCol) {
      leavingLeft.push(id);
    } else if (col > lastDesiredCol) {
      leavingRight.push(id);
    }
  }

  // Lines outside targetBox that belong to actors moving INTO targetBox will be removed from outside
  const removeOutsideLineIndices = new Set<number>();
  for (const id of desiredIds) {
    if (currentTargetBoxActorIds.has(id)) continue;
    const li = declLineIdxById.get(id);
    if (li !== undefined && (li < targetBox.startLine - 1 || li > targetBox.endLine - 1)) {
      removeOutsideLineIndices.add(li);
    }
  }

  const outerIndent = targetBox.indent;
  const innerIndent = `${outerIndent}  `;
  const declFor = (id: string) => declTextById.get(id) ?? `participant ${id}`;

  const replacementLines: Array<string> = [
    ...leavingLeft.map((id) => `${outerIndent}${declFor(id)}`),
    idx.lines[targetBox.startLine - 1]!,
    ...desiredIds.map((id) => `${innerIndent}${declFor(id)}`),
    idx.lines[targetBox.endLine - 1]!,
    ...leavingRight.map((id) => `${outerIndent}${declFor(id)}`),
  ];

  const out: Array<string> = [];
  for (let i = 0; i < idx.lines.length; i++) {
    if (i === targetBox.startLine - 1) {
      out.push(...replacementLines);
      i = targetBox.endLine - 1;
      continue;
    }
    if (removeOutsideLineIndices.has(i)) {
      continue;
    }
    out.push(idx.lines[i]!);
  }

  return out.join("\n");
};

/**
 * Sets or updates custom bounds for a Mermaid `box` via a valid `%% @arc box <idx> ...` comment.
 * Only writes defined axes (so vertical-only `y=... h=...` keeps horizontal auto-fit synced to Mermaid).
 */
export const setBoxBounds = (
  source: string,
  boxIndex: number,
  bounds: BoxBoundsInput,
): string => {
  const parts: Array<string> = [];
  if (bounds.x !== undefined) parts.push(`x=${Math.max(8, Math.round(bounds.x))}`);
  if (bounds.y !== undefined) parts.push(`y=${Math.max(8, Math.round(bounds.y))}`);
  if (bounds.width !== undefined) parts.push(`w=${Math.max(80, Math.round(bounds.width))}`);
  if (bounds.height !== undefined) parts.push(`h=${Math.max(48, Math.round(bounds.height))}`);
  if (parts.length === 0) return clearBoxBounds(source, boxIndex);

  const lines = source.split(/\r?\n/);
  const lineText = `  %% @arc box ${boxIndex} ${parts.join(" ")}`;
  const exactRe = new RegExp(`^\\s*%%\\s*@arc\\s+box\\s+${boxIndex}\\s+`, "i");

  for (let i = 0; i < lines.length; i++) {
    if (exactRe.test(lines[i] ?? "")) {
      lines[i] = lineText;
      return lines.join("\n");
    }
  }

  // Insert right after the last %% @arc line (or right after sequenceDiagram header)
  let insertAt = 1;
  for (let i = 0; i < lines.length; i++) {
    const t = (lines[i] ?? "").trim();
    if (/^sequenceDiagram\b/i.test(t)) {
      insertAt = i + 1;
    } else if (/^%%\s*@arc\b/i.test(t)) {
      insertAt = i + 1;
    }
  }
  lines.splice(insertAt, 0, lineText);
  return lines.join("\n");
};

/**
 * Removes custom bounds for a Mermaid `box` so it snaps back to automatic participant fit.
 */
export const clearBoxBounds = (source: string, boxIndex: number): string => {
  const exactRe = new RegExp(`^\\s*%%\\s*@arc\\s+box\\s+${boxIndex}\\s+`, "i");
  const lines = source.split(/\r?\n/);
  const filtered = lines.filter((line) => !exactRe.test(line));
  return filtered.length === lines.length ? source : filtered.join("\n");
};

/**
 * Renames a fragment's guard label (`loop <label>`, `alt <label>`, `opt <label>`).
 */
export const renameFragment = (source: string, fragmentIndex: number, newLabel: string): string => {
  const clean = newLabel.trim();
  if (clean.length === 0) return source;
  const idx = indexMermaidSequence(source);
  const target = idx.fragments.find((f) => f.fragmentIndex === fragmentIndex);
  if (target === undefined) return source;
  const next = [...idx.lines];
  next[target.startLine - 1] = `${target.indent}${target.operator} ${clean}`;
  return next.join("\n");
};

/**
 * Switches a fragment's operator (`alt`, `opt`, `loop`) while keeping its guard text.
 */
export const setFragmentOperator = (
  source: string,
  fragmentIndex: number,
  operator: "alt" | "opt" | "loop",
): string => {
  const idx = indexMermaidSequence(source);
  const target = idx.fragments.find((f) => f.fragmentIndex === fragmentIndex);
  if (target === undefined) return source;
  const next = [...idx.lines];
  next[target.startLine - 1] =
    target.label.length > 0
      ? `${target.indent}${operator} ${target.label}`
      : `${target.indent}${operator}`;
  return next.join("\n");
};

/**
 * Unwraps a fragment (`loop`/`opt`/`alt` ... `end`) while preserving inner statements.
 */
export const unwrapFragment = (source: string, fragmentIndex: number): string => {
  const idx = indexMermaidSequence(source);
  const target = idx.fragments.find((f) => f.fragmentIndex === fragmentIndex);
  if (target === undefined) return source;
  const next = [...idx.lines];
  if (target.endLine > target.startLine) {
    for (let lineIdx = target.startLine; lineIdx < target.endLine - 1; lineIdx++) {
      const line = next[lineIdx] ?? "";
      next[lineIdx] = line.startsWith("  ") ? line.slice(2) : line;
    }
    next.splice(target.endLine - 1, 1);
  }
  next.splice(target.startLine - 1, 1);
  return next.join("\n");
};
