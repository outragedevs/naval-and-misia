import type Phaser from 'phaser';
import type { CatName } from '../game/art';
import { alphaMask, type AlphaMask, type PartMasks } from '../game/mask';
import type { Rig } from '../game/rig';
import { partTextureKey } from './CatView';

/**
 * Reads the alpha of all of a cat's loaded part textures into masks for the
 * tap rules (see `src/game/shape.ts`). Must run before the part textures are
 * packed into the cat's atlas, which removes them. Only reads pixels the loader
 * produced from the art files.
 */
export function readPartMasks(
  textures: Phaser.Textures.TextureManager,
  cat: CatName,
  rig: Rig,
): PartMasks {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    throw new Error('no 2d canvas to read part alpha');
  }
  const masks: Record<string, AlphaMask> = {};
  for (const part of rig.parts) {
    const image = textures.get(partTextureKey(cat, part.id)).getSourceImage();
    if (!(image instanceof HTMLImageElement || image instanceof HTMLCanvasElement)) {
      throw new Error(`texture of ${cat}/${part.id} has no image to read`);
    }
    const { width, height } = image;
    // Resizing clears the canvas, so every part starts from transparent.
    canvas.width = width;
    canvas.height = height;
    context.drawImage(image, 0, 0);
    masks[part.id] = alphaMask(width, height, context.getImageData(0, 0, width, height).data, 4);
  }
  // Release the backing store at once rather than when it is collected.
  canvas.width = 0;
  canvas.height = 0;
  return masks;
}
