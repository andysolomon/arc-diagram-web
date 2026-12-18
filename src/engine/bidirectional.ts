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
const FRAGMENT_OPEN_RE = /^(\s*)(alt|opt|loop|par|critical|break|rect)\b(.*)$/;
const FRAGMENT_END_RE = /^(\s*)end\s*$/;
const ARC_ACTOR_RE = /^(\s*)%%\s*@arc\s+actor\s+([A-Za-z0-9_.-]+)\s+(.+)$/;
const ARC_FOCAL_MSG_RE = /^(\s*)%%\s*@arc\s+focal-message\s*:\s*(.+)$/;

/**
 * Indexes a Mermaid sequenceDiagram source string to produce a 1-based line map
 * linking every actor, message, note, and fragment to its exact source line.
 */
export const indexMermaidSequence = (source: string): SequenceSourceIndex => {
  const lines = source.split(/\r?\n/);
  const actorMap = new Map<string, { line: number; annotationLine?: number }>();
  const actorOrder: Array<string> = [];
  const messages: Array<IndexedMessageLine> = [];
  const notes: Array<IndexedNoteLine> = [];
  const fragments: Array<IndexedFragmentLine> = [];
  const fragmentStack: Array<{
    readonly fragmentIndex: number;
    readonly operator: string;
    readonly startLine: number;
    readonly label: string;
  }> = [];

  let focalMessageLine: number | undefined = undefined;
  const focalMessages: Array<number> = [];
  let msgCounter = 0;

  const ensureActor = (id: string, line: number) => {
    if (!actorMap.has(id)) {
      actorMap.set(id, { line });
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
      const existing = actorMap.get(id);
      if (existing !== undefined) {
        existing.annotationLine = lineNo;
      } else {
        actorMap.set(id, { line: lineNo, annotationLine: lineNo });
        actorOrder.push(id);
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
        actorMap.set(id, { line: lineNo });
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

    const fragOpen = FRAGMENT_OPEN_RE.exec(raw);
    if (fragOpen !== null && fragOpen[2] !== undefined) {
      const idx = fragments.length;
      const entry = {
        fragmentIndex: idx,
        operator: fragOpen[2],
        startLine: lineNo,
        label: (fragOpen[3] ?? "").trim(),
      };
      fragments.push({
        fragmentIndex: idx,
        operator: entry.operator,
        startLine: lineNo,
        endLine: lineNo,
        label: entry.label,
      });
      fragmentStack.push(entry);
      continue;
    }

    if (FRAGMENT_END_RE.test(raw)) {
      const open = fragmentStack.pop();
      if (open !== undefined) {
        const existing = fragments[open.fragmentIndex];
        if (existing !== undefined) {
          fragments[open.fragmentIndex] = { ...existing, endLine: lineNo };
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
    focalMessageLine,
    focalMessages,
  };
};

export type SyncedElement =
  | { readonly kind: "actor"; readonly actorId: string; readonly line: number }
  | { readonly kind: "message"; readonly messageIndex: number; readonly line: number }
  | { readonly kind: "note"; readonly noteIndex: number; readonly line: number }
  | { readonly kind: "fragment"; readonly fragmentIndex: number; readonly line: number };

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
 * Deletes a message line from the Mermaid source.
 */
export const deleteMessage = (source: string, messageIndex: number): string => {
  const idx = indexMermaidSequence(source);
  const target = idx.messages.find((m) => m.index === messageIndex);
  if (target === undefined) return source;
  const next = [...idx.lines];
  next.splice(target.line - 1, 1);
  return next.join("\n");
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
 * Deletes an actor declaration, its `@arc actor` line, and any messages referencing it.
 */
export const deleteActor = (source: string, actorId: string): string => {
  const lines = source.split(/\r?\n/);
  const filtered = lines.filter((raw) => {
    const part = PARTICIPANT_RE.exec(raw);
    if (part !== null && part[3] === actorId) return false;
    const arc = ARC_ACTOR_RE.exec(raw);
    if (arc !== null && arc[2] === actorId) return false;
    const msg = MESSAGE_RE.exec(raw);
    if (msg !== null && (msg[2] === actorId || msg[5] === actorId)) return false;
    return true;
  });
  return filtered.join("\n");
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
 * Inserts a Mermaid Note over an actor.
 */
export const insertNote = (
  source: string,
  actorId: string,
  text = "Add note details",
): { readonly source: string; readonly line: number } => {
  const idx = indexMermaidSequence(source);
  const next = [...idx.lines];
  let insertAt = next.length;
  while (insertAt > 0 && (next[insertAt - 1] ?? "").trim() === "") {
    insertAt -= 1;
  }
  const targetId = actorId || idx.actors[0]?.id || "A";
  next.splice(insertAt, 0, `  Note over ${targetId}: ${text}`);
  return { source: next.join("\n"), line: insertAt + 1 };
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
