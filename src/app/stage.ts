/**
 * The drawing on the walk, compare, review and link pages. It takes a finished SVG and what to point
 * out in it, and does the rest on the page itself: dimming, marks, a dot along the active line,
 * and moving about.
 */
import { Effect, Queue, Schema, Stream } from "effect";
import { Component, Mount } from "effect/ui";
import { elementsFor, splitKey, type ElementKey } from "../story/elements.ts";
import type { Mark } from "../story/compare.ts";

const Key = Schema.String as unknown as Schema.Codec<ElementKey, string>;
export const ElementKeySchema = Key;

const StageArgs = {
  svg: Schema.String,
  /** The drawing of the old version, and the parts to take from it. */
  oldSvg: Schema.String,
  old: Schema.Array(Key),
  hidden: Schema.Array(Key),
  marks: Schema.Array(Schema.Struct({ key: Key, mark: Schema.Literals(["added", "removed", "changed"]) })),
  /** The parts to leave lit while the rest dims. Empty lights everything. */
  active: Schema.Array(Key),
  /** The line a dot travels along. */
  along: Schema.String,
  outlined: Schema.Array(Key),
  /** Numbered pins, for comments. */
  pins: Schema.Array(Schema.Struct({ key: Key, text: Schema.String })),
  /** What can be clicked, and what a screen reader calls it. */
  pickable: Schema.Array(Schema.Struct({ key: Key, name: Schema.String })),
  /** Off where the page scrolls past the drawing, so a swipe scrolls. */
  gestures: Schema.Boolean,
};

export type StageState = { readonly [K in keyof typeof StageArgs]: (typeof StageArgs)[K]["Type"] };

export const PLAIN_STAGE: Omit<StageState, "svg"> = {
  oldSvg: "",
  old: [],
  hidden: [],
  marks: [],
  active: [],
  along: "",
  outlined: [],
  pins: [],
  pickable: [],
  gestures: true,
};

const NS = "http://www.w3.org/2000/svg";
const PARTS = [
  "[data-node-id]",
  "path[data-edge-index]",
  "[data-edge-label]",
  "[data-edge-end]",
  "[data-cluster-id]",
  "[data-cluster-title]",
  "[data-actor-id]",
  "[data-lifeline]",
  "[data-activation]",
  "[data-message-line]",
  "[data-message-index]",
  "[data-note]",
  "[data-fragment]",
  "[data-fragment-guards]",
  "[data-entity-id]",
  "[data-relationship-index]",
  "[data-relationship-label]",
].join(",");
const STATES = ["is-dim", "is-hidden", "is-added", "is-removed", "is-changed", "is-outlined"] as const;
const BADGES: Readonly<Record<Mark, string>> = { added: "+", removed: "−", changed: "~" };
/** Lines carry their mark themselves. Rows are named by the card they sit in, which has a badge of its own. */
const UNBADGED: ReadonlySet<string> = new Set(["edge", "message", "relationship", "member", "field", "cluster", "fragment"]);

const FRAME = 28;
const NARROW_FRAME = 10;
/** A drawing is not blown up further than this to fill its frame. */
const MAX_FIT = 1.3;
/** Below this the names in a drawing are too small to read, so a walk moves in on each step instead. */
const LEGIBLE = 0.62;
const TRAVEL = 480;

interface Camera {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

const svgNode = (name: string, attributes: Readonly<Record<string, string | number>>, text?: string): SVGElement => {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
};

const parseSvg = (source: string): SVGSVGElement | undefined => {
  const root = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
  return root.tagName.toLowerCase() === "svg" ? (document.importNode(root, true) as unknown as SVGSVGElement) : undefined;
};

const takeFrom = (svg: SVGSVGElement, old: SVGSVGElement, key: ElementKey): void => {
  const now = elementsFor(svg, key);
  const was = elementsFor(old, key).map((e) => e.cloneNode(true) as SVGGraphicsElement);
  const last = now.at(-1);
  if (last === undefined) return;
  was.slice(now.length).reverse().forEach((e) => last.after(e));
  now.forEach((e, i) => (was[i] === undefined ? e.remove() : e.replaceWith(was[i])));
};

/** Arrowheads are shared by every line, so a marked line needs its own in its own colour. */
const ownArrowheads = (svg: SVGSVGElement, line: Element, mark: string): void => {
  for (const end of ["marker-start", "marker-end"]) {
    const id = /url\(#(.+?)\)/.exec(line.getAttribute(end) ?? "")?.[1];
    if (id === undefined || id.endsWith(`-${mark}`)) continue;
    const own = `${id}-${mark}`;
    if (svg.querySelector(`marker[id="${own}"]`) === null) {
      const original = svg.querySelector(`marker[id="${id}"]`);
      const copy = original?.cloneNode(true) as Element | undefined;
      copy?.setAttribute("id", own);
      copy?.classList.add(`mark-${mark}`);
      if (copy !== undefined) original?.after(copy);
    }
    line.setAttribute(end, `url(#${own})`);
  }
};

const isLine = (e: Element): e is SVGGeometryElement => e instanceof SVGGeometryElement && /^(?:path|line|polyline)$/i.test(e.tagName);
const lineOf = (e: Element): SVGGeometryElement | undefined =>
  isLine(e) ? e : [...e.querySelectorAll("path,line,polyline")].find(isLine);

export type StageEvent = { readonly _tag: "Picked"; readonly key: ElementKey };

export const DiagramStage = Mount.makeStream(
  "DiagramStage",
  { args: StageArgs },
  (host: HTMLElement, first, changes) =>
    Stream.callback<StageEvent>((queue) =>
      Effect.gen(function* () {
        const still = window.matchMedia("(prefers-reduced-motion: reduce)");
        let state: StageState = first;
        let svg: SVGSVGElement | undefined;
        let over: SVGElement | undefined;
        let size = { width: 1, height: 1 };
        let camera: Camera = { x: 0, y: 0, scale: 1 };
        let moved = false;
        let flight = 0;
        let dot = 0;

        const reset = document.createElement("button");
        reset.type = "button";
        reset.className = "stage-fit";
        reset.textContent = "Fit";
        reset.hidden = true;

        const setCamera = (next: Camera) => {
          camera = next;
          svg?.setAttribute("viewBox", `${next.x} ${next.y} ${host.clientWidth / next.scale} ${host.clientHeight / next.scale}`);
        };
        const centredOn = (x: number, y: number, scale: number): Camera => ({
          x: x - host.clientWidth / scale / 2,
          y: y - host.clientHeight / scale / 2,
          scale,
        });
        const fitScale = (w: number, h: number, most: number) => {
          const frame = host.clientWidth < 600 ? NARROW_FRAME : FRAME;
          return Math.min(most, Math.max(40, host.clientWidth - frame * 2) / Math.max(1, w), Math.max(40, host.clientHeight - frame * 2) / Math.max(1, h));
        };
        /** What the reader is looking at: the step, or the change they pointed to. */
        const subject = () => (state.active.length > 0 ? state.active : state.outlined);

        /** Where a part is, in the drawing's own units. */
        const boxOf = (elements: ReadonlyArray<SVGGraphicsElement>) => {
          const inverse = svg?.getScreenCTM()?.inverse();
          if (inverse === undefined) return undefined;
          const rects = elements.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 || r.height > 0);
          if (rects.length === 0) return undefined;
          const a = new DOMPoint(Math.min(...rects.map((r) => r.left)), Math.min(...rects.map((r) => r.top))).matrixTransform(inverse);
          const b = new DOMPoint(Math.max(...rects.map((r) => r.right)), Math.max(...rects.map((r) => r.bottom))).matrixTransform(inverse);
          return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
        };

        const home = (): Camera => {
          const whole = fitScale(size.width, size.height, MAX_FIT);
          const near = svg !== undefined && subject().length > 0 && whole < LEGIBLE;
          if (near) {
            // A lifeline runs the length of the page, so a step is where its message and notes are
            const keys = subject().filter((k) => splitKey(k)[0] !== "actor");
            const box = boxOf((keys.length > 0 ? keys : subject()).flatMap((k) => elementsFor(svg!, k)));
            if (box !== undefined) {
              return centredOn(box.x + box.width / 2, box.y + box.height / 2, Math.max(whole, fitScale(box.width + 40, box.height + 40, 1)));
            }
          }
          return centredOn(size.width / 2, size.height / 2, whole);
        };

        const goHome = (animate: boolean) => {
          moved = false;
          reset.hidden = true;
          cancelAnimationFrame(flight);
          const from = camera;
          const to = home();
          if (!animate || still.matches || document.hidden) return setCamera(to);
          const started = performance.now();
          const step = (now: number) => {
            const t = Math.min(1, (now - started) / TRAVEL);
            const e = 1 - (1 - t) ** 3;
            const mix = (a: number, b: number) => a + (b - a) * e;
            setCamera({ x: mix(from.x, to.x), y: mix(from.y, to.y), scale: mix(from.scale, to.scale) });
            if (t < 1) flight = requestAnimationFrame(step);
          };
          flight = requestAnimationFrame(step);
        };
        const move = (next: Camera) => {
          cancelAnimationFrame(flight);
          moved = true;
          reset.hidden = false;
          setCamera(next);
        };
        const zoomAt = (clientX: number, clientY: number, factor: number) => {
          const at = host.getBoundingClientRect();
          const scale = Math.min(4, Math.max(0.1, camera.scale * factor));
          const px = clientX - at.left;
          const py = clientY - at.top;
          move({ x: camera.x + px / camera.scale - px / scale, y: camera.y + py / camera.scale - py / scale, scale });
        };

        const insert = () => {
          const next = parseSvg(state.svg);
          if (next === undefined) return;
          const old = state.old.length > 0 ? parseSvg(state.oldSvg) : undefined;
          if (old !== undefined) for (const key of state.old) takeFrom(next, old, key);
          const [, , width = 1, height = 1] = (next.getAttribute("viewBox") ?? "").split(/\s+/).map(Number);
          const resized = width !== size.width || height !== size.height;
          size = { width, height };
          next.setAttribute("width", "100%");
          next.setAttribute("height", "100%");
          next.classList.add("stage-svg");
          over = svgNode("g", { class: "stage-over", "aria-hidden": "true" });
          next.append(over);
          svg?.remove();
          host.append(next, reset);
          svg = next;
          if (resized) goHome(false);
          else setCamera(camera);
        };

        const travel = () => {
          cancelAnimationFrame(dot);
          if (svg === undefined || state.along === "") return;
          const line = elementsFor(svg, state.along as ElementKey).map(lineOf).find((l) => l !== undefined);
          const length = line?.getTotalLength() ?? 0;
          if (line === undefined || length === 0) return;
          const token = svgNode("circle", { class: "stage-dot", r: 6 });
          over?.append(token);
          const put = (part: number) => {
            const p = line.getPointAtLength(length * part);
            token.setAttribute("cx", String(p.x));
            token.setAttribute("cy", String(p.y));
          };
          if (still.matches) return put(0.5);
          const takes = Math.max(700, Math.min(1500, length * 3.2));
          const started = performance.now();
          const step = (now: number) => {
            const t = Math.min(1, ((now - started) % (takes + 500)) / takes);
            put(t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);
            dot = requestAnimationFrame(step);
          };
          dot = requestAnimationFrame(step);
        };

        const label = (key: ElementKey, kind: string, text: string, corner: "left" | "right") => {
          if (svg === undefined) return;
          const box = boxOf(elementsFor(svg, key).slice(0, 1));
          if (box === undefined) return;
          const x = corner === "left" ? box.x : box.x + box.width;
          const g = svgNode("g", { class: `stage-badge is-${kind}` });
          g.append(svgNode("circle", { cx: x, cy: box.y, r: 9 }), svgNode("text", { x, y: box.y + 4.5 }, text));
          over?.append(g);
        };

        const paint = () => {
          if (svg === undefined) return;
          const drawing = svg;
          const each = (keys: ReadonlyArray<ElementKey>, name: (typeof STATES)[number]) => {
            for (const key of keys) for (const e of elementsFor(drawing, key)) e.classList.add(name);
          };
          over?.replaceChildren();
          for (const e of drawing.querySelectorAll(STATES.map((s) => `.${s}`).join(","))) e.classList.remove(...STATES);
          drawing.classList.toggle("has-marks", state.marks.length > 0);
          each(state.hidden, "is-hidden");
          each(state.outlined, "is-outlined");
          for (const { key, mark } of state.marks) {
            each([key], `is-${mark}`);
            if (mark === "removed") continue;
            for (const e of elementsFor(drawing, key)) {
              for (const line of [e, ...e.querySelectorAll("path,line")]) ownArrowheads(drawing, line, mark);
            }
          }
          if (state.active.length > 0) {
            const lit = new Set<Element>(state.active.flatMap((k) => elementsFor(drawing, k)));
            // A group stays lit when something in it is, and what is in a lit group is lit with it
            const inLit = (e: Element) => [...lit].some((l) => l === e || l.contains(e) || e.contains(l));
            for (const e of drawing.querySelectorAll(PARTS)) e.classList.toggle("is-dim", !inLit(e));
          }
          for (const { key, mark } of state.marks) if (!UNBADGED.has(splitKey(key)[0])) label(key, mark, BADGES[mark], "left");
          const hidden = new Set(state.hidden);
          for (const { key, text } of state.pins) if (!hidden.has(key)) label(key, "pin", text, "right");
          for (const { key, name } of state.pickable) {
            const e = elementsFor(drawing, key)[0];
            if (e === undefined || hidden.has(key)) continue;
            e.setAttribute("tabindex", "0");
            e.setAttribute("role", "button");
            e.setAttribute("aria-label", name);
            e.setAttribute("data-pick", key);
          }
          travel();
        };

        const pick = (target: EventTarget | null): boolean => {
          const key = target instanceof Element ? target.closest("[data-pick]")?.getAttribute("data-pick") : undefined;
          if (key === undefined || key === null) return false;
          Queue.offerUnsafe(queue, { _tag: "Picked", key: key as ElementKey });
          return true;
        };

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const off = new AbortController();
            const on = <K extends keyof HTMLElementEventMap>(name: K, run: (e: HTMLElementEventMap[K]) => void) =>
              host.addEventListener(name, run, { signal: off.signal, passive: false });
            const fingers = new Map<number, { x: number; y: number }>();
            let travelled = 0;

            on("wheel", (e) => {
              if (!state.gestures) return;
              e.preventDefault();
              if (e.ctrlKey || e.metaKey) zoomAt(e.clientX, e.clientY, Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.01));
              else move({ ...camera, x: camera.x + e.deltaX / camera.scale, y: camera.y + e.deltaY / camera.scale });
            });
            on("pointerdown", (e) => {
              if (!state.gestures || e.target === reset) return;
              if (fingers.size === 0) travelled = 0;
              fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            });
            on("pointermove", (e) => {
              const was = fingers.get(e.pointerId);
              if (was === undefined) return;
              const now = { x: e.clientX, y: e.clientY };
              const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
              fingers.set(e.pointerId, now);
              travelled += Math.hypot(now.x - was.x, now.y - was.y);
              if (travelled < 5) return;
              if (!host.hasPointerCapture(e.pointerId)) host.setPointerCapture(e.pointerId);
              const share = other === undefined ? 1 : 0.5;
              move({ ...camera, x: camera.x - ((now.x - was.x) * share) / camera.scale, y: camera.y - ((now.y - was.y) * share) / camera.scale });
              if (other === undefined) return;
              const apart = (p: { x: number; y: number }) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
              zoomAt((now.x + other.x) / 2, (now.y + other.y) / 2, apart(now) / apart(was));
            });
            const lift = (e: PointerEvent) => void fingers.delete(e.pointerId);
            on("pointerup", lift);
            on("pointercancel", lift);
            on("dblclick", () => state.gestures && goHome(true));
            on("click", (e) => {
              if (e.target === reset) goHome(true);
              else if (travelled < 5) pick(e.target);
            });
            on("keydown", (e) => {
              if ((e.key === "Enter" || e.key === " ") && pick(e.target)) e.preventDefault();
            });

            const watch = new ResizeObserver(() => (moved ? setCamera(camera) : goHome(false)));
            watch.observe(host);
            return { off, watch };
          }),
          ({ off, watch }) =>
            Effect.sync(() => {
              off.abort();
              watch.disconnect();
              cancelAnimationFrame(flight);
              cancelAnimationFrame(dot);
              // The renderer can reuse this host for something else, whose children are not ours to clear
              svg?.remove();
              reset.remove();
            }),
        );

        let drawn = "";
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            const before = subject().join();
            state = next;
            const wanted = `${next.svg}\n${next.old.join()}`;
            if (wanted !== drawn) {
              drawn = wanted;
              insert();
            }
            paint();
            const turned = subject().join() !== before;
            if (turned && (!moved || fitScale(size.width, size.height, MAX_FIT) < LEGIBLE)) goHome(true);
          }),
        );
      }),
    ),
);

/** For a drawing with nothing to click. */
export const noPicks = Mount.map((_event: StageEvent) => Component.noop);
