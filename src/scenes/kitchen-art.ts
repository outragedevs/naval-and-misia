import Phaser from 'phaser';
import * as ART from 'virtual:kitchen-art';
import { LATE_LOAD_TIMEOUT, loadSvgImage } from './late-svg';

/** A stalled doorway asset can only hold up the room for a bounded time. */
const KITCHEN_ART_TIMEOUT = 3_000;
const CORE_ART = ['background', 'entry', 'exit', 'chestnut'] as const;
const DECORATIONS = [
  'top',
  'bottom',
  'gardenEntry',
  'faucet',
  'faucetStream',
  'bubble',
  'bubbleRose',
  'bubblePop',
  'mousePeeking',
  'mouseRolling',
] as const;
type Decoration = (typeof DECORATIONS)[number];

/** One room owns the kitchen textures for its whole run, including visits outside it. */
const decorationLoaders = new WeakMap<Phaser.Textures.TextureManager, () => void>();

/** A scaled SVG with no SVG root throws before Phaser clears its processing queue. */
class KitchenSvgFile extends Phaser.Loader.FileTypes.SVGFile {
  override onProcess(): void {
    try {
      super.onProcess();
    } catch {
      this.onProcessError();
    }
  }
}

/** Shared textures belonging to the living room's current run. */
export function kitchenKey(name: keyof typeof ART): string {
  return `kitchen:${name}`;
}

export function loadKitchenArt(load: Phaser.Loader.LoaderPlugin, scale: number): void {
  for (const name of CORE_ART) {
    const url = ART[name];
    if (url) {
      load.addFile(
        new KitchenSvgFile(
          load,
          kitchenKey(name),
          url,
          { scale },
          {
            responseType: 'text',
            timeout: KITCHEN_ART_TIMEOUT,
          },
        ),
      );
    }
  }
}

/** Add each decoration as it arrives, independently of scene startup and of its neighbours. */
export function prepareKitchenDecorations(scene: Phaser.Scene, scale: number): void {
  const { textures } = scene;
  if (decorationLoaders.has(textures)) {
    return;
  }
  const pending = new Map<Decoration, AbortController>();
  const loadMissing = (): void => {
    for (const name of DECORATIONS) {
      const key = kitchenKey(name);
      const url = ART[name];
      if (!url || textures.exists(key) || pending.has(name)) {
        continue;
      }
      const controller = new AbortController();
      pending.set(name, controller);
      const timer = window.setTimeout(() => controller.abort(), LATE_LOAD_TIMEOUT);
      void loadSvgImage(url, scale, controller.signal)
        .then((image) => {
          if (!controller.signal.aborted && !textures.exists(key)) {
            textures.addImage(key, image);
          }
        })
        .catch(() => {
          // A missing decoration is harmless, and can be requested on the next visit.
        })
        .finally(() => {
          window.clearTimeout(timer);
          pending.delete(name);
        });
    }
  };
  decorationLoaders.set(textures, loadMissing);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    decorationLoaders.delete(textures);
    for (const controller of pending.values()) {
      controller.abort();
    }
  });
  loadMissing();
}

/** A later visit gets one bounded attempt at anything missing and no longer loading. */
export function retryKitchenDecorations(textures: Phaser.Textures.TextureManager): void {
  decorationLoaders.get(textures)?.();
}

export function kitchenArtReady(textures: Phaser.Textures.TextureManager): boolean {
  return CORE_ART.every((name) => textures.exists(kitchenKey(name)));
}

export function removeKitchenArt(textures: Phaser.Textures.TextureManager): void {
  for (const name of Object.keys(ART)) {
    const key = `kitchen:${name}`;
    if (textures.exists(key)) {
      textures.remove(key);
    }
  }
}
