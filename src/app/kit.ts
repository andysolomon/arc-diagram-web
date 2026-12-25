/** Pieces the walk, compare, share, review and link screens have in common. */
import { Effect, Schema } from "effect";
import { Command } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Mark } from "../story/compare.ts";

/** Text drawn in characters needs a font whose box-drawing characters join up. */
export const TEXT_CHARSETS = [
  ["colour", "Color"],
  ["unicode", "Plain"],
  ["ascii", "ASCII only"],
] as const;
export type TextCharset = (typeof TEXT_CHARSETS)[number][0];

export const segmented = <Msg, T extends string>(
  h: Html.H<Msg>,
  label: string,
  options: ReadonlyArray<readonly [value: T, name: string]>,
  current: T,
  choose: (value: T) => Msg,
) =>
  h.div
    .class("seg")
    .attrs({ role: "group", "aria-label": label })
    .children(
      ...options.map(([value, name]) =>
        h.button
          .attrs({ type: "button", "aria-pressed": `${value === current}` })
          .on("click", choose(value))
          .children(name),
      ),
    );

export const markBadge = <Msg>(h: Html.H<Msg>, mark: Mark) =>
  h.span
    .class("mark", `is-${mark}`)
    .attrs({ role: "img", "aria-label": mark })
    .children(mark === "added" ? "+" : mark === "removed" ? "−" : "~");

interface Run {
  readonly text: string;
  readonly style: Record<string, string>;
}

/** The colours of a terminal, read back from its escape codes. */
export const ansiRuns = (text: string): ReadonlyArray<Run> => {
  const runs: Array<Run> = [];
  let style: Record<string, string> = {};
  let at = 0;
  const push = (end: number) => {
    if (end > at) runs.push({ text: text.slice(at, end), style });
  };
  for (const found of text.matchAll(/\x1b\[([\d;]*)m/g)) {
    push(found.index);
    at = found.index + found[0].length;
    const codes = found[1]!.split(";").map(Number);
    style = { ...style };
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i]!;
      if (code === 0) style = {};
      else if (code === 1) style["font-weight"] = "700";
      else if (code === 22) delete style["font-weight"];
      else if ((code === 38 || code === 48) && codes[i + 1] === 2) {
        style[code === 38 ? "color" : "background-color"] = `rgb(${codes.slice(i + 2, i + 5).join(", ")})`;
        i += 4;
      }
    }
  }
  push(text.length);
  return runs;
};

export const plainText = (text: string): string => text.replace(/\x1b\[[\d;]*m/g, "");

/** A drawing in characters, sized so that its longest line fits across. */
export const textDrawing = <Msg>(h: Html.H<Msg>, text: string, label: string) =>
  h.pre
    .class("text-drawing")
    .attrs({ role: "img", "aria-label": label })
    .style({ "--columns": String(Math.max(20, ...plainText(text).split("\n").map((l) => l.length))) })
    .children(...ansiRuns(text.replace(/\n+$/, "")).map((run) => h.span.style(run.style).children(run.text)));

/** Copies, and answers with what to tell the person. */
export const CopyText = Command.make("CopyText", { args: { text: Schema.String, done: Schema.String } }, ({ text, done }) =>
  Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
    Effect.as(done),
    Effect.catch(() => Effect.succeed("Your browser blocked the copy")),
  ),
);

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
