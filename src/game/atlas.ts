/**
 * Pure shelf packing for runtime texture atlases. No Phaser imports.
 *
 * The game loads every rig part and prop as its own image, exactly as the art
 * exports them, and then copies them side by side into a few atlas textures.
 * Fewer textures mean fewer texture switches on weak GPUs, and they keep the
 * WebGL renderer clear of batches that mix dozens of textures (which showed
 * misplaced texture fragments on moving cats in testing).
 */

export interface PackItem {
  readonly key: string;
  readonly width: number;
  readonly height: number;
}

export interface Placement extends PackItem {
  readonly x: number;
  readonly y: number;
}

export interface Packing {
  readonly width: number;
  readonly height: number;
  readonly placements: readonly Placement[];
}

/**
 * Packs rectangles into rows ("shelves"), tallest first, with `padding`
 * transparent pixels around each one so filtering never samples a neighbour.
 * Throws when the packing would be taller than `maxHeight`.
 */
export function packShelves(
  items: readonly PackItem[],
  maxWidth: number,
  padding: number,
  maxHeight = Number.POSITIVE_INFINITY,
): Packing {
  const sorted = items.slice().sort((a, b) => b.height - a.height || b.width - a.width);
  const placements: Placement[] = [];
  let x = padding;
  let y = padding;
  let shelfHeight = 0;
  let width = 0;
  for (const item of sorted) {
    if (item.width + 2 * padding > maxWidth) {
      throw new Error(`${item.key} is wider than the atlas (${item.width} > ${maxWidth})`);
    }
    if (x + item.width + padding > maxWidth) {
      x = padding;
      y += shelfHeight + padding;
      shelfHeight = 0;
    }
    placements.push({ ...item, x, y });
    x += item.width + padding;
    width = Math.max(width, x);
    shelfHeight = Math.max(shelfHeight, item.height);
  }
  const height = Math.max(1, y + shelfHeight + padding);
  if (height > maxHeight) {
    throw new Error(`atlas is taller than allowed (${height} > ${maxHeight})`);
  }
  return { width: Math.max(1, width), height, placements };
}
