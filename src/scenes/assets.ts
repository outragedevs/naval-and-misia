/**
 * URLs of the art files the room needs, resolved by Vite at build time so the
 * build emits them with hashed names under the configured base path.
 * `no-inline` keeps every file a real asset instead of a data URI.
 */
import shelfUrl from 'virtual:room-shelf';
import { EXPORT_DIR, type CharacterName } from '../game/art';

const roomSvgs = import.meta.glob<string>(
  [
    '../../art/room/bg/room-bg.svg',
    '../../art/room/light/light-*.svg',
    '../../art/room/props/*.svg',
    '!../../art/room/props/shelf.svg',
  ],
  { eager: true, query: '?no-inline', import: 'default' },
);

const characterParts = import.meta.glob<string>(
  ['../../art/cats/export/*/parts/*.png', '../../art/helenka/export/*/parts/*.png'],
  { eager: true, query: '?no-inline', import: 'default' },
);

function lookup(table: Record<string, string>, path: string): string {
  const url = table[path];
  if (url === undefined) {
    throw new Error(`missing art file ${path}`);
  }
  return url;
}

/** URL of a room SVG, e.g. `roomUrl('props/rug.svg')`. */
export function roomUrl(path: string): string {
  return path === 'props/shelf.svg' ? shelfUrl : lookup(roomSvgs, `../../art/room/${path}`);
}

/** URL of a character's part texture, given the `image` path from its rig.json. */
export function partUrl(character: CharacterName, image: string): string {
  return lookup(characterParts, `../../art/${EXPORT_DIR[character]}/${image}`);
}
