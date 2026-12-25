import { Effect } from "effect";
import { CuratedRenderUnsupportedError } from "../../errors.ts";
import type { ArcAnnotations } from "../../parser/annotations.ts";
import type { ActorRole } from "../../themes.ts";
import { decodeEntities } from "../shared/text.ts";
import type {
  ArrowHead,
  FragmentOperator,
  MessageStyleKind,
  ParticipantKind,
  SequenceActor,
  SequenceBox,
  SequenceDiagramModel,
  SequenceFragmentSection,
  SequenceStatement,
} from "./model.ts";

interface RawParticipant {
  readonly id: string;
  readonly label?: string;
  readonly kind?: string;
  readonly box?: number;
}

interface RawBox {
  readonly label?: string;
  readonly participants?: ReadonlyArray<string>;
}

interface RawSequenceModel {
  readonly participants?: ReadonlyArray<RawParticipant>;
  readonly boxes?: ReadonlyArray<RawBox>;
  readonly statements?: ReadonlyArray<Record<string, unknown>>;
  readonly accTitle?: string;
  readonly accDescr?: string;
}

const VALID_KINDS: ReadonlySet<string> = new Set([
  "participant",
  "actor",
  "boundary",
  "control",
  "entity",
  "database",
  "collections",
  "queue",
]);

const VALID_OPERATORS: ReadonlySet<string> = new Set([
  "alt",
  "opt",
  "loop",
  "par",
  "critical",
  "break",
  "rect",
]);

const defaultRoleForKind = (kind: ParticipantKind, label: string): ActorRole => {
  const lower = label.toLowerCase();
  if (kind === "actor") return "external";
  if (kind === "database" || kind === "queue" || kind === "collections") return "store";
  if (kind === "boundary") return "input";
  if (/\b(auth|oauth|idp|vault|kms|iam|security|jwt)\b/.test(lower)) return "security";
  if (/\b(analytics|telemetry|metrics|beacon|audit|logger|webhook)\b/.test(lower)) return "optional";
  if (/\b(db|database|postgres|mysql|sqlite|redis|cache|store|s3|bucket|queue|kafka)\b/.test(lower)) {
    return "store";
  }
  if (/\b(user|reader|browser|client|mobile|app|customer)\b/.test(lower)) return "input";
  return "backend";
};

const defaultTagForKind = (kind: ParticipantKind, role: ActorRole): string => {
  if (kind === "actor") return "EXT";
  if (kind === "database") return "DB";
  if (kind === "queue") return "QUE";
  switch (role) {
    case "focal":
      return "CORE";
    case "store":
      return "DATA";
    case "external":
      return "EXT";
    case "input":
      return "APP";
    case "optional":
      return "ASY";
    case "security":
      return "AUTH";
    case "backend":
      return "SVC";
  }
};

const splitLabelAndSublabel = (
  rawLabel: string,
): { readonly label: string; readonly sublabel: string | undefined } => {
  const cleaned = decodeEntities(rawLabel.replace(/<br\s*\/?>/gi, "\n")).trim();
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length <= 1) {
    return { label: lines[0] ?? rawLabel, sublabel: undefined };
  }
  return {
    label: lines[0] ?? rawLabel,
    sublabel: lines.slice(1).join(" · "),
  };
};

const looksLikeHttpOrApiCall = (text: string): boolean =>
  /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|GRPC|RPC|WS|HTTP|HTTPS)\b/i.test(text.trim()) ||
  /\s\/[a-z0-9_/-]+/i.test(text);

const looksLikePrimarySuccess = (text: string): boolean =>
  /^(200|201|204|OK|SUCCESS)\b/i.test(text.trim());

const classifyArrow = (
  rawArrow: string,
  text: string,
  messageIndex: number,
  annotations: ArcAnnotations,
): {
  readonly styleKind: MessageStyleKind;
  readonly dashed: boolean;
  readonly headEnd: ArrowHead;
  readonly headStart: ArrowHead;
} => {
  const isFocal = annotations.focalMessages.has(messageIndex);
  const isLink = annotations.linkMessages.has(messageIndex);

  switch (rawArrow) {
    case "dotted":
    case "dotted_arrow": {
      if (isFocal) {
        return { styleKind: "focal", dashed: false, headEnd: "filled", headStart: "none" };
      }
      return { styleKind: "return", dashed: true, headEnd: "filled", headStart: "none" };
    }
    case "dotted_point":
    case "solid_point": {
      return { styleKind: "async", dashed: true, headEnd: "open", headStart: "none" };
    }
    case "dotted_open": {
      return { styleKind: "return", dashed: true, headEnd: "none", headStart: "none" };
    }
    case "solid_open": {
      return { styleKind: "call", dashed: false, headEnd: "none", headStart: "none" };
    }
    case "solid_cross": {
      return { styleKind: "cross", dashed: false, headEnd: "cross", headStart: "none" };
    }
    case "dotted_cross": {
      return { styleKind: "cross", dashed: true, headEnd: "cross", headStart: "none" };
    }
    case "bidirectional_solid": {
      return {
        styleKind: isFocal ? "focal" : "bidirectional",
        dashed: false,
        headEnd: "filled",
        headStart: "filled",
      };
    }
    case "bidirectional_dotted": {
      return {
        styleKind: isFocal ? "focal" : "bidirectional",
        dashed: true,
        headEnd: "filled",
        headStart: "filled",
      };
    }
    case "solid":
    default: {
      if (isFocal) {
        return { styleKind: "focal", dashed: false, headEnd: "filled", headStart: "none" };
      }
      if (isLink || looksLikeHttpOrApiCall(text)) {
        return { styleKind: "link", dashed: false, headEnd: "filled", headStart: "none" };
      }
      return { styleKind: "call", dashed: false, headEnd: "filled", headStart: "none" };
    }
  }
};

export interface NormalizeOptions {
  readonly title?: string | undefined;
  readonly eyebrow?: string | undefined;
}

export const normalizeSequenceModel = (
  rawModel: unknown,
  annotations: ArcAnnotations,
  options: NormalizeOptions = {},
): Effect.Effect<SequenceDiagramModel, CuratedRenderUnsupportedError> =>
  Effect.gen(function* () {
    if (rawModel === null || typeof rawModel !== "object") {
      return yield* Effect.fail(
        new CuratedRenderUnsupportedError({
          diagramType: "sequence",
          reason: "Mermaid parser did not return a sequence model object",
        }),
      );
    }

    const raw = rawModel as RawSequenceModel;
    const rawParticipants = raw.participants ?? [];
    if (rawParticipants.length === 0) {
      return yield* Effect.fail(
        new CuratedRenderUnsupportedError({
          diagramType: "sequence",
          reason: "Sequence diagram has no participants",
        }),
      );
    }

    const actors: Array<SequenceActor> = rawParticipants.map((p) => {
      const kind: ParticipantKind =
        p.kind !== undefined && VALID_KINDS.has(p.kind)
          ? (p.kind as ParticipantKind)
          : "participant";
      const parsedLabel = splitLabelAndSublabel(p.label ?? p.id);
      const hint = annotations.actors[p.id];
      const role: ActorRole = hint?.role ?? defaultRoleForKind(kind, parsedLabel.label);
      const tag = (hint?.tag ?? defaultTagForKind(kind, role)).toUpperCase();
      const sublabel = hint?.sublabel ?? parsedLabel.sublabel;

      return {
        id: p.id,
        label: parsedLabel.label,
        ...(sublabel !== undefined ? { sublabel } : {}),
        tag,
        kind,
        role,
        ...(p.box !== undefined ? { boxIndex: p.box } : {}),
      };
    });

    const boxes: Array<SequenceBox> = (raw.boxes ?? []).map((b, idx) => {
      const override = annotations.boxes[idx];
      const bounds =
        override !== undefined
          ? {
              ...(override.x !== undefined ? { x: override.x } : {}),
              ...(override.y !== undefined ? { y: override.y } : {}),
              ...(override.width !== undefined ? { width: override.width } : {}),
              ...(override.height !== undefined ? { height: override.height } : {}),
            }
          : undefined;
      return {
        label: decodeEntities((b.label ?? "").trim()),
        participants: [...(b.participants ?? [])],
        ...(bounds !== undefined ? { bounds } : {}),
      };
    });

    let autonumberEnabled = false;
    let messageCounter = 0;
    let autonumberCounter = 0;

    const convertStatements = (
      items: ReadonlyArray<Record<string, unknown>>,
      depth: number,
    ): Effect.Effect<ReadonlyArray<SequenceStatement>, CuratedRenderUnsupportedError> =>
      Effect.gen(function* () {
        const out: Array<SequenceStatement> = [];

        for (const item of items) {
          const kind = typeof item["kind"] === "string" ? item["kind"] : "";

          switch (kind) {
            case "autonumber": {
              autonumberEnabled = item["visible"] !== false;
              break;
            }
            case "message": {
              const from = typeof item["from"] === "string" ? item["from"] : "";
              const to = typeof item["to"] === "string" ? item["to"] : "";
              const text = typeof item["text"] === "string" ? decodeEntities(item["text"].trim()) : "";
              const rawArrow = typeof item["arrow"] === "string" ? item["arrow"] : "solid";
              const rawAct = item["activation"];
              const activation =
                rawAct === "activate" || rawAct === "deactivate" ? rawAct : undefined;

              messageCounter += 1;
              if (autonumberEnabled) {
                autonumberCounter += 1;
              }
              const classified = classifyArrow(rawArrow, text, messageCounter, annotations);
              out.push({
                kind: "message",
                index: messageCounter,
                from,
                to,
                text,
                styleKind: classified.styleKind,
                dashed: classified.dashed,
                headEnd: classified.headEnd,
                headStart: classified.headStart,
                activation,
                autonumber: autonumberEnabled ? autonumberCounter : undefined,
              });
              break;
            }
            case "activation": {
              const participant =
                typeof item["participant"] === "string" ? item["participant"] : "";
              const active = item["active"] === true;
              if (participant.length > 0) {
                out.push({ kind: "activation", participant, active });
              }
              break;
            }
            case "note": {
              const rawPlacement = item["placement"];
              const placement =
                rawPlacement === "left" || rawPlacement === "right" || rawPlacement === "over"
                  ? rawPlacement
                  : "over";
              const participants = Array.isArray(item["participants"])
                ? item["participants"].filter((p): p is string => typeof p === "string")
                : [];
              const text =
                typeof item["text"] === "string"
                  ? decodeEntities(item["text"].replace(/<br\s*\/?>/gi, "\n")).trim()
                  : "";
              if (participants.length > 0 && text.length > 0) {
                out.push({ kind: "note", placement, participants, text });
              }
              break;
            }
            case "fragment": {
              if (depth >= 2) {
                return yield* Effect.fail(
                  new CuratedRenderUnsupportedError({
                    diagramType: "sequence",
                    reason: "Fragment nesting deeper than 2 levels falls back to Mermaid",
                  }),
                );
              }
              const rawOp = typeof item["fragment"] === "string" ? item["fragment"] : "opt";
              const operator: FragmentOperator = VALID_OPERATORS.has(rawOp)
                ? (rawOp as FragmentOperator)
                : "opt";
              const rawSections = Array.isArray(item["sections"])
                ? (item["sections"] as ReadonlyArray<Record<string, unknown>>)
                : [];
              const sections: Array<SequenceFragmentSection> = [];
              for (const sec of rawSections) {
                const secLabel = typeof sec["label"] === "string" ? decodeEntities(sec["label"].trim()) : "";
                const secStmts = Array.isArray(sec["statements"])
                  ? (sec["statements"] as ReadonlyArray<Record<string, unknown>>)
                  : [];
                const converted = yield* convertStatements(secStmts, depth + 1);
                sections.push({ label: secLabel, statements: converted });
              }
              out.push({ kind: "fragment", operator, sections });
              break;
            }
            case "create":
            case "destroy": {
              return yield* Effect.fail(
                new CuratedRenderUnsupportedError({
                  diagramType: "sequence",
                  reason: `Dynamic participant lifecycle (${kind}) falls back to Mermaid`,
                }),
              );
            }
            default: {
              // Ignore benign metadata statements (links, details, etc.)
              break;
            }
          }
        }

        return out;
      });

    const statements = yield* convertStatements(raw.statements ?? [], 0);

    // If no focal message was annotated, highlight at most one clear primary 200/OK return.
    const finalStatements =
      annotations.focalMessages.size === 0 ? promoteSinglePrimarySuccess(statements) : statements;

    const title =
      options.title ??
      annotations.title ??
      (raw.accTitle !== undefined && raw.accTitle.trim().length > 0
        ? decodeEntities(raw.accTitle.trim())
        : `${actors.map((a) => a.label).slice(0, 3).join(" → ")} sequence`);

    const eyebrow = options.eyebrow ?? annotations.eyebrow ?? "Sequence · Arc Diagram";

    const description =
      raw.accDescr !== undefined && raw.accDescr.trim().length > 0
        ? decodeEntities(raw.accDescr.trim())
        : `Sequence diagram involving ${actors.map((a) => a.label).join(", ")} with ${messageCounter} message${messageCounter === 1 ? "" : "s"}.`;

    return {
      title,
      eyebrow,
      description,
      autonumber: autonumberEnabled,
      actors,
      boxes,
      statements: finalStatements,
    };
  });

const promoteSinglePrimarySuccess = (
  statements: ReadonlyArray<SequenceStatement>,
): ReadonlyArray<SequenceStatement> => {
  let promoted = false;

  const visit = (list: ReadonlyArray<SequenceStatement>): ReadonlyArray<SequenceStatement> =>
    list.map((stmt) => {
      if (stmt.kind === "message" && !promoted) {
        if (stmt.styleKind === "return" && looksLikePrimarySuccess(stmt.text)) {
          promoted = true;
          return {
            ...stmt,
            styleKind: "focal",
            dashed: false,
          };
        }
        return stmt;
      }
      if (stmt.kind === "fragment") {
        return {
          ...stmt,
          sections: stmt.sections.map((section, idx) =>
            // Only consider the first branch of an ALT block for automatic headline success
            stmt.operator === "alt" && idx > 0
              ? section
              : { ...section, statements: visit(section.statements) },
          ),
        };
      }
      return stmt;
    });

  return visit(statements);
};
