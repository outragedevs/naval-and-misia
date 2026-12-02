import { describe, expect, it } from 'vitest';
import { ROOM_LAYOUT } from './art';
import { computeLayout } from './layout';
import {
  artSafeArea,
  backgroundEdges,
  edgeFill,
  parseColor,
  roomProps,
  ROOM_PROPS,
  shownIn,
  visibleArtRect,
} from './room';

const bg = ROOM_LAYOUT.background;

/** The props shown in a light state, in order. */
const shown = (light: 'morning' | 'sunny'): string[] =>
  ROOM_PROPS.filter(({ shows }) => shownIn(shows, light)).map(({ name }) => name);

/** The props that do not change with the light. */
const common = (names: readonly string[]): string[] =>
  names.filter((name) => !/curtain-(left|right)-|window-sash-|sun-patch/.test(name));

describe('room placement', () => {
  it('centres the safe area in the art canvas like compose.py', () => {
    // compose.py: safe = ((canvas_width - width) / 2, (canvas_height - height) / 2, width, height)
    expect(artSafeArea(ROOM_LAYOUT)).toEqual({ x: 360, y: 100, width: 1280, height: 800 });
  });

  it('shows exactly the safe area on a 16:10 screen', () => {
    const { world } = computeLayout({ width: 1280, height: 800, devicePixelRatio: 1 });
    expect(visibleArtRect(ROOM_LAYOUT, world)).toEqual(artSafeArea(ROOM_LAYOUT));
  });

  it('grows the view around the safe area like compose.py world_crop', () => {
    // compose.py world_crop(32 / 9) for the ultrawide preview.
    const { world } = computeLayout({ width: 3200, height: 900, devicePixelRatio: 1 });
    expect(world).toEqual({ width: 2844, height: 800 });
    // x = 360 + (1280 - 2844) / 2
    expect(visibleArtRect(ROOM_LAYOUT, world)).toEqual({
      x: -422,
      y: 100,
      width: 2844,
      height: 800,
    });
  });

  it('orders the room props by z, keeping compose.py order for ties', () => {
    const props = roomProps(ROOM_LAYOUT);
    const zs = props.map((prop) => prop.z);
    expect(zs).toEqual(zs.toSorted((a, b) => a - b));
    // windowsill and shelf share z 12; compose.py lists shelf first.
    const names = props.map((prop) => prop.name);
    expect(names.indexOf('shelf')).toBeLessThan(names.indexOf('windowsill'));
    expect(names).not.toContain('cup-fallen');
    // The bowl and the treats belong to scenes 5 and 6, the box with two holes
    // to scene 7: not shown yet.
    expect(names).not.toContain('box-two-holes');
    expect(names).not.toContain('treat');
    expect(names).not.toContain('bowl');
    // Until the glasses play, the basket blocks the gap under the dresser
    // (its default position, not the sunny one) and only the glasses' temple
    // arm shows.
    expect(props.find((prop) => prop.name === 'basket')).toMatchObject({ x: 1355, y: 595 });
    expect(names).toContain('glasses-peek');
    expect(names).not.toContain('glasses');
    expect(props.filter((prop) => prop.front).map((prop) => prop.name)).toEqual([
      'box-front',
      'dresser-front',
      'glasses-peek',
      'basket',
    ]);
  });

  it("opens in compose.py's morning and turns into its sunny room", () => {
    const morning = shown('morning');
    expect(morning).toEqual(
      expect.arrayContaining(['curtain-left-closed', 'curtain-right-closed', 'window-sash-closed']),
    );
    expect(morning).not.toContain('sun-patch');
    expect(morning).not.toContain('curtain-left-open');
    expect(morning).not.toContain('window-sash-ajar');
    const sunny = shown('sunny');
    expect(sunny).toEqual(
      expect.arrayContaining([
        'curtain-left-open',
        'curtain-right-open',
        'window-sash-ajar',
        'sun-patch',
      ]),
    );
    expect(sunny).not.toContain('curtain-left-closed');
    expect(sunny).not.toContain('window-sash-closed');
    // Everything else is the same in both.
    expect(common(morning)).toEqual(common(sunny));
  });
});

describe('edge fill', () => {
  it('needs no fill where the background covers the view', () => {
    const view = { x: 360, y: 100, width: 1280, height: 800 };
    expect(edgeFill(bg, backgroundEdges(ROOM_LAYOUT), view)).toEqual({ bands: [], stretches: [] });
  });

  it('paints the edge colours above and below a very tall view', () => {
    // 9:30 portrait, compose.py's "extreme" preview.
    const { world } = computeLayout({ width: 900, height: 3000, devicePixelRatio: 1 });
    const view = visibleArtRect(ROOM_LAYOUT, world);
    const fill = edgeFill(bg, backgroundEdges(ROOM_LAYOUT), view);

    expect(fill.stretches).toEqual([]);
    expect(fill.bands).toEqual([
      {
        x: view.x,
        y: view.y,
        width: view.width,
        height: bg.y - view.y,
        color: parseColor('#f4e6cc'),
        alpha: 1,
      },
      {
        x: view.x,
        y: bg.y + bg.height,
        width: view.width,
        height: view.y + view.height - (bg.y + bg.height),
        color: parseColor('#e7c6a3'),
        alpha: 1,
      },
    ]);
  });

  it('stretches the outer columns left and right of a very wide view', () => {
    const view = { x: -300, y: 100, width: 2600, height: 800 };
    const fill = edgeFill(bg, backgroundEdges(ROOM_LAYOUT), view);

    expect(fill.bands).toEqual([]);
    // Each stretch overlaps the bounds by half the 12-unit side margin.
    expect(fill.stretches).toEqual([
      { x: -300, y: 100, width: 306, height: 800, sourceX: 6 },
      { x: 1994, y: 100, width: 306, height: 800, sourceX: 1993 },
    ]);
  });

  it('does not overlap a translucent layer with its stretched columns', () => {
    const view = { x: -300, y: 100, width: 2600, height: 800 };
    const sunny = ROOM_LAYOUT.light.edge.sunny;
    if (!sunny) {
      throw new Error('layout.json lacks the sunny light');
    }
    const fill = edgeFill(ROOM_LAYOUT.light, sunny, view, false);
    expect(fill.stretches.map(({ x, width }) => [x, width])).toEqual([
      [-300, 300],
      [2000, 300],
    ]);
  });

  it('fills corners with the edge bands, not the stretched columns', () => {
    const view = { x: -100, y: -1500, width: 2200, height: 4000 };
    const fill = edgeFill(bg, backgroundEdges(ROOM_LAYOUT), view);

    expect(fill.bands.map((band) => [band.x, band.width])).toEqual([
      [-100, 2200],
      [-100, 2200],
    ]);
    for (const stretch of fill.stretches) {
      expect(stretch.y).toBe(bg.y);
      expect(stretch.height).toBe(bg.height);
    }
  });

  it('uses the recorded colour and opacity for light edges', () => {
    const view = { x: 0, y: -1500, width: 2000, height: 300 };
    const dim = ROOM_LAYOUT.light.edge.dim;
    if (!dim) {
      throw new Error('layout.json lacks the dim light');
    }
    const [band] = edgeFill(ROOM_LAYOUT.light, dim, view).bands;
    expect(band?.color).toBe(0x4e6380);
    expect(band?.alpha).toBeCloseTo(0.1411764705882353);
  });

  it('skips fully transparent light edges', () => {
    const view = { x: 0, y: -1500, width: 2000, height: 4000 };
    const sunny = ROOM_LAYOUT.light.edge.sunny;
    if (!sunny) {
      throw new Error('layout.json lacks the sunny light');
    }
    expect(edgeFill(ROOM_LAYOUT.light, sunny, view).bands).toEqual([]);
  });
});
