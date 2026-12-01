import type Phaser from 'phaser';
import type { CharacterName } from '../game/art';
import { alphaMask, type AlphaMask, type PartMasks } from '../game/mask';
import type { Rig } from '../game/rig';
import { partTextureKey } from './RigView';

/**
 * Reads the alpha of loaded textures into masks for the tap rules, keyed by
 * the names given (texture key by name). Must run before the textures are
 * packed into an atlas, which removes them. Only reads pixels the loader
 * produced from the art files. `threshold`: the alpha that counts as painted
 * (alphaMask's own by default).
 */
export function readTextureMasks(
  textures: Phaser.Textures.TextureManager,
  keys: Readonly<Record<string, string>>,
  threshold?: number,
): PartMasks {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    throw new Error('no 2d canvas to read texture alpha');
  }
  const masks: Record<string, AlphaMask> = {};
  for (const [name, key] of Object.entries(keys)) {
    const image = textures.get(key).getSourceImage();
    if (!(image instanceof HTMLImageElement || image instanceof HTMLCanvasElement)) {
      throw new Error(`texture ${key} has no image to read`);
    }
    const { width, height } = image;
    // Resizing clears the canvas, so every texture starts from transparent.
    canvas.width = width;
    canvas.height = height;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    masks[name] = alphaMask(width, height, data, 4, threshold);
  }
  canvas.width = 0;
  canvas.height = 0;
  return masks;
}

/**
 * Reads the alpha of all of a character's loaded part textures into masks for the
 * tap rules (see `src/game/shape.ts`). Must run before the part textures are
 * packed into the cat's atlas, which removes them. Only reads pixels the loader
 * produced from the art files.
 */
export function readPartMasks(
  textures: Phaser.Textures.TextureManager,
  cat: CharacterName,
  rig: Rig,
): PartMasks {
  return readTextureMasks(
    textures,
    Object.fromEntries(rig.parts.map((part) => [part.id, partTextureKey(cat, part.id)])),
  );
}
