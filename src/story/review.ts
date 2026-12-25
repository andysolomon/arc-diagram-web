import type { Mark, PartChange } from "./compare.ts";
import { align } from "./compare.ts";
import type { ElementKey } from "./elements.ts";
import { opensRecord, readStatement, redefine, type SourceKind, type Statement } from "./statements.ts";

/** One thing the proposed version does, to keep or drop as a whole. */
export interface ReviewChange {
  readonly id: string;
  readonly mark: Mark;
  readonly title: string;
  readonly why: string;
  /** The parts of the drawing it is about, for pointing at them. */
  readonly parts: ReadonlyArray<ElementKey>;
  /** The changes it makes no sense without. */
  readonly needs: ReadonlyArray<string>;
}

interface Row {
  readonly text: string;
  readonly side: "same" | "before" | "after";
  /** The changes that a removed or added line belongs to. */
  readonly owners: ReadonlyArray<string>;
}

export interface ReviewPlan {
  readonly kind: SourceKind;
  readonly before: string;
  /** The proposed source, without the agent's notes to the reviewer. */
  readonly after: string;
  readonly changes: ReadonlyArray<ReviewChange>;
  readonly rows: ReadonlyArray<Row>;
}

/** The agent's own words for a change: `%% @arc change "Put a queue in front of Stripe": Queue, API->Stripe | Checkout waits today`. */
interface ChangeNote {
  readonly title: string;
  readonly targets: ReadonlyArray<ReadonlyArray<string>>;
  readonly why: string;
}

const CHANGE_RE = /^\s*%%\s*@arc\s+change\s+"([^"]+)"\s*(?::\s*([^|]*))?(?:\|\s*(.*?))?\s*$/i;

export const readChangeNotes = (source: string): { readonly notes: ReadonlyArray<ChangeNote>; readonly source: string } => {
  const notes: Array<ChangeNote> = [];
  const lines = source.split(/\r?\n/).filter((line) => {
    const m = CHANGE_RE.exec(line);
    if (m === null) return true;
    notes.push({
      title: m[1]!,
      targets: (m[2] ?? "")
        .split(",")
        .map((t) => t.trim().split(/\s*[-.=]+>+\s*/).filter((x) => x.length > 0))
        .filter((t) => t.length > 0),
      why: m[3] ?? "",
    });
    return false;
  });
  return { notes, source: lines.join("\n") };
};

/* ---------------------------------------------------------------- lines with their context */

interface Line {
  readonly text: string;
  readonly statement: Statement;
  /** The line, and for one inside a table, a class or closing a block, which one: what makes two lines the same. */
  readonly sameAs: string;
  /** The line that opened the block this one closes or belongs to. */
  readonly opener?: number | undefined;
  /** The line that opened the block it is in, whatever it is. */
  readonly within?: number | undefined;
  /** Inside a table, a class or a note, where every line is part of it. */
  readonly record: boolean;
}

const readLines = (texts: ReadonlyArray<string>, kind: SourceKind): ReadonlyArray<Line> => {
  const open: Array<{ readonly at: number; readonly name: string; readonly record: boolean }> = [];
  return texts.map((text, at): Line => {
    const trimmed = text.trim();
    const inside = open.at(-1);
    if (inside?.record === true) {
      const closes = trimmed === "}" || /^end note\b/i.test(trimmed);
      if (closes) open.pop();
      return { text, statement: { kind: closes ? "close" : "row", ids: [], edges: [] }, sameAs: `${inside.name}|${trimmed}`, opener: inside.at, within: inside.at, record: true };
    }
    const statement = readStatement(text, kind);
    if (statement.kind === "open") {
      open.push({ at, name: trimmed, record: opensRecord(kind, statement, text) });
      return { text, statement, sameAs: trimmed, within: inside?.at, record: false };
    }
    if (statement.kind === "close" || (kind === "sequence" && statement.kind === "row")) {
      if (statement.kind === "close") open.pop();
      return { text, statement, sameAs: `${inside?.name ?? ""}|${trimmed}`, opener: inside?.at, within: inside?.at, record: false };
    }
    // Names are settled apart from lines, so `API[Orders] --> DB` and `API --> DB` are one arrow.
    const sameAs = kind === "flowchart" ? redefine(trimmed, () => "") : trimmed;
    return { text, statement, sameAs, within: inside?.at, record: false };
  });
};

interface DiffRow {
  readonly before?: Line | undefined;
  readonly after?: Line | undefined;
  readonly beforeAt: number;
  readonly afterAt: number;
}

/** Two versions of one line, which should sit next to each other: the same arrow, directive or name. */
const rewrites = (x: Line, y: Line): boolean => {
  const [s, t] = [x.statement, y.statement];
  if (s.kind !== t.kind || x.record !== y.record) return false;
  if (s.directive !== undefined) return s.directive === t.directive;
  if (s.edges.length > 0) return s.edges[0]!.join() === t.edges[0]?.join();
  return s.kind === "define" && s.ids.join() === t.ids.join();
};

const diffLines = (before: ReadonlyArray<Line>, after: ReadonlyArray<Line>): ReadonlyArray<DiffRow> => {
  let b = -1;
  let a = -1;
  return align(before, after, (x, y) => x.sameAs === y.sameAs, rewrites).flatMap((pair): ReadonlyArray<DiffRow> => {
    if (pair.before !== undefined) b += 1;
    if (pair.after !== undefined) a += 1;
    return pair.before === undefined || pair.after === undefined || pair.before.sameAs === pair.after.sameAs
      ? [{ ...pair, beforeAt: b, afterAt: a }]
      : [{ before: pair.before, beforeAt: b, afterAt: a - 1 }, { after: pair.after, beforeAt: b, afterAt: a }];
  });
};

/** Splits `A --> B --> C` into a line for each arrow, but only where the two versions differ. */
const takeApart = (rows: ReadonlyArray<DiffRow>, side: "before" | "after"): ReadonlyArray<string> =>
  rows.flatMap((row) => {
    const line = row[side];
    if (line === undefined) return [];
    const split = line.statement.split;
    if (split === undefined || split.length < 2 || (row.before !== undefined && row.after !== undefined)) return [line.text];
    const indent = /^\s*/.exec(line.text)![0];
    return split.map((s) => indent + s);
  });

/* ---------------------------------------------------------------- grouping */

class Groups {
  private readonly parent = new Map<string, string>();
  find(id: string): string {
    let at = id;
    for (let up = this.parent.get(at); up !== undefined && up !== at; up = this.parent.get(at)) at = up;
    return at;
  }
  join(ids: Iterable<string>): void {
    const [first, ...rest] = ids;
    if (first === undefined) return;
    for (const id of rest) {
      const [a, b] = [this.find(first), this.find(id)];
      if (a !== b) this.parent.set(b, a);
    }
  }
}

const list = (names: ReadonlyArray<string>): string =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`;
const few = (names: ReadonlyArray<string>): string =>
  names.length <= 3 ? list(names) : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

const isThing = (p: PartChange): boolean => /^(?:node|entity|actor):/.test(p.key);
const isLine = (p: PartChange): boolean => /^(?:edge|relationship):/.test(p.key);
const isGroup = (p: PartChange): boolean => p.key.startsWith("cluster:");
const isRow = (p: PartChange): boolean => /^(?:member|field):/.test(p.key);

const describe = (parts: ReadonlyArray<PartChange>): { readonly mark: Mark; readonly title: string; readonly why: string } => {
  const named = parts.filter((p) => p.name.length > 0);
  const lines = named.filter(isLine);
  const things = named.filter((p) => !isLine(p) && !isRow(p)).map((p) => (p.key.startsWith("node:") && p.ids[0]!.startsWith("note:") ? { ...p, name: `the note “${p.name}”` } : p));
  const of = (mark: Mark, from: ReadonlyArray<PartChange>) => from.filter((p) => p.mark === mark).map((p) => p.name);
  const lead = things.length > 0 ? things : lines.length > 0 ? lines : named;
  const [added, removed, changed] = [of("added", lead), of("removed", lead), of("changed", lead)];
  const onlyLines = things.length === 0;
  const said = [
    added.length > 0 ? `${onlyLines ? "connect" : "add"} ${few(added)}` : "",
    removed.length > 0 ? `${onlyLines ? "disconnect" : "remove"} ${few(removed)}` : "",
    changed.length > 0 ? `change ${few(changed)}` : "",
  ].filter((s) => s.length > 0);
  const rows = named.filter(isRow).map((p) => `${p.mark === "added" ? "+" : "−"} ${p.name}`);
  const details = lead.map((p) => (rows.length === 0 ? p : { ...p, detail: p.detail?.replace(/(?:; )?\d+ (?:field|member)s? changed$/, "") || undefined })).flatMap((p) => (p.detail !== undefined && p.mark === "changed" ? [lead.length > 1 ? `${p.name}: ${p.detail}` : p.detail] : []));
  const links = onlyLines || added.length + changed.length === 0 ? [] : [...new Set(lines.map((p) => `${p.mark === "removed" ? "no longer " : ""}${p.name}`))];
  const why = [...details, links.length > 0 ? few(links) : "", rows.length > 0 ? rows.slice(0, 4).join(", ") + (rows.length > 4 ? ` and ${rows.length - 4} more` : "") : ""]
    .filter((s) => s.length > 0)
    .join(". ");
  return {
    mark: added.length > 0 ? "added" : removed.length > 0 && changed.length === 0 ? "removed" : changed.length > 0 ? "changed" : (named[0]?.mark ?? "changed"),
    title: capital(list(said)),
    why: why.length > 0 ? `${capital(why)}.` : "",
  };
};

const TIDY = "tidy";
const directiveTitle = (directive: string, row: DiffRow): string | undefined => {
  if (directive === "title") {
    const title = /title:?\s*(.*)$/i.exec((row.after ?? row.before)!.text)?.[1] ?? "";
    return row.after === undefined ? "Remove the title" : `Title it “${title}”`;
  }
  if (directive === "header") return "Change the direction or type";
  return undefined;
};

/** Which changes each differing line belongs to, for a diagram made of things joined by lines. */
const planGraph = (rows: ReadonlyArray<DiffRow>, parts: ReadonlyArray<PartChange>, kind: SourceKind) => {
  const groups = new Groups();
  const titles = new Map<string, string>();
  const own = new Map<string, Array<PartChange>>();
  const put = (id: string, part: PartChange): void => void own.set(id, [...(own.get(id) ?? []), part]);
  const thing = (mark: Mark, id: string): string => `${mark}:${id}`;
  const MARKER = "[*]";
  /** A note goes with the state it is on, when that comes or goes too. */
  const hostOf = (mark: Mark, id: string): string => {
    const host = id.startsWith("note:") ? id.slice("note:".length) : id;
    return host !== id && parts.some((p) => isThing(p) && p.mark === mark && p.ids[0] === host) ? host : id;
  };
  const known = (mark: Mark, id: string): boolean => id !== MARKER && parts.some((p) => (isThing(p) || isGroup(p)) && p.mark === mark && p.ids.includes(id));
  const idOf = (mark: Mark, given: string): string => {
    const id = hostOf(mark, given);
    const part = parts.find((p) => (isThing(p) || isGroup(p)) && p.mark === mark && p.ids.includes(id))!;
    return thing(mark, part.ids[0]!);
  };
  const lineId = (from: string, to: string): string => `line:${from}\u0000${to}`;

  /** The changes an arrow belongs to: those of the ends that come or go with it, or else its own. */
  const ownersOfEdge = (from: string, to: string, side: "before" | "after"): ReadonlyArray<string> => {
    const mark: Mark = side === "before" ? "removed" : "added";
    const ends = [...new Set([from, to])].filter((id) => known(mark, id)).map((id) => idOf(mark, id));
    if (side === "before") groups.join(ends);
    if (ends.length > 0) return ends;
    const joins = (a: string, b: string) => parts.find((p) => isLine(p) && (p.mark === mark || p.mark === "changed") && p.ids[0] === a && p.ids[1] === b);
    // A class line can be written from either end.
    const part = joins(from, to) ?? (kind === "class" ? joins(to, from) : undefined);
    return part === undefined ? [] : [lineId(part.ids[0]!, part.ids[1]!)];
  };

  /** Arrows that join two new things, which belong to the one that needs the other. */
  const between: Array<{ readonly part: PartChange; readonly ends: ReadonlyArray<string> }> = [];
  for (const p of parts) {
    if (isLine(p)) {
      const [from, to] = [p.ids[0]!, p.ids[1]!];
      const owners = p.mark === "changed" || p.name === "" ? [] : ownersOfEdge(from, to, p.mark === "removed" ? "before" : "after");
      if (owners.length > 1 && p.mark === "added") between.push({ part: p, ends: owners });
      else put(p.name === "" ? thing(p.mark, hostOf(p.mark, p.ids[0]!)) : (owners[0] ?? lineId(from, to)), p);
    } else if (isRow(p)) put(thing("changed", p.ids[0]!), p);
    else if (p.ids[0] !== MARKER) put(thing(p.mark, hostOf(p.mark, p.ids[0]!)), p);
  }

  // An arrow that now goes the long way round, through new things, is part of adding them.
  const isNew = (id: string): boolean => parts.some((p) => isThing(p) && p.mark === "added" && p.ids[0] === id);
  const added = parts.filter((p) => isLine(p) && p.mark === "added" && p.name !== "").map((p) => p.ids);
  for (const p of parts.filter((x) => isLine(x) && x.mark === "removed" && x.name !== "")) {
    const [from, to] = [p.ids[0]!, p.ids[1]!];
    const queue: Array<ReadonlyArray<string>> = [[from]];
    const seen = new Set<string>([from]);
    let route: ReadonlyArray<string> | undefined;
    for (let path = queue.shift(); path !== undefined && route === undefined; path = queue.shift()) {
      for (const e of added.filter((x) => x[0] === path.at(-1))) {
        if (e[1] === to && path.length > 1) route = path.slice(1);
        else if (isNew(e[1]!) && !seen.has(e[1]!)) {
          seen.add(e[1]!);
          queue.push([...path, e[1]!]);
        }
      }
    }
    if (route !== undefined) groups.join([...route.map((id) => thing("added", id)), ...ownersOfEdge(from, to, "before")]);
  }

  const owners = rows.map((row): Array<string> => {
    if (row.before !== undefined && row.after !== undefined) return [];
    const side = row.before !== undefined ? "before" : "after";
    const mark: Mark = side === "before" ? "removed" : "added";
    const line = row[side]!;
    if (line.opener !== undefined) return []; // Filled in from the line that opened the block
    const { statement } = line;
    const edges = statement.edges.flatMap(([from, to]) => ownersOfEdge(from, to, side));
    const things = statement.ids.filter((id) => known(mark, id)).map((id) => idOf(mark, id));
    const found = new Set([...edges, ...things]);
    if (found.size === 0) {
      for (const id of statement.ids) if (known("changed", id)) found.add(idOf("changed", id));
    }
    if (found.size === 0 && statement.directive !== undefined) {
      const title = directiveTitle(statement.directive, row);
      if (title !== undefined) {
        const id = `directive:${statement.directive}`;
        if (!titles.has(id) || side === "after") titles.set(id, title);
        found.add(id);
      }
    }
    return [...found];
  });

  const at = {
    before: new Map(rows.flatMap((r, i) => (r.before !== undefined ? [[r.beforeAt, i] as const] : []))),
    after: new Map(rows.flatMap((r, i) => (r.after !== undefined ? [[r.afterAt, i] as const] : []))),
  };
  rows.forEach((row, i) => {
    if (row.before !== undefined && row.after !== undefined) return;
    const side = row.before !== undefined ? "before" : "after";
    const opener = row[side]!.opener;
    if (opener === undefined) return;
    const line = side === "before" ? rows[at.before.get(opener)!]! : rows[at.after.get(opener)!]!;
    const from = owners[rows.indexOf(line)]!;
    if (from.length > 0) owners[i]!.push(...from);
    else for (const id of line[side]!.statement.ids) if (known("changed", id)) owners[i]!.push(idOf("changed", id));
  });

  // Two versions of one directive come and go together.
  const directives = new Map<string, Array<number>>();
  rows.forEach((row, i) => {
    if (row.before !== undefined && row.after !== undefined) return;
    const d = (row.before ?? row.after)!.statement.directive;
    if (d !== undefined) directives.set(d, [...(directives.get(d) ?? []), i]);
  });
  for (const same of directives.values()) {
    const all = [...new Set(same.flatMap((i) => owners[i]!))];
    if (same.length > 1 && all.length > 0) {
      groups.join(all);
      for (const i of same) owners[i] = [...all];
    }
  }
  // A new group goes with the first new thing in it, so it is never left empty.
  const clusters = parts.filter((p) => isGroup(p) && p.mark === "added");
  for (const c of clusters) {
    const open = rows.findIndex((r) => r.before === undefined && r.after?.statement.kind === "open" && r.after.statement.ids.some((id) => c.ids.includes(id)));
    if (open < 0) continue;
    const inside: Array<number> = [];
    for (let i = open + 1; i < rows.length && rows[i]!.after?.opener !== rows[open]!.afterAt; i += 1) if (rows[i]!.after !== undefined) inside.push(i);
    const holds = inside.filter((i) => rows[i]!.after!.statement.ids.length > 0);
    const first = holds[0];
    if (first !== undefined && holds.every((i) => rows[i]!.before === undefined) && owners[first]!.length > 0) {
      groups.join([owners[first]![0]!, thing("added", c.ids[0]!)]);
    }
  }
  // An arrow that can't be written on a line of its own keeps what it joins together.
  rows.forEach((row, i) => {
    const line = row.before ?? row.after;
    if (kind === "flowchart" && line?.statement.kind === "edges" && line.statement.edges.length > 1 && owners[i]!.length > 1) groups.join(owners[i]!);
  });
  // Moving into or out of a group that comes or goes is part of that.
  for (const p of parts) {
    if (p.mark !== "changed" || !isThing(p)) continue;
    const id = thing("changed", p.ids[0]!);
    if (owners.some((o) => o.includes(id))) continue;
    const near = parts.filter((c) => isGroup(c) && c.mark !== "changed" && p.detail?.includes(c.name) === true);
    if (near.length > 0) groups.join([...near.map((c) => thing(c.mark, c.ids[0]!)), id]);
  }

  /** New things reached only through other new things need those. */
  const needs = new Map<string, string>();
  const reached = new Set<string>();
  const fresh = parts.filter((p) => isThing(p) && p.mark === "added" && p.ids[0] !== MARKER).map((p) => p.ids[0]!);
  const joins = parts.filter((p) => isLine(p) && p.mark === "added").map((p) => p.ids);
  let edge = fresh.filter((id) => {
    const near = joins.filter((j) => j.includes(id));
    return near.length === 0 || near.some((j) => j.some((x) => x !== id && !fresh.includes(x)));
  });
  while (edge.length > 0) {
    for (const id of edge) reached.add(id);
    edge = fresh.filter((id) => {
      if (reached.has(id)) return false;
      const via = joins.find((j) => j.includes(id) && j.some((x) => reached.has(x)));
      if (via === undefined) return false;
      needs.set(thing("added", id), thing("added", via.find((x) => reached.has(x))!));
      return true;
    });
  }
  for (const { part, ends } of between) put(ends.find((id) => ends.includes(needs.get(id) ?? "")) ?? ends.at(-1)!, part);
  return { owners, groups, own, titles, needs };
};

/** For a diagram read from top to bottom, and any other text: each run of differing lines is a change. */
const planRuns = (rows: ReadonlyArray<DiffRow>, parts: ReadonlyArray<PartChange>, kind: SourceKind) => {
  const groups = new Groups();
  const titles = new Map<string, string>();
  const own = new Map<string, Array<PartChange>>();
  const needs = new Map<string, string>();
  const owners = rows.map((): Array<string> => []);
  let run = -1;
  let differing = false;
  rows.forEach((row, i) => {
    const differs = row.before === undefined || row.after === undefined;
    if (differs && !differing) run += 1;
    differing = differs;
    if (differs) owners[i]!.push(`run:${run}`);
  });
  const texts = new Map<string, Array<DiffRow>>();
  rows.forEach((row, i) => {
    const id = owners[i]![0];
    if (id !== undefined) texts.set(id, [...(texts.get(id) ?? []), row]);
  });
  if (kind === "sequence") {
    // Both ends of a block, and the branches between them, belong together.
    const openers = { before: new Map<number, number>(), after: new Map<number, number>() };
    rows.forEach((row, i) => {
      if (row.before?.statement.kind === "open") openers.before.set(row.beforeAt, i);
      if (row.after?.statement.kind === "open") openers.after.set(row.afterAt, i);
    });
    rows.forEach((row, i) => {
      for (const side of ["before", "after"] as const) {
        const opener = row[side]?.opener;
        const from = opener === undefined ? undefined : openers[side].get(opener);
        if (from !== undefined && owners[i]!.length > 0 && owners[from]!.length > 0) groups.join([owners[from]![0]!, owners[i]![0]!]);
      }
    });
    // Whatever turns an activation bar on has to stay with what turns it off.
    const bars = new Map<string, Map<string, number>>();
    rows.forEach((row, i) => {
      const id = owners[i]![0];
      const line = row.before ?? row.after;
      if (id === undefined || line === undefined) return;
      const sign = row.after !== undefined ? 1 : -1;
      const text = line.text.trim();
      const [from, to] = line.statement.ids;
      const add = (who: string | undefined, n: number): void => {
        if (who === undefined) return;
        const by = bars.get(who) ?? new Map<string, number>();
        by.set(id, (by.get(id) ?? 0) + sign * n);
        bars.set(who, by);
      };
      if (/^activate\b/i.test(text)) add(from, 1);
      else if (/^deactivate\b/i.test(text)) add(from, -1);
      else if (line.statement.edges.length > 0) {
        const mark = /(?:>>|>|x|\)|\\|\/)\s*([+-])/.exec(text.split(":")[0]!)?.[1];
        if (mark === "+") add(to, 1);
        if (mark === "-") add(from, -1);
      }
    });
    for (const by of bars.values()) groups.join([...by].filter(([, n]) => n !== 0).map(([id]) => id));
    // A highlight goes with the message it points at.
    for (const side of ["before", "after"] as const) {
      const messages = rows.flatMap((r, i) => ((r[side]?.statement.edges.length ?? 0) > 0 ? [i] : []));
      rows.forEach((row, i) => {
        const number = /@arc\s+(?:(?:focal|link)-messages?\s*:?|step)\s*(\d+)/i.exec(row[side]?.text ?? "")?.[1];
        const target = number === undefined ? undefined : messages[Number(number) - 1];
        if (target !== undefined && owners[i]!.length > 0 && owners[target]!.length > 0) groups.join([owners[target]![0]!, owners[i]![0]!]);
      });
    }
    // A new or dropped participant line goes with the first change that talks about it.
    for (const mark of ["added", "removed"] as const) {
      for (const p of parts.filter((x) => x.key.startsWith("actor:") && x.mark === mark)) {
        const uses = [...texts].filter(([, lines]) => lines.some((r) => (mark === "added" ? r.before === undefined : r.after === undefined) && (r.before ?? r.after)!.statement.ids.includes(p.ids[0]!)));
        groups.join(uses.map(([id]) => id));
      }
    }
  }
  for (const [id, lines] of texts) {
    const only = lines.map((r) => (r.before ?? r.after)!.statement.directive).filter((d) => d !== undefined);
    const lead = lines.find((r) => r.after !== undefined && r.after.text.trim().length > 0) ?? lines.find((r) => r.before?.text.trim().length !== 0);
    if (only.length === lines.length) titles.set(id, directiveTitle(only[0]!, lead ?? lines[0]!) ?? "Change how it is highlighted");
    else if (kind !== "sequence" && lead !== undefined) {
      const verb = lines.every((r) => r.before === undefined) ? "Add" : lines.every((r) => r.after === undefined) ? "Remove" : "Change";
      const more = lines.filter((r) => (r.after ?? r.before)!.text.trim().length > 0).length - 1;
      titles.set(id, `${verb} “${(lead.after ?? lead.before)!.text.trim()}”${more > 0 && verb !== "Change" ? ` and ${more} more ${more === 1 ? "line" : "lines"}` : ""}`);
    }
  }
  const give = (at: number, p: PartChange): void => {
    const id = owners[at]?.[0];
    if (id !== undefined) own.set(id, [...(own.get(id) ?? []), p]);
  };
  /** The block a line is in, or one around that, that is itself new or gone. */
  const blockOf = (at: number, side: "before" | "after"): number | undefined => {
    for (let up = rows[at]![side]?.within; up !== undefined; ) {
      const row = rows.findIndex((r) => r[side] !== undefined && (side === "before" ? r.beforeAt : r.afterAt) === up);
      if (owners[row]!.length > 0) return row;
      up = rows[row]![side]!.within;
    }
    return undefined;
  };
  const words = (l: Line): string => l.text.slice(l.text.indexOf(":") + 1).replace(/<br\s*\/?>/gi, " ").replace(/\s+/g, " ").trim();
  const fits = (l: Line, p: PartChange): boolean => {
    const said = p.name.replace(/^Note: /, "").replace(/\s+/g, " ");
    if (p.key.startsWith("fragment:")) return l.statement.kind === "open" && l.text.includes(said.slice(said.indexOf(": ") + 1).trim().split(" ")[0]!);
    if (l.statement.ids.join() !== p.ids.join()) return false;
    if (p.key.startsWith("note:")) return /^\s*note\b/i.test(l.text) && words(l) === said;
    return l.statement.edges.length > 0 && (words(l) === said || !l.text.includes(":"));
  };
  for (const mark of ["added", "removed"] as const) {
    const side = mark === "added" ? "after" : "before";
    const used = new Set<number>();
    for (const p of parts.filter((x) => x.mark === mark && /^(?:message|note|fragment):/.test(x.key))) {
      const lines = rows.flatMap((r, i) => (r[side] !== undefined && !used.has(i) && fits(r[side], p) ? [i] : []));
      // The line itself is new, or it is an old line in a new block.
      const at = lines.find((i) => owners[i]!.length > 0) ?? lines.find((i) => blockOf(i, side) !== undefined) ?? lines[0];
      if (at === undefined) continue;
      used.add(at);
      give(owners[at]!.length > 0 ? at : (blockOf(at, side) ?? blockOf(at, side === "after" ? "before" : "after") ?? -1), p);
    }
    for (const p of parts.filter((x) => x.mark === mark && x.key.startsWith("actor:"))) {
      give(rows.findIndex((r, i) => owners[i]!.length > 0 && (r.after ?? r.before)!.statement.ids.includes(p.ids[0]!)), p);
    }
  }
  for (const p of parts.filter((x) => x.mark === "changed" && x.key.startsWith("actor:"))) {
    give(rows.findIndex((r, i) => owners[i]!.length > 0 && ["define", "directive"].includes((r.after ?? r.before)!.statement.kind) && (r.after ?? r.before)!.statement.ids.includes(p.ids[0]!)), p);
  }
  return { owners, groups, own, titles, needs };
};

const describeRun = (parts: ReadonlyArray<PartChange>): ReturnType<typeof describe> => {
  const told = parts.filter((p) => /^(?:message|note):/.test(p.key));
  const twin = (p: PartChange): boolean => told.some((o) => o.mark !== p.mark && o.name === p.name && o.detail === p.detail);
  const messages = told.filter((p) => !twin(p));
  const moved = [...new Set(told.filter((p) => p.mark === "added" && twin(p)).map((p) => `“${p.name}”`))];
  const blocks = parts.filter((p) => p.key.startsWith("fragment:"));
  if (messages.length === 0) {
    const block = blocks[0];
    if (block === undefined || moved.length === 0) return describe(parts);
    return block.mark === "removed"
      ? { mark: "changed", title: `Take ${few(moved)} out of “${block.name}”`, why: "" }
      : { mark: "changed", title: `Put ${few(moved)} in “${block.name}”`, why: "" };
  }
  const said = (p: PartChange): string => (p.key.startsWith("note:") ? p.name.replace(/^Note: (.*)$/, "the note “$1”") : `“${p.name}”`);
  const some = (from: ReadonlyArray<PartChange>): string => few(from.map(said));
  const removed = messages.filter((p) => p.mark === "removed");
  const added: Array<PartChange> = [];
  const reworded: Array<string> = [];
  for (const p of messages.filter((x) => x.mark === "added")) {
    const was = removed.findIndex((r) => r.detail !== undefined && r.detail === p.detail);
    if (was < 0) added.push(p);
    else reworded.push(`${said(removed.splice(was, 1)[0]!)} to ${said(p)}`);
  }
  const people = parts
    .filter((p) => p.key.startsWith("actor:"))
    .map((p) => `${p.mark === "added" ? "Brings in" : p.mark === "removed" ? "No longer needs" : "Changes"} ${p.name}.`);
  const route = messages.length === 1 && messages[0]!.detail !== undefined ? [`${messages[0]!.detail}.`] : [];
  return {
    mark: reworded.length > 0 || (added.length > 0 && removed.length > 0) ? "changed" : added.length > 0 ? "added" : "removed",
    title: capital(
      list([
        ...(added.length > 0 ? [`add ${some(added)}`] : []),
        ...(removed.length > 0 ? [`remove ${some(removed)}`] : []),
        ...(reworded.length > 0 ? [`change ${few(reworded)}`] : []),
      ]),
    ),
    why: [...route, ...people, ...blocks.filter((b) => b.mark === "added").map((b) => `In a new block, “${b.name}”${moved.length > 0 ? `, with ${few(moved)}` : ""}.`)].join(" "),
  };
};

/** What each flowchart node's label and shape are written as, such as `[(Orders)]`. */
const namesIn = (source: string): ReadonlyMap<string, string> => {
  const out = new Map<string, string>();
  for (const line of source.split(/\r?\n/)) {
    redefine(line, (id, definition) => {
      if (definition.length > 0) out.set(id, definition);
      return definition;
    });
  }
  return out;
};

/**
 * Sorts the differences between two versions into changes that can be kept or dropped one by one.
 * `parts` is what `compareDiagrams` found, or nothing for a diagram type it can't read.
 */
export const planReview = (beforeSource: string, proposed: string, kind: SourceKind, parts: ReadonlyArray<PartChange>): ReviewPlan => {
  const { notes, source: after } = readChangeNotes(proposed);
  const before = readChangeNotes(beforeSource).source;
  const read = (text: string) => readLines(text.split(/\r?\n/), kind);
  let rows = diffLines(read(before), read(after));
  if (kind === "flowchart") {
    rows = diffLines(readLines(takeApart(rows, "before"), kind), readLines(takeApart(rows, "after"), kind));
  }
  const graph = kind === "flowchart" || kind === "state" || kind === "class" || kind === "er";
  const { owners, groups, own, titles, needs } = (graph ? planGraph : planRuns)(rows, parts, kind);

  // What the agent grouped is one change, in its words.
  const words = new Map<string, ChangeNote>();
  for (const note of notes) {
    const about = new Set(
      note.targets.flatMap((t) => {
        const hits = [...own].filter(([, ps]) =>
          ps.some((p) => (t.length === 1 ? !isLine(p) && p.ids.includes(t[0]!) : p.ids[0] === t[0] && p.ids[1] === t[1])),
        );
        return hits.map(([id]) => id);
      }),
    );
    // A thing two notes name stays with the first.
    const mine = [...about].filter((id) => ![...words.keys()].some((w) => groups.find(w) === groups.find(id)));
    if (mine.length === 0) continue;
    groups.join(mine);
    words.set(groups.find(mine[0]!), note);
  }

  rows.forEach((row, i) => {
    if (owners[i]!.length > 0 || (row.before !== undefined && row.after !== undefined)) return;
    const line = (row.after ?? row.before)!;
    // Naming a box on a line of its own says nothing new, unless that puts it in a subgraph.
    if (kind === "flowchart" && line.statement.kind === "define" && line.within === undefined) return;
    owners[i]!.push(TIDY);
  });
  const final = owners.map((o) => [...new Set(o.map((id) => groups.find(id)))]);
  const lined = new Set(final.flat());
  const partsOf = new Map<string, Array<PartChange>>();
  for (const [id, ps] of own) {
    const root = groups.find(id);
    partsOf.set(root, [...(partsOf.get(root) ?? []), ...ps]);
  }
  const wording = (id: string): ChangeNote | undefined => [...words].find(([w]) => groups.find(w) === id)?.[1];

  const order: Array<string> = [];
  const from = new Map<string, number>();
  final.forEach((o, i) => {
    for (const id of o) {
      if (from.has(id)) continue;
      from.set(id, i);
      order.push(id);
    }
  });
  // A new name can sit on a line that belongs to an arrow. Names are settled apart from lines, so it can still be kept or dropped.
  if (kind === "flowchart") {
    const [was, is] = [namesIn(before), namesIn(after)];
    for (const p of parts.filter((x) => x.mark === "changed" && isThing(x))) {
      const id = groups.find(`changed:${p.ids[0]!}`);
      if (was.get(p.ids[0]!) === is.get(p.ids[0]!) || order.includes(id)) continue;
      order.push(id);
      from.set(id, rows.findIndex((r) => (r.after ?? r.before)!.statement.ids.includes(p.ids[0]!)));
    }
    order.sort((x, y) => from.get(x)! - from.get(y)!);
  }
  const blank = (id: string): boolean => lined.has(id) && rows.every((r, i) => !final[i]!.includes(id) || (r.before ?? r.after)!.text.trim().length === 0);
  const shown = order.filter((id) => !blank(id));
  // Blank lines on their own are nobody's change: they follow the first one.
  const lineOwners = final.map((o) => o.map((id) => (blank(id) ? (shown[0] ?? id) : id)));

  const changes = shown.map((id): ReviewChange => {
    const mine = partsOf.get(id) ?? [];
    const note = wording(id);
    const auto = mine.length > 0 ? (graph ? describe(mine) : describeRun(mine)) : undefined;
    const title = [...titles].find(([t]) => groups.find(t) === id)?.[1];
    const lines = rows.filter((_, i) => lineOwners[i]!.includes(id));
    const mark: Mark = auto?.mark ?? (lines.every((r) => r.before === undefined) ? "added" : lines.every((r) => r.after === undefined) ? "removed" : "changed");
    return {
      id,
      mark,
      title: note?.title ?? (auto !== undefined && auto.title.length > 0 ? auto.title : (title ?? (id === TIDY ? "Tidy the Mermaid" : "Change the Mermaid"))),
      why: note?.why || (auto?.why ?? (id === TIDY ? "Lines were moved, restyled or commented. The drawing stays much the same." : "")),
      parts: mine.map((p) => p.key),
      needs: [...new Set([...needs].filter(([of]) => groups.find(of) === id).map(([, on]) => groups.find(on)))].filter((on) => on !== id && lined.has(on)),
    };
  });
  // Two changes can each hold something the other needs. Then neither stands alone.
  const ordered = changes.map((c) => ({ ...c, needs: c.needs.filter((on) => !changes.find((d) => d.id === on)!.needs.includes(c.id) || c.id > on) }));

  return {
    kind,
    before,
    after,
    // Tidying is the least of it, so it comes last
    changes: [...ordered.filter((c) => c.id !== TIDY), ...ordered.filter((c) => c.id === TIDY)],
    rows: rows.map((row, i): Row => ({
      text: (row.after ?? row.before)!.text,
      side: row.before !== undefined && row.after !== undefined ? "same" : row.before !== undefined ? "before" : "after",
      owners: lineOwners[i]!,
    })),
  };
};

/** Keeps or drops one change, and with it whatever can't stand without it. */
export const decide = (plan: ReviewPlan, kept: ReadonlySet<string>, id: string, keep: boolean): ReadonlySet<string> => {
  const next = new Set(kept);
  const visit = (at: string): void => {
    if (keep === next.has(at)) return;
    if (keep) next.add(at);
    else next.delete(at);
    for (const c of plan.changes) {
      if (keep ? plan.changes.find((x) => x.id === at)?.needs.includes(c.id) === true : c.needs.includes(at)) visit(c.id);
    }
  };
  visit(id);
  return next;
};

/** The original, line by line, with what the kept changes add and remove. */
export const reviewLines = (plan: ReviewPlan, kept: ReadonlySet<string>): ReadonlyArray<TextLine> => diffText(plan.before, applyReview(plan, kept));

export interface TextLine {
  readonly text: string;
  readonly mark: "same" | "added" | "removed";
}

export const diffText = (before: string, after: string): ReadonlyArray<TextLine> =>
  align(before.split(/\r?\n/), after.split(/\r?\n/), (a, b) => a.trim() === b.trim()).map(({ before: a, after: b }) =>
    b === undefined ? { text: a!, mark: "removed" } : { text: b, mark: a === undefined ? "added" : "same" },
  );

/**
 * A line that was dropped or left out may have been the one that gave a node its name. Every node
 * gets the name of the version that won, once.
 */
const settleNames = (lines: ReadonlyArray<string>, plan: ReviewPlan, kept: ReadonlySet<string>): ReadonlyArray<string> => {
  const [before, after] = [namesIn(plan.before), namesIn(plan.after)];
  const droppedNodes = new Set(
    plan.changes.filter((c) => !kept.has(c.id)).flatMap((c) => c.parts.filter((k) => k.startsWith("node:")).map((k) => k.slice("node:".length))),
  );
  const named = new Set<string>();
  const used = new Set<string>();
  const out = lines.map((line) =>
    redefine(line, (id) => {
      used.add(id);
      const winner = droppedNodes.has(id) ? (before.get(id) ?? after.get(id)) : after.has(id) ? after.get(id) : used.has(id) ? before.get(id) : undefined;
      if (winner === undefined || named.has(id)) return "";
      named.add(id);
      return winner;
    }),
  );
  return out;
};

/** The ids of the things a source holds. */
const thingsIn = (source: string, kind: SourceKind): ReadonlySet<string> =>
  new Set(
    readLines(source.split(/\r?\n/), kind)
      .filter((l) => ["edges", "define", "open"].includes(l.statement.kind) && !/^\s*(?:subgraph|namespace)\b/i.test(l.text))
      .flatMap((l) => l.statement.ids)
      .filter((id) => id !== "[*]" && !id.startsWith("note:")),
  );

/** Something that only a dropped or a left out arrow named would vanish with it, so it gets a line of its own. */
const restoreLost = (lines: ReadonlyArray<string>, plan: ReviewPlan, kept: ReadonlySet<string>): ReadonlyArray<string> => {
  const [before, after, now] = [plan.before, plan.after, lines.join("\n")].map((x) => thingsIn(x, plan.kind)) as [ReadonlySet<string>, ReadonlySet<string>, ReadonlySet<string>];
  const keptParts = new Set(plan.changes.filter((c) => kept.has(c.id)).flatMap((c) => c.parts));
  const touched = (id: string): boolean => keptParts.has(`node:${id}`) || keptParts.has(`entity:${id}`);
  const lost = [...new Set([...before, ...after])].filter((id) => {
    if (now.has(id)) return false;
    return before.has(id) && after.has(id) ? true : before.has(id) !== touched(id);
  });
  if (lost.length === 0) return lines;
  const end = lines.findLastIndex((l) => l.trim().length > 0) + 1;
  const write = (id: string): string => (plan.kind === "class" ? `  class ${id}` : plan.kind === "er" && /[^\w.-]/.test(id) ? `  "${id}"` : `  ${id}`);
  return [...lines.slice(0, end), ...lost.map(write), ...lines.slice(end)];
};

/** Message numbers count from the top, so they shift when only some messages are kept. */
const renumber = (lines: ReadonlyArray<{ readonly text: string; readonly row: number }>, plan: ReviewPlan): ReadonlyArray<string> => {
  const isMessage = (text: string): boolean => {
    const s = readStatement(text, "sequence");
    return s.kind === "message" && s.edges.length > 0;
  };
  const count = (rows: ReadonlyArray<number>): ReadonlyMap<number, number> => new Map(rows.map((row, i) => [i + 1, row]));
  const messages = plan.rows.flatMap((r, i) => (isMessage(r.text) ? [i] : []));
  const inAfter = count(messages.filter((i) => plan.rows[i]!.side !== "before"));
  const inBefore = count(messages.filter((i) => plan.rows[i]!.side !== "after"));
  const now = new Map(lines.filter((l) => isMessage(l.text)).map((l, i) => [l.row, i + 1]));
  return lines.flatMap(({ text, row }) => {
    const m = /^(\s*%%\s*@arc\s+(?:focal|link)-messages?\s*:?\s*)([\d,\s]+)$/i.exec(text) ?? /^(\s*%%\s*@arc\s+step\s+)(\d+)(\s*:.*)$/i.exec(text);
    if (m === null) return [text];
    const from = plan.rows[row]!.side === "before" ? inBefore : inAfter;
    const moved = m[2]!.split(/[,\s]+/).filter((n) => n.length > 0).flatMap((n) => now.get(from.get(Number(n)) ?? -1) ?? []);
    return moved.length === 0 ? [] : [`${m[1]!}${moved.join(", ")}${m[3] ?? ""}`];
  });
};

/** The source with the kept changes made and the others not. */
export const applyReview = (plan: ReviewPlan, kept: ReadonlySet<string>): string => {
  if (plan.changes.every((c) => kept.has(c.id))) return plan.after;
  if (plan.changes.every((c) => !kept.has(c.id))) return plan.before;
  const lines = plan.rows.flatMap((row, i) => {
    const there =
      row.side === "same" || (row.side === "after" ? row.owners.every((id) => kept.has(id)) : !row.owners.some((id) => kept.has(id)));
    return there ? [{ text: row.text, row: i }] : [];
  });
  if (plan.kind === "sequence") return renumber(lines, plan).join("\n");
  if (plan.kind === "text") return lines.map((l) => l.text).join("\n");
  const texts = restoreLost(lines.map((l) => l.text), plan, kept);
  return (plan.kind === "flowchart" ? settleNames(texts, plan, kept) : texts).join("\n");
};
