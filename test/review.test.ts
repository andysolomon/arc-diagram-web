import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import type { FlowchartModel } from "../src/engine/diagrams/flowchart/model.ts";
import { renderLiveDiagram, type LiveRenderOptions } from "../src/engine/pipeline.ts";
import { openReview } from "../src/story/open.ts";
import { DIAGRAM_EXAMPLES } from "../src/examples/catalog.ts";
import type { PartChange } from "../src/story/compare.ts";
import { keptPart, showParts } from "../src/story/show.ts";
import { applyReview, decide, readChangeNotes, type ReviewPlan } from "../src/story/review.ts";

const OPTIONS: LiveRenderOptions = { theme: "arc", mode: "light", dots: false };
const open = (before: string, after: string) => Effect.runPromise(openReview(before, after, OPTIONS));
const render = (source: string) => Effect.runPromise(renderLiveDiagram(source, OPTIONS));
const all = (plan: ReviewPlan) => new Set(plan.changes.map((c) => c.id));
const changeTitled = (plan: ReviewPlan, title: string) => {
  const found = plan.changes.find((c) => c.title === title);
  assert.ok(found, `no change titled "${title}" in: ${plan.changes.map((c) => c.title).join(" / ")}`);
  return found;
};

const TODAY = `flowchart LR
  Web([Web checkout<br/>POST /orders]) --> API[Orders API<br/>no retry key]
  API -->|charges inline| Stripe[Stripe<br/>PaymentIntents]
  API -->|pending| DB[(Orders DB<br/>Postgres)]
  Cron[Nightly reconcile<br/>cron 02:00] --> DB
  DB --> Mail[Receipt email]`;
const PROPOSED = `flowchart LR
  %% @arc change "A queue and a worker take over the Stripe call": Queue, Worker, API->Stripe | Checkout waits on Stripe today.
  Web([Web checkout<br/>POST /orders]) --> API[Orders API<br/>idempotency key]
  API --> Queue[[Payment queue<br/>at-least-once]]
  Queue --> Worker[Charge worker<br/>3 retries]
  Worker -->|charge| Stripe[Stripe<br/>PaymentIntents]
  Worker -->|paid| DB[(Orders DB<br/>Postgres)]
  Worker -->|declined| DLQ[Dead letters]
  API -->|pending| DB
  DB --> Mail[Receipt email]`;

test("review: an agent's proposal becomes changes in its words, each with what it needs", async () => {
  const { plan } = await open(TODAY, PROPOSED);
  assert.deepEqual(
    plan.changes.map((c) => c.title).sort(),
    ["A queue and a worker take over the Stripe call", "Add Dead letters", "Change Orders API", "Remove Nightly reconcile"],
  );
  const queue = changeTitled(plan, "A queue and a worker take over the Stripe call");
  assert.equal(queue.why, "Checkout waits on Stripe today.");
  assert.deepEqual(changeTitled(plan, "Add Dead letters").needs, [queue.id]);
});

test("review: keeping everything gives the proposal and dropping everything gives back the original", async () => {
  const { plan } = await open(TODAY, PROPOSED);
  assert.equal(applyReview(plan, all(plan)), readChangeNotes(PROPOSED).source);
  assert.ok(!applyReview(plan, all(plan)).includes("@arc change"), "notes to the reviewer are not saved");
  assert.equal(applyReview(plan, new Set()), TODAY);
});

test("review: dropping a change drops what needs it, and keeping one keeps what it needs", async () => {
  const { plan } = await open(TODAY, PROPOSED);
  const queue = changeTitled(plan, "A queue and a worker take over the Stripe call").id;
  const letters = changeTitled(plan, "Add Dead letters").id;
  const without = decide(plan, all(plan), queue, false);
  assert.ok(!without.has(queue) && !without.has(letters));
  const back = decide(plan, without, letters, true);
  assert.ok(back.has(queue) && back.has(letters));
});

test("review: a node keeps its old name when only its rename is dropped", async () => {
  const { plan } = await open(TODAY, PROPOSED);
  const kept = decide(plan, all(plan), changeTitled(plan, "Change Orders API").id, false);
  const r = await render(applyReview(plan, kept));
  assert.equal(r.kind, "flowchart");
  assert.equal(r.model.nodes.find((n) => n.id === "API")!.sublabel, "no retry key");
  assert.ok(r.model.nodes.some((n) => n.id === "Queue"));
});

test("review: a sequence keeps its blocks and activations whole, and its highlight on the same message", async () => {
  const before = `sequenceDiagram
  %% @arc focal-message: 3
  participant A as App
  participant B as Api
  A->>+B: Order
  B-->>-A: OK
  A->>B: Track
  A->>B: Rate`;
  const after = `sequenceDiagram
  %% @arc focal-message: 4
  participant A as App
  participant Q as Queue
  participant B as Api
  A->>+B: Order
  B->>Q: Enqueue
  B-->>-A: Accepted
  A->>B: Track
  alt happy
    A->>B: Rate
  else not
    A->>B: Complain
  end`;
  const { plan } = await open(before, after);
  const blocks = plan.changes.find((c) => c.title.includes("Complain"));
  assert.ok(blocks !== undefined);
  const r = await render(applyReview(plan, new Set([blocks.id])));
  assert.equal(r.kind, "sequence");
  assert.deepEqual(r.model.actors.map((a) => a.id), ["A", "B"]);
  const focal = r.model.statements.find((s) => s.kind === "message" && s.styleKind === "focal");
  assert.ok(focal?.kind === "message" && focal.text === "Track", "the highlight follows its message");
});

test("review: a type with no curated drawing is still reviewed line by line", async () => {
  const before = "gantt\n  dateFormat YYYY-MM-DD\n  section Build\n  API :a1, 2026-01-01, 5d\n";
  const after = "gantt\n  dateFormat YYYY-MM-DD\n  section Build\n  API :a1, 2026-01-01, 8d\n  UI :a2, after a1, 3d\n";
  const r = await open(before, after);
  assert.equal(r.comparison, undefined);
  assert.equal(r.plan.changes.length, 1);
  assert.equal(applyReview(r.plan, new Set()), before);
});

/* ---------------------------------------------------------------- random edits */

const random = (seed: number) => {
  let a = seed;
  const next = (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number): number => Math.floor(next() * n);
  return { chance: (p: number): boolean => next() < p, int, pick: <T>(xs: ReadonlyArray<T>): T => xs[int(xs.length)]! };
};
type Random = ReturnType<typeof random>;

interface Chart {
  readonly nodes: Map<string, string>;
  edges: Array<{ from: string; to: string; label: string }>;
}

/** Writes a chart the way people do: names where a node first comes up, and now and then a chain. */
const write = (chart: Chart, rnd: Random, header: string): string => {
  const said = new Set<string>();
  const say = (id: string): string => {
    if (said.has(id)) return id;
    said.add(id);
    return `${id}${chart.nodes.get(id)!}`;
  };
  const lines = [header];
  if (rnd.chance(0.3)) for (const id of chart.nodes.keys()) lines.push(`  ${say(id)}`);
  for (let i = 0; i < chart.edges.length; i += 1) {
    const e = chart.edges[i]!;
    let line = `  ${say(e.from)} -->${e.label === "" ? "" : `|${e.label}|`} ${say(e.to)}`;
    while (chart.edges[i + 1]?.from === chart.edges[i]!.to && rnd.chance(0.5)) {
      i += 1;
      const next = chart.edges[i]!;
      line += ` -->${next.label === "" ? "" : `|${next.label}|`} ${say(next.to)}`;
    }
    lines.push(line);
  }
  for (const id of chart.nodes.keys()) if (!said.has(id)) lines.push(`  ${say(id)}`);
  return lines.join("\n");
};

const WORDS = ["Orders", "Queue", "Worker", "Mail", "Ledger", "Search", "Cache", "Billing"];
const definition = (rnd: Random): string => rnd.pick(["[%]", "([%])", "{%}", "[(%)]", "[%<br/>note]"]).replace("%", `${rnd.pick(WORDS)} ${rnd.int(99)}`);

const makeChart = (rnd: Random): Chart => {
  const ids = Array.from({ length: 3 + rnd.int(5) }, (_, i) => `N${i}`);
  const edges = Array.from({ length: ids.length + rnd.int(3) }, () => ({ from: rnd.pick(ids), to: rnd.pick(ids), label: rnd.chance(0.3) ? `to ${rnd.int(9)}` : "" }));
  const seen = new Set<string>();
  return {
    nodes: new Map(ids.map((id) => [id, definition(rnd)])),
    edges: edges.filter((e) => e.from !== e.to && !seen.has(`${e.from}>${e.to}`) && seen.add(`${e.from}>${e.to}`)),
  };
};

const edit = (chart: Chart, rnd: Random): Chart => {
  const next: Chart = { nodes: new Map(chart.nodes), edges: chart.edges.map((e) => ({ ...e })) };
  for (let i = 1 + rnd.int(5); i > 0; i -= 1) {
    const ids = [...next.nodes.keys()];
    const joined = (from: string, to: string): boolean => from === to || next.edges.some((e) => e.from === from && e.to === to);
    const id = rnd.pick(ids);
    switch (rnd.int(6)) {
      case 0: {
        const fresh = `X${next.nodes.size}${i}`;
        next.nodes.set(fresh, definition(rnd));
        const at = rnd.int(next.edges.length + 1);
        next.edges.splice(at, 0, rnd.chance(0.5) ? { from: id, to: fresh, label: "" } : { from: fresh, to: id, label: "new" });
        break;
      }
      case 1:
        if (ids.length > 2) {
          next.nodes.delete(id);
          next.edges = next.edges.filter((e) => e.from !== id && e.to !== id);
        }
        break;
      case 2:
        next.nodes.set(id, definition(rnd));
        break;
      case 3: {
        const to = rnd.pick(ids);
        if (!joined(id, to)) next.edges.splice(rnd.int(next.edges.length + 1), 0, { from: id, to, label: "" });
        break;
      }
      case 4:
        next.edges.splice(rnd.int(next.edges.length), 1);
        break;
      default: {
        const e = next.edges[rnd.int(Math.max(1, next.edges.length))];
        if (e !== undefined) e.label = `say ${rnd.int(9)}`;
      }
    }
  }
  return next;
};

const facts = (m: FlowchartModel) => ({
  nodes: new Map(m.nodes.map((n) => [n.id, `${n.shape} ${n.label} ${n.sublabel ?? ""}`])),
  edges: new Map(m.edges.map((e) => [`${e.from}>${e.to}`, e.label ?? ""])),
});

test("review: any mix of kept and dropped changes gives exactly those changes", async () => {
  let mixed = 0;
  for (let seed = 1; seed <= 400; seed += 1) {
    const rnd = random(seed);
    const chart = makeChart(rnd);
    const before = write(chart, rnd, "flowchart LR");
    const after = write(edit(chart, rnd), rnd, "flowchart LR");
    if (before === after) continue;
    const opened = await open(before, after);
    const { plan, comparison } = opened;
    assert.ok(comparison !== undefined, `seed ${seed}: ${opened.reason}`);
    const [was, is] = await Promise.all([render(before), render(after)]);
    assert.ok(was.kind === "flowchart" && is.kind === "flowchart");
    const [old, now] = [facts(was.model), facts(is.model)];

    let kept: ReadonlySet<string> = all(plan);
    for (const c of plan.changes) if (rnd.chance(0.5)) kept = decide(plan, kept, c.id, false);
    if (kept.size > 0 && kept.size < plan.changes.length) mixed += 1;

    const want = { nodes: new Map(old.nodes), edges: new Map(old.edges) };
    const partOf = new Map(comparison.parts.map((p) => [p.key, p]));
    for (const c of plan.changes.filter((x) => kept.has(x.id))) {
      for (const key of c.parts) {
        const p = partOf.get(key)!;
        const [at, map, to] = key.startsWith("node:") ? [p.ids[0]!, want.nodes, now.nodes] : [`${p.ids[0]}>${p.ids[1]}`, want.edges, now.edges];
        if (p.mark === "removed") map.delete(at);
        else map.set(at, to.get(at)!);
      }
    }
    // An arrow between two new nodes is only there with both.
    for (const at of want.edges.keys()) if (!at.split(">").every((id) => want.nodes.has(id))) want.edges.delete(at);
    const source = applyReview(plan, kept);
    const got = await render(source);
    assert.ok(got.kind === "flowchart", `seed ${seed}: ${source}`);
    const context = `seed ${seed}\n${before}\n---\n${after}\n--- kept ${plan.changes.filter((c) => kept.has(c.id)).map((c) => c.title).join(" / ")}\n${source}`;
    const sorted = (m: Map<string, string>) => [...m].sort(([a], [b]) => a.localeCompare(b));
    assert.deepEqual(sorted(facts(got.model).nodes), sorted(want.nodes), context);
    assert.deepEqual(sorted(facts(got.model).edges), sorted(want.edges), context);

    // And the drawing shows the diagram that gets saved
    const shown = showParts(comparison.parts, "after", keptPart(plan.changes, kept));
    const drawn = (map: ReadonlyMap<string, string>, kind: string, at: (p: PartChange) => string) => {
      const ids = new Set(map.keys());
      for (const p of comparison.parts.filter((x) => x.key.startsWith(kind))) {
        if (shown.hidden.includes(p.key)) ids.delete(at(p));
        else ids.add(at(p));
      }
      return [...ids].sort();
    };
    assert.deepEqual(drawn(old.nodes, "node:", (p) => p.ids[0]!), [...facts(got.model).nodes.keys()].sort(), context);
    assert.deepEqual(drawn(old.edges, "edge:", (p) => `${p.ids[0]}>${p.ids[1]}`), [...facts(got.model).edges.keys()].sort(), context);
  }
  assert.ok(mixed > 100, `only ${mixed} mixed reviews were tried`);
});

test("review: lines taken out of or put into any example still draw, whatever is kept", async () => {
  const rnd = random(7);
  const drawn = (source: string) => Effect.runPromise(renderLiveDiagram(source, OPTIONS).pipe(Effect.option));
  const reviewed = new Map<string, number>();
  for (const example of DIAGRAM_EXAMPLES.filter((e) => e.curated)) {
    const whole = example.source.trimEnd();
    for (let i = 0; i < 12; i += 1) {
      const lines = whole.split("\n");
      for (let n = 1 + rnd.int(4); n > 0; n -= 1) lines.splice(1 + rnd.int(lines.length - 1), 1);
      const cut = lines.join("\n");
      const parsed = await drawn(cut);
      if (parsed._tag === "None" || parsed.value.kind === "fallback") continue;
      for (const [before, after] of [[cut, whole], [whole, cut]] as const) {
        const { plan, comparison } = await open(before, after);
        if (comparison === undefined) continue;
        let kept: ReadonlySet<string> = all(plan);
        for (const c of plan.changes) if (rnd.chance(0.5)) kept = decide(plan, kept, c.id, false);
        const source = applyReview(plan, kept);
        const got = await drawn(source);
        const context = `${example.id}\n${before}\n---\n${after}\n---\n${source}`;
        assert.ok(got._tag === "Some" && got.value.kind !== "fallback", context);
        reviewed.set(example.typeLabel, (reviewed.get(example.typeLabel) ?? 0) + 1);
      }
    }
  }
  assert.equal(reviewed.size, 5, "every curated type was reviewed");
});

test("review: what was put by hand is there in both drawings, and its place goes with it", async () => {
  const before = "flowchart LR\n  subgraph Core\n    A[Web] --> B[API]\n  end\n  B --> C[Stripe]\n";
  const after = `flowchart LR
  %% @arc pos Queue 420 420
  %% @arc pos B 300 260
  %% @arc pad Core 10 40 10 10
  subgraph Core
    A[Web] --> B[API]
  end
  B --> Queue[[Queue]]
  Queue --> C[Stripe]
`;
  const review = await Effect.runPromise(openReview(before, after, { theme: "arc", mode: "dark", dots: false, showLegend: false }));
  assert.ok(review.comparison !== undefined);
  const boxes = (svg: string): ReadonlyMap<string, ReadonlyArray<number>> =>
    new Map(
      [...svg.matchAll(/<g[^>]*data-node-id="([^"]+)"[^>]*>[\s\S]*?<rect([^>]*)>/g)].map(([, id, rect]) => [
        id!,
        ["x", "y", "width", "height"].map((k) => Number(new RegExp(`\\b${k}="([-\\d.]+)"`).exec(rect!)?.[1])),
      ]),
    );
  const [was, is] = [boxes(review.comparison.beforeSvg), boxes(review.comparison.afterSvg)];
  assert.deepEqual(was, is);
  const centre = (id: string): readonly [number, number] => {
    const [x, y, w, h] = is.get(id)!;
    return [x! + w! / 2, y! + h! / 2];
  };
  const [queue, api] = [centre("Queue"), centre("B")];
  assert.deepEqual([queue[0] - api[0], queue[1] - api[1]].map(Math.round), [120, 160]);

  const queueChange = review.plan.changes.find((c) => /Queue/.test(c.title))!;
  const all = review.plan.changes.map((c) => c.id);
  assert.match(applyReview(review.plan, new Set(all)), /pos Queue 420 420/);
  const without = applyReview(review.plan, decide(review.plan, new Set(all), queueChange.id, false));
  assert.doesNotMatch(without, /Queue/);
  assert.match(without, /pos B 300 260/);
  assert.match(without, /pad Core 10 40 10 10/);
});
