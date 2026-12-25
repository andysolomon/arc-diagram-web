/**
 * Where the user has put things by hand, read from the source. This is the web app's own file:
 * `parser/annotations.ts` is shared with the arc-diagram skill, which doesn't draw pins yet.
 */

/** Where the user put a node or entity by hand: its centre, in the frame of the automatic layout. */
export interface PinAnnotation {
  readonly x: number;
  readonly y: number;
}

/**
 * How far the user has moved each side of a subgraph or composite state out from where the
 * automatic layout draws it. Negative on a side that was moved in, after its members were moved.
 */
export interface PadAnnotation {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface Positions {
  /** Flowchart, State and ER `%% @arc pos <id> <x> <y>` pinned positions, by node or entity id. */
  readonly pins: Readonly<Record<string, PinAnnotation>>;
  /** Flowchart and State `%% @arc pad <id> <top> <right> <bottom> <left>` resized groups, by subgraph or composite id. */
  readonly pads: Readonly<Record<string, PadAnnotation>>;
}

export const readPositions = (source: string): Positions => {
  const pins: Record<string, PinAnnotation> = {};
  const pads: Record<string, PadAnnotation> = {};
  for (const line of source.split(/\r?\n/)) {
    const pos = /^\s*%%\s*@arc\s+pos\s+(\S+)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*$/i.exec(line);
    if (pos !== null) pins[pos[1]!] = { x: Number(pos[2]), y: Number(pos[3]) };
    const pad = /^\s*%%\s*@arc\s+pad\s+(\S+)((?:\s+-?\d+(?:\.\d+)?){4})\s*$/i.exec(line);
    if (pad !== null) {
      const [top, right, bottom, left] = pad[2]!.trim().split(/\s+/).map(Number);
      pads[pad[1]!] = { top: top!, right: right!, bottom: bottom!, left: left! };
    }
  }
  return { pins, pads };
};
