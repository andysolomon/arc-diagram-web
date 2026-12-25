import type { Html } from "effect/ui/html";

type TokenKind = "plain" | "kw" | "comment" | "arc" | "arrow" | "actor" | "label";

interface Token {
  readonly kind: TokenKind;
  readonly text: string;
}

const HEADER_RE =
  /^(\s*)(sequenceDiagram|flowchart|graph|stateDiagram-v2|stateDiagram|erDiagram|classDiagram|gitGraph|gantt|timeline|journey|mindmap|pie|quadrantChart|architecture-beta)\b(.*)$/;
const KEYWORD_RE =
  /^(\s*)(participant|actor|boundary|control|entity|database|collections|queue|autonumber|activate|deactivate|alt|else|opt|loop|par|and|critical|option|break|rect|end|box|Note|note|state|direction|title|section|subgraph|branch|checkout|commit|merge)\b(.*)$/;
const MESSAGE_RE =
  /^(\s*)([A-Za-z0-9_.-]+)(\s*)(<<->>|<<-->>|->>|-->>|->|-->|-x|--x|-\)|--\))([+-]?)(\s*)([A-Za-z0-9_.-]+)(\s*:\s*)(.*)$/;
const ER_REL_RE =
  /^(\s*)([A-Za-z0-9_.-]+)(\s+)([|o}][|o{](?:--|\.\.)[|o{][|o{]|[\|}o]+(?:--|\.\.)[\|{o]+)(\s+)([A-Za-z0-9_.-]+)(\s*:\s*)(.*)$/;

export const tokenizeMermaidLine = (line: string): ReadonlyArray<Token> => {
  const trimmed = line.trim();
  if (trimmed.length === 0) return [{ kind: "plain", text: line || " " }];

  if (trimmed.startsWith("%% @arc")) {
    return [{ kind: "arc", text: line }];
  }
  if (trimmed.startsWith("%%")) {
    return [{ kind: "comment", text: line }];
  }

  const header = HEADER_RE.exec(line);
  if (header !== null) {
    return [
      { kind: "plain", text: header[1] ?? "" },
      { kind: "kw", text: header[2] ?? "" },
      { kind: "label", text: header[3] ?? "" },
    ];
  }

  const erRel = ER_REL_RE.exec(line);
  if (erRel !== null) {
    return [
      { kind: "plain", text: erRel[1] ?? "" },
      { kind: "actor", text: erRel[2] ?? "" },
      { kind: "plain", text: erRel[3] ?? "" },
      { kind: "arrow", text: erRel[4] ?? "" },
      { kind: "plain", text: erRel[5] ?? "" },
      { kind: "actor", text: erRel[6] ?? "" },
      { kind: "plain", text: erRel[7] ?? "" },
      { kind: "label", text: erRel[8] ?? "" },
    ];
  }

  const msg = MESSAGE_RE.exec(line);
  if (msg !== null) {
    return [
      { kind: "plain", text: msg[1] ?? "" },
      { kind: "actor", text: msg[2] ?? "" },
      { kind: "plain", text: msg[3] ?? "" },
      { kind: "arrow", text: `${msg[4] ?? ""}${msg[5] ?? ""}` },
      { kind: "plain", text: msg[6] ?? "" },
      { kind: "actor", text: msg[7] ?? "" },
      { kind: "plain", text: msg[8] ?? "" },
      { kind: "label", text: msg[9] ?? "" },
    ];
  }

  const kw = KEYWORD_RE.exec(line);
  if (kw !== null) {
    return [
      { kind: "plain", text: kw[1] ?? "" },
      { kind: "kw", text: kw[2] ?? "" },
      { kind: "plain", text: kw[3] ?? "" },
    ];
  }

  return [{ kind: "plain", text: line }];
};

export const renderHighlightedLine = <Msg>(
  h: Html.H<Msg>,
  line: string,
  lineNumber: number,
  isSynced: boolean,
) => {
  const tokens = tokenizeMermaidLine(line);
  return h.div
    .class("code-line", isSynced && "is-synced")
    .children(
      h.span.class("code-ln").children(String(lineNumber)),
      h.span
        .class("code-txt")
        .children(
          ...(tokens.length === 0
            ? [h.span.children(" ")]
            : tokens.map((tok) =>
                tok.kind === "plain"
                  ? h.span.children(tok.text)
                  : h.span.class(`tok-${tok.kind}`).children(tok.text),
              )),
        ),
    );
};
