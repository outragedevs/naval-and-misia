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

/**
 * The light states the room goes through in this preview: it opens in
 * compose.py's "morning" (dim light, curtains and window closed), turns
 * "sunny" in scene 3, when Mrs Helenka opens the curtains and the window,
 * and "cloudy" at the end of scene 5, when the sun dims: the morning's dim
 * light again, with the curtains and the window open and no sun patch, and
 * "evening" in scene 7, the curtains open and the window closed again
 * (docs/scenario-preview-1.md).
 */
export type RoomLight = 'morning' | 'sunny' | 'cloudy' | 'evening';

/** The light the room opens in. */
export const START_LIGHT: RoomLight = 'morning';

/** Light overlay file (art/room/light/light-<name>.svg) of each state, as compose.py names it. */
export const LIGHT_FILES: Readonly<Record<RoomLight, string>> = {
  morning: 'dim',
  sunny: 'sunny',
  cloudy: 'dim',
  evening: 'evening',
};

/** In which light states a room prop is shown. */
export type PropShows = 'always' | RoomLight;

/**
 * The room's props in compose.py's insertion order (which breaks ties
 * between equal z), each with the light states it shows in: what "morning"
 * and "sunny" have in common, and per state its curtains, window sash and
 * (sunny only) the sun patch. Two changes from compose.py: the glasses are
 * hidden under the dresser in both states (`glasses-peek`; scene 2 brings
 * them out, see DresserView), and the basket blocks the gap until scene 2
 * moves it (see {@link BLOCKING_PROPS}). The bowl and the treats of
 * compose.py's "sunny" come in scene 6 ({@link SERVED_DRAWINGS}).
 */
export const ROOM_PROPS: readonly { readonly name: string; readonly shows: PropShows }[] = [
  { name: 'rug', shows: 'always' },
  { name: 'shelf', shows: 'always' },
  { name: 'cup', shows: 'always' },
  { name: 'dresser', shows: 'always' },
  { name: 'dresser-front', shows: 'always' },
  { name: 'basket', shows: 'always' },
  { name: 'box', shows: 'always' },
  { name: 'box-front', shows: 'always' },
  { name: 'yarn', shows: 'always' },
  { name: 'curtain-rod', shows: 'always' },
  { name: 'windowsill', shows: 'always' },
  { name: 'pear-print', shows: 'always' },
  { name: 'geranium', shows: 'always' },
  { name: 'curtain-left-closed', shows: 'morning' },
  { name: 'curtain-left-open', shows: 'sunny' },
  { name: 'curtain-right-closed', shows: 'morning' },
  { name: 'curtain-right-open', shows: 'sunny' },
  { name: 'window-sash-closed', shows: 'morning' },
  { name: 'window-sash-ajar', shows: 'sunny' },
  { name: 'glasses-peek', shows: 'always' },
  { name: 'sun-patch', shows: 'sunny' },
];

/** Whether a prop that `shows` so is shown in the light state `light`. */
export function shownIn(shows: PropShows, light: RoomLight): boolean {
  return shows === 'always' || shows === light;
}

/**
 * Props that stay at their default layout position, not their sunny one,
 * until the glasses play moves them: the heavy basket stands in front of the
 * gap under the dresser (compose.py's "morning") and is pushed to its sunny
 * position by Naval in scene 2 (`asidePosition`).
 */
export const BLOCKING_PROPS: readonly string[] = ['basket'];

/**
 * Where the room puts a prop's drawing (top-left corner, art coordinates)
 * as it first shows: a prop shown in one light state only at that state's
 * position in the layout (`positions`, where it has one), every other prop
 * at its "morning" position (the room opens in the morning), else at its
 * default. The blocking basket keeps its default until scene 2 moves it.
 */
export function propPosition(layout: RoomLayout, name: string): readonly [number, number] {
  const prop = placement(layout, name);
  if (BLOCKING_PROPS.includes(name)) {
    return [prop.x, prop.y];
  }
  const shows = ROOM_PROPS.find((entry) => entry.name === name)?.shows ?? 'always';
  const state: RoomLight = shows === 'always' ? START_LIGHT : shows;
  return prop.positions?.[state] ?? [prop.x, prop.y];
}

/**
 * Where scene 2 pushes a prop to (the basket): its sunny layout position,
 * else its default.
 */
export function asidePosition(layout: RoomLayout, name: string): readonly [number, number] {
  const prop = placement(layout, name);
  return prop.positions?.['sunny'] ?? [prop.x, prop.y];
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
  /** The light states it shows in. */
  readonly shows: PropShows;
}

function placement(layout: RoomLayout, name: string): PropPlacement {
  const prop = layout.props[name];
  if (!prop) {
    throw new Error(`layout.json has no prop ${name}`);
  }
  return prop;
}

/** All prop images of the room, of both light states, sorted in drawing order. */
export function roomProps(layout: RoomLayout): PlacedProp[] {
  const entries: Omit<PlacedProp, 'order'>[] = ROOM_PROPS.map(({ name, shows }) => {
    const prop = placement(layout, name);
    const [x, y] = propPosition(layout, name);
    return { name, x, y, z: prop.z, front: prop.relative_to_cats === 'front', shows };
  });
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

/**
 * Drawings Mrs Helenka brings into the room in scene 6 (BowlView): the bowl,
 * set down where that scene needs it (`bowlRect` in bowl.ts), and its treats.
 */
export const SERVED_DRAWINGS = ['bowl', 'treat'] as const;

/** Scene 7's box with two holes (KeepsakeView): on the windowsill, later a toy on the dresser. */
export const KEEPSAKE_DRAWINGS = ['box-two-holes'] as const;

/** The felt tail drawn only during a tap reaction (RoomProps). */
export const BOX_TAIL_DRAWING = 'box-tail';

/** Prop file names the room needs, including drawings used only during play. */
export function roomPropFiles(): string[] {
  return [
    ...ROOM_PROPS.map(({ name }) => name),
    ...STATE_DRAWINGS,
    ...HELD_DRAWINGS,
    ...SERVED_DRAWINGS,
    ...KEEPSAKE_DRAWINGS,
    BOX_TAIL_DRAWING,
  ];
}
