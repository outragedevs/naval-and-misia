import type Phaser from 'phaser';
import { packShelves } from '../game/atlas';

/** Widest atlas built at runtime, unless the texture limit is lower. */
const ATLAS_WIDTH = 2048;

/** Transparent pixels between packed images. */
const ATLAS_PADDING = 2;

/**
 * Copies loaded textures into one canvas texture, one frame per source named
 * after the source's key, then removes the sources. Only copies pixels the
 * loader already produced from the art files. Neither side of the atlas
 * exceeds `maxSide`, the renderer's texture limit.
 */
export function buildAtlas(
  textures: Phaser.Textures.TextureManager,
  atlasKey: string,
  sourceKeys: readonly string[],
  maxSide: number,
): void {
  const sources = [...new Set(sourceKeys)].map((key) => {
    const image = textures.get(key).getSourceImage();
    if (!(image instanceof HTMLImageElement || image instanceof HTMLCanvasElement)) {
      throw new Error(`texture ${key} has no image to pack`);
    }
    return { key, image };
  });
  const packing = packShelves(
    sources.map(({ key, image }) => ({ key, width: image.width, height: image.height })),
    Math.min(ATLAS_WIDTH, maxSide),
    ATLAS_PADDING,
    maxSide,
  );
  const atlas = textures.createCanvas(atlasKey, packing.width, packing.height);
  if (!atlas) {
    throw new Error(`could not create atlas ${atlasKey}`);
  }
  const context = atlas.getContext();
  for (const placement of packing.placements) {
    const source = sources.find(({ key }) => key === placement.key);
    if (source) {
      context.drawImage(source.image, placement.x, placement.y);
      atlas.add(placement.key, 0, placement.x, placement.y, placement.width, placement.height);
    }
  }
  atlas.refresh();
  for (const { key } of sources) {
    textures.remove(key);
  }
}
