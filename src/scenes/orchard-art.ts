import Phaser from 'phaser';
import { ORCHARD_BACKGROUND } from '../game/orchard';
import { fitTextureScale, textureLimit } from '../game/texture';
import * as ART from 'virtual:orchard-art';
import { loadSvgTextures } from './late-svg';

export type OrchardArt = keyof typeof ART;

const CORE_ART = ['background', 'exit'] as const;

export function orchardKey(name: OrchardArt): string {
  return `orchard:${name}`;
}

export function loadOrchardArt(scene: Phaser.Scene, controller: AbortController): Promise<void> {
  const scale = orchardTextureScale(scene);
  return loadSvgTextures(
    scene.textures,
    CORE_ART.map((name) => [orchardKey(name), ART[name]]),
    scale,
    controller,
  );
}

function orchardTextureScale(scene: Phaser.Scene): number {
  const renderer = scene.game.renderer;
  const limit = textureLimit(
    renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer ? renderer.getMaxTextureSize() : null,
  );
  return fitTextureScale(1, limit, [ORCHARD_BACKGROUND]);
}

/** Load decoration independently from a doorway's required art. */
export function loadOptionalOrchardArt(
  scene: Phaser.Scene,
  controller: AbortController,
  added: () => void,
): Promise<void> {
  const scale = orchardTextureScale(scene);
  const assets = Object.entries(ART).filter(([name]) => !CORE_ART.some((core) => core === name));
  return loadSvgTextures(
    scene.textures,
    assets.map(([name, url]) => [`orchard:${name}`, url]),
    scale,
    controller,
    added,
  );
}

export function removeOrchardArt(textures: Phaser.Textures.TextureManager): void {
  for (const name of Object.keys(ART)) {
    const key = `orchard:${name}`;
    if (textures.exists(key)) {
      textures.remove(key);
    }
  }
}

/** The scene can open as soon as both the landscape and the way back are drawn. */
export function orchardArtReady(textures: Phaser.Textures.TextureManager): boolean {
  return CORE_ART.every((name) => textures.exists(orchardKey(name)));
}
