import type { Html } from "effect/ui/html";

type IconChild<Msg> =
  | Html.SvgElement<Msg, never, SVGPathElement, "path">
  | Html.SvgElement<Msg, never, SVGCircleElement, "circle">
  | Html.SvgElement<Msg, never, SVGLineElement, "line">
  | Html.SvgElement<Msg, never, SVGRectElement, "rect">
  | Html.SvgElement<Msg, never, SVGPolylineElement, "polyline">;

type IconFn = <Msg>(
  h: Html.H<Msg>,
  size?: number,
) => Html.SvgElement<Msg, never, SVGSVGElement, "svg">;

const svgIcon = (
  size: number,
  render: <Msg>(h: Html.H<Msg>) => ReadonlyArray<IconChild<Msg>>,
): IconFn => {
  return <Msg>(h: Html.H<Msg>, s = size) =>
    h.svg
      .attrs({
        width: String(s),
        height: String(s),
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.75",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
      })
      .children(...render(h));
};

export const CursorIcon = svgIcon(16, (h) => [
  h.path.attr("d", "M4 4l7.07 17 2.51-7.39L21 11.07z"),
]);

export const HandIcon = svgIcon(16, (h) => [
  h.path.attr("d", "M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2"),
  h.path.attr("d", "M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v6"),
  h.path.attr("d", "M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8"),
  h.path.attr(
    "d",
    "M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15",
  ),
]);

export const UserPlusIcon = svgIcon(16, (h) => [
  h.path.attr("d", "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"),
  h.circle.attrs({ cx: "9", cy: "7", r: "4" }),
  h.line.attrs({ x1: "19", y1: "8", x2: "19", y2: "14" }),
  h.line.attrs({ x1: "22", y1: "11", x2: "16", y2: "11" }),
]);

export const ArrowRightIcon = svgIcon(16, (h) => [
  h.path.attr("d", "M5 12h14"),
  h.path.attr("d", "m13 6 6 6-6 6"),
]);

export const BracketsIcon = svgIcon(16, (h) => [
  h.rect.attrs({ x: "3", y: "4", width: "18", height: "16", rx: "2" }),
  h.path.attr("d", "M3 9h7l2-5"),
  h.path.attr("d", "M3 14h18"),
]);

export const StickyNoteIcon = svgIcon(16, (h) => [
  h.path.attr("d", "M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z"),
  h.path.attr("d", "M15 3v4a2 2 0 0 0 2 2h4"),
]);

export const UndoIcon = svgIcon(15, (h) => [
  h.path.attr("d", "M3 7v6h6"),
  h.path.attr("d", "M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"),
]);

export const RedoIcon = svgIcon(15, (h) => [
  h.path.attr("d", "M21 7v6h-6"),
  h.path.attr("d", "M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7"),
]);

export const PanelLeftCloseIcon = svgIcon(15, (h) => [
  h.rect.attrs({ width: "18", height: "18", x: "3", y: "3", rx: "2" }),
  h.path.attr("d", "M9 3v18"),
  h.path.attr("d", "m16 15-3-3 3-3"),
]);

export const PanelLeftOpenIcon = svgIcon(15, (h) => [
  h.rect.attrs({ width: "18", height: "18", x: "3", y: "3", rx: "2" }),
  h.path.attr("d", "M9 3v18"),
  h.path.attr("d", "m14 9 3 3-3 3"),
]);

export const PaletteIcon = svgIcon(15, (h) => [
  h.circle.attrs({ cx: "13.5", cy: "6.5", r: "0.5", fill: "currentColor" }),
  h.circle.attrs({ cx: "17.5", cy: "10.5", r: "0.5", fill: "currentColor" }),
  h.circle.attrs({ cx: "8.5", cy: "7.5", r: "0.5", fill: "currentColor" }),
  h.circle.attrs({ cx: "6.5", cy: "12.5", r: "0.5", fill: "currentColor" }),
  h.path.attr(
    "d",
    "M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z",
  ),
]);

export const SunIcon = svgIcon(15, (h) => [
  h.circle.attrs({ cx: "12", cy: "12", r: "4" }),
  h.path.attr("d", "M12 2v2"),
  h.path.attr("d", "M12 20v2"),
  h.path.attr("d", "m4.93 4.93 1.41 1.41"),
  h.path.attr("d", "m17.66 17.66 1.41 1.41"),
  h.path.attr("d", "M2 12h2"),
  h.path.attr("d", "M20 12h2"),
  h.path.attr("d", "m6.34 17.66-1.41 1.41"),
  h.path.attr("d", "m19.07 4.93-1.41 1.41"),
]);

export const MoonIcon = svgIcon(15, (h) => [
  h.path.attr("d", "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"),
]);

export const MonitorIcon = svgIcon(15, (h) => [
  h.rect.attrs({ width: "20", height: "14", x: "2", y: "3", rx: "2" }),
  h.line.attrs({ x1: "8", x2: "16", y1: "21", y2: "21" }),
  h.line.attrs({ x1: "12", x2: "12", y1: "17", y2: "21" }),
]);

export const DownloadIcon = svgIcon(15, (h) => [
  h.path.attr("d", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"),
  h.polyline.attr("points", "7 10 12 15 17 10"),
  h.line.attrs({ x1: "12", x2: "12", y1: "15", y2: "3" }),
]);

export const CopyIcon = svgIcon(15, (h) => [
  h.rect.attrs({ width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2" }),
  h.path.attr("d", "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"),
]);

export const CheckIcon = svgIcon(15, (h) => [h.path.attr("d", "M20 6 9 17l-5-5")]);

export const SparklesIcon = svgIcon(14, (h) => [
  h.path.attr(
    "d",
    "m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z",
  ),
]);

export const TrashIcon = svgIcon(14, (h) => [
  h.path.attr("d", "M3 6h18"),
  h.path.attr("d", "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"),
  h.path.attr("d", "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"),
]);

export const ChevronUpIcon = svgIcon(14, (h) => [h.path.attr("d", "m18 15-6-6-6 6")]);
export const ChevronDownIcon = svgIcon(14, (h) => [h.path.attr("d", "m6 9 6 6 6-6")]);
export const ChevronLeftIcon = svgIcon(14, (h) => [h.path.attr("d", "m15 18-6-6 6-6")]);
export const ChevronRightIcon = svgIcon(14, (h) => [h.path.attr("d", "m9 18 6-6-6-6")]);

export const ReverseIcon = svgIcon(14, (h) => [
  h.path.attr("d", "m17 2 4 4-4 4"),
  h.path.attr("d", "M3 11v-1a4 4 0 0 1 4-4h14"),
  h.path.attr("d", "m7 22-4-4 4-4"),
  h.path.attr("d", "M21 13v1a4 4 0 0 1-4 4H3"),
]);

export const PlusIcon = svgIcon(15, (h) => [
  h.path.attr("d", "M5 12h14"),
  h.path.attr("d", "M12 5v14"),
]);

export const MinusIcon = svgIcon(15, (h) => [h.path.attr("d", "M5 12h14")]);

export const FitIcon = svgIcon(15, (h) => [
  h.path.attr("d", "M8 3H5a2 2 0 0 0-2 2v3"),
  h.path.attr("d", "M21 8V5a2 2 0 0 0-2-2h-3"),
  h.path.attr("d", "M3 16v3a2 2 0 0 0 2 2h3"),
  h.path.attr("d", "M16 21h3a2 2 0 0 0 2-2v-3"),
]);

/** Four corners pointing in: the size that just fits what is inside. */
export const ShrinkIcon = svgIcon(15, (h) => [
  h.path.attr("d", "M8 3v3a2 2 0 0 1-2 2H3"),
  h.path.attr("d", "M21 8h-3a2 2 0 0 1-2-2V3"),
  h.path.attr("d", "M3 16h3a2 2 0 0 1 2 2v3"),
  h.path.attr("d", "M16 21v-3a2 2 0 0 1 2-2h3"),
]);

export const BookOpenIcon = svgIcon(15, (h) => [
  h.path.attr("d", "M12 7v14"),
  h.path.attr(
    "d",
    "M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z",
  ),
]);

export const CodeIcon = svgIcon(15, (h) => [
  h.polyline.attr("points", "16 18 22 12 16 6"),
  h.polyline.attr("points", "8 6 2 12 8 18"),
]);

export const ShapesIcon = svgIcon(15, (h) => [
  h.path.attr(
    "d",
    "M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z",
  ),
  h.rect.attrs({ x: "3", y: "14", width: "7", height: "7", rx: "1" }),
  h.circle.attrs({ cx: "17.5", cy: "17.5", r: "3.5" }),
]);

export const XIcon = svgIcon(15, (h) => [
  h.path.attr("d", "M18 6 6 18"),
  h.path.attr("d", "m6 6 12 12"),
]);

export const ZapIcon = svgIcon(14, (h) => [
  h.path.attr(
    "d",
    "M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",
  ),
]);

export const GridIcon = svgIcon(14, (h) => [
  h.circle.attrs({ cx: "5", cy: "5", r: "1", fill: "currentColor" }),
  h.circle.attrs({ cx: "12", cy: "5", r: "1", fill: "currentColor" }),
  h.circle.attrs({ cx: "19", cy: "5", r: "1", fill: "currentColor" }),
  h.circle.attrs({ cx: "5", cy: "12", r: "1", fill: "currentColor" }),
  h.circle.attrs({ cx: "12", cy: "12", r: "1", fill: "currentColor" }),
  h.circle.attrs({ cx: "19", cy: "12", r: "1", fill: "currentColor" }),
  h.circle.attrs({ cx: "5", cy: "19", r: "1", fill: "currentColor" }),
  h.circle.attrs({ cx: "12", cy: "19", r: "1", fill: "currentColor" }),
  h.circle.attrs({ cx: "19", cy: "19", r: "1", fill: "currentColor" }),
]);

export const LinkIcon = svgIcon(15, (h) => [
  h.path.attr("d", "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"),
  h.path.attr("d", "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"),
]);

export const PinIcon = svgIcon(14, (h) => [
  h.path.attr("d", "M12 17v5"),
  h.path.attr(
    "d",
    "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z",
  ),
]);

/** A small tree of boxes: the automatic layout. */
export const AutoLayoutIcon = svgIcon(15, (h) => [
  h.rect.attrs({ x: "9", y: "2", width: "6", height: "6", rx: "1" }),
  h.rect.attrs({ x: "2", y: "16", width: "6", height: "6", rx: "1" }),
  h.rect.attrs({ x: "16", y: "16", width: "6", height: "6", rx: "1" }),
  h.path.attr("d", "M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"),
  h.path.attr("d", "M12 12V8"),
]);
