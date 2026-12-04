/**
 * Test support: stand-in alpha masks of the tappable prop drawings, at one
 * texture pixel per art unit, for the tap rules' unit tests (Node cannot
 * rasterise SVG). Box, front edge, sill and the furniture in front of the cats are painted all over, as their
 * drawings nearly are; the yarn is its ball; both cups are the ellipse inside
 * their box, so their corners are transparent as in the art. The masks of the
 * real drawings, rasterised by a browser, are checked in e2e/prop-art.spec.ts.
 * Imported by tests only.
 */
import { alphaMask, type PartMasks } from './mask';
import { HIT_DRAWINGS, PROP_SIZE, YARN_BALL } from './props';

function mask(name: string, painted: (x: number, y: number, w: number, h: number) => boolean) {
  const size = PROP_SIZE[name];
  if (!size) {
    throw new Error(`no size for ${name}`);
  }
  const { width, height } = size;
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      alpha[y * width + x] = painted(x + 0.5, y + 0.5, width, height) ? 255 : 0;
    }
  }
  return alphaMask(width, height, alpha);
}

const ellipse = (x: number, y: number, w: number, h: number): boolean =>
  ((x - w / 2) / (w / 2)) ** 2 + ((y - h / 2) / (h / 2)) ** 2 <= 1;

/** The stand-in shape of one drawing. */
function standIn(name: (typeof HIT_DRAWINGS)[number]) {
  switch (name) {
    case 'yarn':
      return mask(name, (x, y) => Math.hypot(x - YARN_BALL.x, y - YARN_BALL.y) <= YARN_BALL.radius);
    case 'cup':
    case 'cup-fallen':
      return mask(name, ellipse);
    case 'box':
    case 'box-front':
    case 'windowsill':
    case 'shelf':
    case 'dresser-front':
    case 'basket':
    case 'glasses-peek':
    case 'glasses':
    case 'box-two-holes':
      return mask(name, () => true);
  }
  throw new Error(`no stand-in for ${String(name)}`);
}

export const STAND_IN_MASKS: PartMasks = Object.fromEntries(
  HIT_DRAWINGS.map((name) => [name, standIn(name)]),
);
