/**
 * Reads single lines of Mermaid well enough to say which parts of a diagram each is about. The
 * real parser gives a model without line numbers, and a review keeps or drops lines.
 */
export type SourceKind = "flowchart" | "state" | "class" | "er" | "sequence" | "text";

export interface Statement {
  readonly kind: "edges" | "define" | "open" | "close" | "row" | "message" | "directive" | "header" | "other";
  /** Every id the line is about, including the ends of its edges. */
  readonly ids: ReadonlyArray<string>;
  readonly edges: ReadonlyArray<readonly [from: string, to: string]>;
  /** The same line as one statement for each edge, when it can be taken apart. */
  readonly split?: ReadonlyArray<string> | undefined;
  /** For a directive, such as `focal-node` or `title`, what makes two lines versions of the same one. */
  readonly directive?: string | undefined;
}

const none = { ids: [], edges: [] } as const;

/* ---------------------------------------------------------------- flowchart tokens */

const FLOW_ID = /^[\p{L}\p{N}_.]+(?:-(?![-.])[\p{L}\p{N}_.]+)*/u;
const PLAIN_LINK = /^\s*([<xo]?(?:-{2,}[->xo]|={2,}[=>xo]|-\.+-[>xo]?|~{3,})(?:\s*\|[^|]*\|)?)\s*/;
const WORDED_LINK = /^\s*([<xo]?(?:--|==|-\.)\s*.+?\s*(?:-{2,}[->xo]|={2,}[=>xo]|\.+-[>xo]?))\s*/;
const FLOW_KEYWORD = /^(?:direction|style|classDef|class|linkStyle|click|accTitle|accDescr)\b/i;

/** Where the bracketed text that starts at `at` ends, or -1. */
const closeOf = (text: string, at: number): number => {
  if (text[at] === ">") return text.indexOf("]", at) + 1 || -1;
  let depth = 0;
  let quoted = false;
  for (let i = at; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '"') quoted = !quoted;
    else if (!quoted && "[({".includes(ch)) depth += 1;
    else if (!quoted && "])}".includes(ch)) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
};

interface FlowToken {
  readonly id: string;
  /** The label and shape after the id, such as `[(Orders)]`. */
  readonly definition: string;
  readonly text: string;
}

const readNode = (text: string): { readonly token: FlowToken; readonly rest: string } | undefined => {
  const id = FLOW_ID.exec(text)?.[0];
  if (id === undefined) return undefined;
  let at = id.length;
  let definition = "";
  const from = text.startsWith("@{", at) ? at + 1 : at;
  if (from < text.length && "[({>".includes(text[from]!)) {
    const end = closeOf(text, from);
    if (end < 0) return undefined;
    definition = text.slice(at, end);
    at = end;
  }
  const style = /^:::[\w-]+/.exec(text.slice(at))?.[0] ?? "";
  at += style.length;
  return { token: { id, definition, text: text.slice(0, at) }, rest: text.slice(at) };
};

/** `A & B --> C[Label] --> D` as groups of nodes with the links between them. */
export const readFlowChain = (
  line: string,
): { readonly groups: ReadonlyArray<ReadonlyArray<FlowToken>>; readonly links: ReadonlyArray<string> } | undefined => {
  let rest = line.trim().replace(/;\s*$/, "");
  const groups: Array<ReadonlyArray<FlowToken>> = [];
  const links: Array<string> = [];
  for (;;) {
    const group: Array<FlowToken> = [];
    for (;;) {
      const node = readNode(rest);
      if (node === undefined) return undefined;
      group.push(node.token);
      rest = node.rest;
      const and = /^\s*&\s*/.exec(rest);
      if (and === null) break;
      rest = rest.slice(and[0].length);
    }
    groups.push(group);
    if (rest.trim().length === 0) return { groups, links };
    const link = PLAIN_LINK.exec(rest) ?? WORDED_LINK.exec(rest);
    if (link === null) return undefined;
    links.push(link[1]!);
    rest = rest.slice(link[0].length);
  }
};

const flowStatement = (line: string): Statement => {
  const block = /^subgraph\s+(.+)$/i.exec(line);
  if (block !== null) {
    const id = /^([^\s[]+)\s*\[(.*)\]$/.exec(block[1]!);
    const title = (id?.[2] ?? block[1]!).trim().replace(/^"|"$/g, "");
    return { kind: "open", ids: id === null ? [title] : [id[1]!, title], edges: [] };
  }
  if (/^end\b/i.test(line)) return { kind: "close", ...none };
  if (FLOW_KEYWORD.test(line)) {
    const word = /^\S+/.exec(line)![0].toLowerCase();
    const targets = /^(?:style|class|click)\s+(\S+)/i.exec(line)?.[1]?.split(",") ?? [];
    return { kind: "directive", ids: targets, edges: [], directive: `${word} ${targets.join() || line.split(/\s+/)[1] || ""}` };
  }
  const chain = readFlowChain(line);
  if (chain === undefined) return { kind: "other", ...none };
  const ids = [...new Set(chain.groups.flat().map((t) => t.id))];
  const edges: Array<readonly [string, string]> = [];
  const split: Array<string> = [];
  const written = new Set<string>();
  const write = (t: FlowToken): string => {
    if (written.has(t.id)) return t.id;
    written.add(t.id);
    return t.text;
  };
  chain.links.forEach((link, i) => {
    for (const a of chain.groups[i]!) {
      for (const b of chain.groups[i + 1]!) {
        edges.push([a.id, b.id]);
        split.push(`${write(a)} ${link} ${write(b)}`);
      }
    }
  });
  return edges.length === 0 ? { kind: "define", ids, edges } : { kind: "edges", ids, edges, split };
};

/* ---------------------------------------------------------------- the other types */

const stateStatement = (line: string): Statement => {
  if (/^(?:\}|end note\b)/i.test(line)) return { kind: "close", ...none };
  const note = /^note\s+(?:left|right)\s+of\s+(\S+)\s*(:)?/i.exec(line);
  if (note !== null) return { kind: note[2] === undefined ? "open" : "define", ids: [`note:${note[1]!}`], edges: [] };
  const step = /^(\[\*\]|[^\s:]+)\s*-->\s*(\[\*\]|[^\s:]+)/.exec(line);
  if (step !== null) return { kind: "edges", ids: [step[1]!, step[2]!], edges: [[step[1]!, step[2]!]] };
  const state = /^state\s+(?:"[^"]*"\s+as\s+)?([^\s{<]+)/i.exec(line);
  if (state !== null) return { kind: line.endsWith("{") ? "open" : "define", ids: [state[1]!], edges: [] };
  const words = /^([^\s:]+)\s*:\s*\S/.exec(line);
  if (words !== null) return { kind: "define", ids: [words[1]!], edges: [] };
  return /^[\w.-]+$/.test(line) ? { kind: "define", ids: [line], edges: [] } : { kind: "other", ...none };
};

const CLASS_LINE = /^(`[^`]+`|[^\s"]+)\s*(?:"[^"]*")?\s*(?:<\||[<*o])?(?:--|\.\.)(?:\|>|[>*o])?\s*(?:"[^"]*")?\s*(`[^`]+`|[^\s":]+)/;
const className = (raw: string): string => raw.replace(/^`|`$/g, "").replace(/~.*$/, "").replace(/\[.*$/, "");

const classStatement = (line: string): Statement => {
  if (line === "}") return { kind: "close", ...none };
  const relation = CLASS_LINE.exec(line);
  if (relation !== null) {
    const [from, to] = [className(relation[1]!), className(relation[2]!)];
    return { kind: "edges", ids: [from, to], edges: [[from, to]] };
  }
  const block = /^(?:class|namespace)\s+(`[^`]+`|[^\s{]+)/i.exec(line);
  if (block !== null) return { kind: line.endsWith("{") ? "open" : "define", ids: [className(block[1]!)], edges: [] };
  const kind = /^<<[^>]+>>\s*(\S+)/.exec(line);
  if (kind !== null) return { kind: "define", ids: [className(kind[1]!)], edges: [] };
  const note = /^note\s+for\s+(\S+)/i.exec(line);
  if (note !== null) return { kind: "define", ids: [className(note[1]!)], edges: [] };
  const member = /^([^\s:]+)\s*:\s*\S/.exec(line);
  return member !== null ? { kind: "define", ids: [className(member[1]!)], edges: [] } : { kind: "other", ...none };
};

const ER_NAME = String.raw`("[^"]+"|[^\s"{[:]+)`;
const ER_LINE = new RegExp(String.raw`^${ER_NAME}\s*(?:\[[^\]]*\])?\s+(?:[|}][|o{]|[|}o]{2}|one|zero|many|only|optionally|\d)[^:]*?(?:--|\.\.|\bto\b)[^:]*?\s${ER_NAME}\s*(?::|$)`, "i");
const erName = (raw: string): string => raw.replace(/^"|"$/g, "");

const erStatement = (line: string): Statement => {
  if (line === "}") return { kind: "close", ...none };
  const relation = ER_LINE.exec(line);
  if (relation !== null) {
    const [from, to] = [erName(relation[1]!), erName(relation[2]!)];
    return { kind: "edges", ids: [from, to], edges: [[from, to]] };
  }
  const entity = new RegExp(String.raw`^${ER_NAME}\s*(?:\[[^\]]*\])?\s*(\{)?\s*(\})?$`).exec(line);
  return entity === null
    ? { kind: "other", ...none }
    : { kind: entity[2] !== undefined && entity[3] === undefined ? "open" : "define", ids: [erName(entity[1]!)], edges: [] };
};

const MESSAGE = /^([^\s:+-][^:]*?)\s*(?:<<)?-{1,2}(?:>>|>|x|\)|\|\\|\|\/)\s*[+-]?\s*([^:]+?)\s*(?::(.*))?$/;

const sequenceStatement = (line: string): Statement => {
  if (/^end\b/i.test(line)) return { kind: "close", ...none };
  if (/^(?:alt|opt|loop|par|critical|break|rect|box)\b/i.test(line)) return { kind: "open", ...none };
  if (/^(?:else|and|option)\b/i.test(line)) return { kind: "row", ...none };
  const actor = /^(?:create\s+|destroy\s+)?(?:participant|actor)\s+([^\s@]+)/i.exec(line);
  if (actor !== null) return { kind: "define", ids: [actor[1]!], edges: [] };
  const bar = /^(?:activate|deactivate|destroy)\s+(\S+)/i.exec(line);
  if (bar !== null) return { kind: "message", ids: [bar[1]!], edges: [] };
  const note = /^note\s+(?:over|left of|right of)\s+([^:]+)/i.exec(line);
  if (note !== null) return { kind: "message", ids: note[1]!.split(",").map((x) => x.trim()), edges: [] };
  const message = MESSAGE.exec(line);
  if (message === null) return { kind: "other", ...none };
  const [from, to] = [message[1]!.trim(), message[2]!.trim()];
  return { kind: "message", ids: [from, to], edges: [[from, to]] };
};

const HEADER = /^(?:flowchart|graph|stateDiagram|classDiagram|erDiagram|sequenceDiagram|gantt|pie|gitGraph|mindmap|timeline|journey|quadrantChart)\b/i;

/** `%% @arc focal-node: API, Queue`: the word names the directive, and ids are picked out of the rest. */
const arcStatement = (line: string): Statement | undefined => {
  const arc = /^%%\s*@arc\s+(\S+?):?(?:\s+(.*))?$/i.exec(line);
  if (arc === null) return undefined;
  const word = arc[1]!.toLowerCase();
  const rest = arc[2] ?? "";
  if (/^(?:node|actor|step|pos|pad)$/.test(word)) {
    const target = /^[^\s:]+(?:\s*[-.=]+>+\s*[^\s:]+)?/.exec(rest)?.[0] ?? "";
    return { kind: "directive", ids: target.split(/\s*[-.=]+>+\s*/).filter((x) => x.length > 0), edges: [], directive: `${word} ${target}` };
  }
  const ids = /^(?:focal|link)|^band$/.test(word) ? rest.replace(/^.*"\s*:/, "").split(/[\s,]+|[-.=]+>+/).filter((x) => x.length > 0) : [];
  return { kind: "directive", ids, edges: [], directive: word };
};

export const readStatement = (raw: string, kind: SourceKind): Statement => {
  const line = raw.trim();
  if (line.length === 0) return { kind: "other", ...none };
  if (HEADER.test(line)) return { kind: "header", ...none, directive: "header" };
  if (line.startsWith("%%")) return arcStatement(line) ?? { kind: "other", ...none };
  if (kind === "flowchart") return flowStatement(line);
  if (kind === "state") return FLOW_KEYWORD.test(line) ? flowStatement(line) : stateStatement(line);
  if (kind === "class") return FLOW_KEYWORD.test(line) && !/^class\s/i.test(line) ? flowStatement(line) : classStatement(line);
  if (kind === "er") return erStatement(line);
  if (kind === "sequence") return sequenceStatement(line);
  return { kind: "other", ...none };
};

/** Lines that hold a block open inside which every line belongs to one thing: a table or a class. */
export const opensRecord = (kind: SourceKind, s: Statement, line: string): boolean =>
  s.kind === "open" && (kind === "er" || (kind === "class" && !/^\s*namespace\b/i.test(line)) || s.ids[0]?.startsWith("note:") === true);

/** Replaces the label and shape of a node wherever a flowchart line gives one. */
export const redefine = (line: string, choose: (id: string, definition: string) => string): string => {
  const chain = readFlowChain(line);
  if (chain === undefined || /^\s*(?:(?:subgraph|end)\b|%%)/i.test(line) || FLOW_KEYWORD.test(line.trim())) return line;
  const say = (t: FlowToken): string => `${t.id}${choose(t.id, t.definition)}${t.text.slice(t.id.length + t.definition.length)}`;
  const indent = /^\s*/.exec(line)![0];
  return indent + chain.groups.map((g, i) => `${i > 0 ? ` ${chain.links[i - 1]!} ` : ""}${g.map(say).join(" & ")}`).join("");
};
