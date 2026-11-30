/**
 * Pure placement math for the room scene. No Phaser imports.
 *
 * The scene works in art coordinates: the coordinate system of the room art
 * (`art/room/layout.json`, a 2000×1000 canvas). The game's 1280×800 safe area
 * is centred in that canvas, exactly as `art/room/compose.py` crops its "safe"
 * compositions, at one design unit per art unit. The camera then shows the
 * part of the art canvas that the current world covers, centred on the safe
 * area; outside the art's bounds the edge fill takes over.
 */
import type { EdgePaint, LayerBounds, PropPlacement, RoomLayout } from './art';
import type { Rect, Size } from './layout';
import { SAFE_HEIGHT, SAFE_WIDTH } from './layout';

/** The safe area in art coordinates (centred in the art canvas). */
export function artSafeArea(layout: RoomLayout): Rect {
  const [width, height] = layout.canvas;
  return {
    x: (width - SAFE_WIDTH) / 2,
    y: (height - SAFE_HEIGHT) / 2,
    width: SAFE_WIDTH,
    height: SAFE_HEIGHT,
  };
}

/**
 * The part of the art plane the current world shows. The world centres the
 * safe area, so its centre is the safe area's centre.
 */
export function visibleArtRect(layout: RoomLayout, world: Size): Rect {
  const safe = artSafeArea(layout);
  return {
    x: safe.x + (safe.width - world.width) / 2,
    y: safe.y + (safe.height - world.height) / 2,
    width: world.width,
    height: world.height,
  };
}

/** A flat band painted outside a layer's bounds. */
export interface EdgeBand extends Rect {
  /** `0xRRGGBB` */
  readonly color: number;
  readonly alpha: number;
}

/** A band filled by stretching one column of a layer's texture. */
export interface EdgeStretch extends Rect {
  /** Column to stretch, in the layer's own pixels from its left edge. */
  readonly sourceX: number;
}

export interface EdgeFill {
  readonly bands: readonly EdgeBand[];
  readonly stretches: readonly EdgeStretch[];
}

/** Parses `#rrggbb` into `0xRRGGBB`. */
export function parseColor(hex: string): number {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match?.[1]) {
    throw new Error(`not a #rrggbb colour: ${hex}`);
  }
  return Number.parseInt(match[1], 16);
}

/**
 * Fills the visible area outside a layer's bounds, per the art guide: above
 * and below the bounds the recorded edge paint covers the full visible width;
 * left and right of the bounds, within the bounds' height, the outermost
 * columns are stretched.
 *
 * Every row of a layer is constant across its side margin, so for an opaque
 * layer a stretched column may start half a margin inside the bounds. That
 * overlap hides the seam at fractional device pixels, like compose.py's join
 * inside the margin. A translucent layer must not be painted twice, so its
 * columns start exactly at the bounds.
 */
export function edgeFill(
  bounds: LayerBounds,
  edges: { readonly top: EdgePaint; readonly bottom: EdgePaint },
  view: Rect,
  opaque = true,
): EdgeFill {
  const bands: EdgeBand[] = [];
  const stretches: EdgeStretch[] = [];
  const top = bounds.y;
  const bottom = bounds.y + bounds.height;
  const left = bounds.x;
  const right = bounds.x + bounds.width;
  const viewRight = view.x + view.width;
  const viewBottom = view.y + view.height;
  const sample = bounds.side_margin / 2;
  const inset = opaque ? sample : 0;

  const band = (y0: number, y1: number, paint: EdgePaint): void => {
    if (y1 > y0 && paint.opacity > 0) {
      bands.push({
        x: view.x,
        y: y0,
        width: view.width,
        height: y1 - y0,
        color: parseColor(paint.color),
        alpha: paint.opacity,
      });
    }
  };
  band(view.y, Math.min(top, viewBottom), edges.top);
  band(Math.max(bottom, view.y), viewBottom, edges.bottom);

  const y0 = Math.max(top, view.y);
  const y1 = Math.min(bottom, viewBottom);
  if (y1 > y0) {
    if (view.x < left) {
      stretches.push({
        x: view.x,
        y: y0,
        width: left + inset - view.x,
        height: y1 - y0,
        // Inside the side margin, clear of the antialiased outer edge.
        sourceX: Math.floor(sample),
      });
    }
    if (viewRight > right) {
      stretches.push({
        x: right - inset,
        y: y0,
        width: viewRight - (right - inset),
        height: y1 - y0,
        sourceX: bounds.width - 1 - Math.floor(sample),
      });
    }
  }
  return { bands, stretches };
}

/** The background's edges as paint (the background is opaque). */
export function backgroundEdges(layout: RoomLayout): { top: EdgePaint; bottom: EdgePaint } {
  const { top, bottom } = layout.background.edge;
  return { top: { color: top, opacity: 1 }, bottom: { color: bottom, opacity: 1 } };
}

/** The light state the room shows by default (compose.py's "sunny"). */
export const ROOM_STATE = 'sunny';

/** Light overlay file of the default state, as compose.py names it. */
export const LIGHT_NAME = 'sunny';

/**
 * Props of compose.py's "sunny" composition, in its insertion order (which
 * breaks ties between equal z), with one change until the glasses play
 * exists (scene 2): the glasses are still hidden under the dresser, so only
 * their temple arm shows (`glasses-peek`, as in compose.py's "morning"), and
 * the basket still blocks the gap (see {@link BLOCKING_PROPS}).
 */
export const SUNNY_PROPS = [
  'rug',
  'shelf',
  'cup',
  'dresser',
  'dresser-front',
  'basket',
  'box',
  'box-front',
  'yarn',
  'curtain-rod',
  'windowsill',
  'pear-print',
  'geranium',
  'curtain-left-open',
  'curtain-right-open',
  'window-sash-ajar',
  'glasses-peek',
  'sun-patch',
  'bowl',
] as const;

/** Offsets of the six treats around the treat position (compose.py). */
const TREAT_OFFSETS: readonly (readonly [number, number])[] = [
  [0, -2],
  [20, -5],
  [39, -3],
  [55, 0],
  [15, 2],
  [36, 2],
];

/**
 * Props that stay at their default layout position, not their sunny one,
 * until the glasses play moves them: the heavy basket stands in front of the
 * gap under the dresser and hides part of the temple arm (scenario, scene 2:
 * Naval pushes it aside). compose.py places it there for "morning".
 */
export const BLOCKING_PROPS: readonly string[] = ['basket'];

/** Where the room puts a prop's drawing (top-left corner, art coordinates). */
export function propPosition(layout: RoomLayout, name: string): readonly [number, number] {
  const prop = placement(layout, name);
  if (BLOCKING_PROPS.includes(name)) {
    return [prop.x, prop.y];
  }
  return prop.positions?.[ROOM_STATE] ?? [prop.x, prop.y];
}

/**
 * Where a blocking prop goes once it is moved aside (scene 2: Naval pushes
 * the basket): its sunny position in the layout, as compose.py places it.
 */
export function asidePosition(layout: RoomLayout, name: string): readonly [number, number] {
  const prop = placement(layout, name);
  return prop.positions?.[ROOM_STATE] ?? [prop.x, prop.y];
}

/** One prop image placed in art coordinates. */
export interface PlacedProp {
  /** Prop file name without `.svg`. */
  readonly name: string;
  /** Top-left corner in art coordinates. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly front: boolean;
  /** Draw order among all props: z first, then compose.py's insertion order. */
  readonly order: number;
}

function placement(layout: RoomLayout, name: string): PropPlacement {
  const prop = layout.props[name];
  if (!prop) {
    throw new Error(`layout.json has no prop ${name}`);
  }
  return prop;
}

/** All prop images of the sunny room, sorted in drawing order. */
export function sunnyProps(layout: RoomLayout): PlacedProp[] {
  const entries: Omit<PlacedProp, 'order'>[] = [];
  for (const name of SUNNY_PROPS) {
    const prop = placement(layout, name);
    const [x, y] = propPosition(layout, name);
    entries.push({ name, x, y, z: prop.z, front: prop.relative_to_cats === 'front' });
  }
  const treat = placement(layout, 'treat');
  for (const [dx, dy] of TREAT_OFFSETS) {
    entries.push({
      name: 'treat',
      x: treat.x + dx,
      y: treat.y + dy,
      z: treat.z,
      front: treat.relative_to_cats === 'front',
    });
  }
  // Array sort is stable, like Python's sorted() in compose.py.
  const sorted = entries
    .map((entry, index) => ({ entry, index }))
    .slice()
    .sort((a, b) => a.entry.z - b.entry.z || a.index - b.index);
  return sorted.map(({ entry }, order): PlacedProp => Object.assign({ order }, entry));
}

/**
 * Drawings of a prop's other state that the game switches to: the cup lies
 * on the floor as `cup-fallen` after it fell off the shelf, and the whole
 * `glasses` lie in view once Naval has pushed the basket aside (scene 2).
 */
export const STATE_DRAWINGS = ['cup-fallen', 'glasses'] as const;

/**
 * Drawings of props only drawn while someone holds them (layout.json
 * `held`): the glasses as Misia carries them and hands them over. Not room
 * props: never placed, never tappable, no hit mask.
 */
export const HELD_DRAWINGS = ['glasses-held'] as const;

/** Prop file names the sunny room needs, state and held drawings included (each loaded once). */
export function sunnyPropFiles(): string[] {
  return [...SUNNY_PROPS, 'treat', ...STATE_DRAWINGS, ...HELD_DRAWINGS];
}
