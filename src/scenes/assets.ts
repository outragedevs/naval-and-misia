/**
 * URLs of the art files the room needs, resolved by Vite at build time so the
 * build emits them with hashed names under the configured base path.
 * `no-inline` keeps every file a real asset instead of a data URI.
 */
import type { CatName } from '../game/art';

const roomSvgs = import.meta.glob<string>(
  [
    '../../art/room/bg/room-bg.svg',
    '../../art/room/light/light-*.svg',
    '../../art/room/props/*.svg',
  ],
  { eager: true, query: '?no-inline', import: 'default' },
);

const catParts = import.meta.glob<string>('../../art/cats/export/*/parts/*.png', {
  eager: true,
  query: '?no-inline',
  import: 'default',
});

function lookup(table: Record<string, string>, path: string): string {
  const url = table[path];
  if (url === undefined) {
    throw new Error(`missing art file ${path}`);
  }
  return url;
}

/** URL of a room SVG, e.g. `roomUrl('props/rug.svg')`. */
export function roomUrl(path: string): string {
  return lookup(roomSvgs, `../../art/room/${path}`);
}

/** URL of a cat part texture, given the `image` path from rig.json. */
export function catPartUrl(cat: CatName, image: string): string {
  return lookup(catParts, `../../art/cats/export/${cat}/${image}`);
}
