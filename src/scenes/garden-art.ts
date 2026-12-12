import Phaser from 'phaser';
import { GARDEN_BACKGROUND } from '../game/garden';
import type { Rect } from '../game/layout';
import { fitTextureScale, textureLimit } from '../game/texture';
import * as ART from 'virtual:garden-art';
import { loadSvgTextures } from './late-svg';

export type GardenArt = keyof typeof ART;

const CORE_ART = ['background', 'exit', 'bench', 'flowerStems', 'flowerHeads', 'can'] as const;

export function gardenKey(name: GardenArt): string {
  return `garden:${name}`;
}

export function gardenImage(
  scene: Phaser.Scene,
  name: GardenArt,
  rect: Rect,
): Phaser.GameObjects.Image {
  return scene.add
    .image(rect.x, rect.y, gardenKey(name))
    .setOrigin(0, 0)
    .setDisplaySize(rect.width, rect.height);
}

function gardenTextureScale(scene: Phaser.Scene): number {
  const renderer = scene.game.renderer;
  const limit = textureLimit(
    renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer ? renderer.getMaxTextureSize() : null,
  );
  return fitTextureScale(1, limit, [GARDEN_BACKGROUND]);
}

export function loadGardenArt(scene: Phaser.Scene, controller: AbortController): Promise<void> {
  return loadSvgTextures(
    scene.textures,
    CORE_ART.map((name) => [gardenKey(name), ART[name]]),
    gardenTextureScale(scene),
    controller,
  );
}

/** Load decoration independently from a doorway's required art. */
export function loadOptionalGardenArt(
  scene: Phaser.Scene,
  controller: AbortController,
  added: () => void,
): Promise<void> {
  const scale = gardenTextureScale(scene);
  const assets = Object.entries(ART).filter(([name]) => !CORE_ART.some((core) => core === name));
  return loadSvgTextures(
    scene.textures,
    assets.map(([name, url]) => [`garden:${name}`, url]),
    scale,
    controller,
    added,
  );
}

export function removeGardenArt(textures: Phaser.Textures.TextureManager): void {
  for (const name of Object.keys(ART)) {
    const key = `garden:${name}`;
    if (textures.exists(key)) {
      textures.remove(key);
    }
  }
}

export function gardenArtReady(textures: Phaser.Textures.TextureManager): boolean {
  return CORE_ART.every((name) => textures.exists(gardenKey(name)));
}
