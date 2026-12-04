import type Phaser from 'phaser';
import * as ART from 'virtual:kitchen-art';

/** Shared textures belonging to the living room's current run. */
export function kitchenKey(name: keyof typeof ART): string {
  return `kitchen:${name}`;
}

export function loadKitchenArt(load: Phaser.Loader.LoaderPlugin, scale: number): void {
  for (const [name, url] of Object.entries(ART)) {
    load.svg(`kitchen:${name}`, url, { scale });
  }
}

export function kitchenArtReady(textures: Phaser.Textures.TextureManager): boolean {
  const names = Object.keys(ART);
  return names.length > 0 && names.every((name) => textures.exists(`kitchen:${name}`));
}

export function removeKitchenArt(textures: Phaser.Textures.TextureManager): void {
  for (const name of Object.keys(ART)) {
    const key = `kitchen:${name}`;
    if (textures.exists(key)) {
      textures.remove(key);
    }
  }
}
