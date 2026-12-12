import type Phaser from 'phaser';
import { ROOM_LAYOUT, type EdgePaint, type LayerBounds } from '../game/art';
import type { Layout, Rect } from '../game/layout';
import { edgeFill, parseColor, visibleArtRect } from '../game/room';
import { textureColumn } from '../game/texture';

type Edges = { readonly top: EdgePaint; readonly bottom: EdgePaint };

/** A row of outdoor artwork, with optional paintings above and below the safe area. */
export class OutdoorBackdrop {
  readonly root: Phaser.GameObjects.Container;
  private readonly bands: Phaser.GameObjects.Graphics;
  private readonly layers: { key: string; bounds: LayerBounds }[] = [];
  private strips: Phaser.GameObjects.Image[] = [];

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly bounds: LayerBounds,
    private readonly keys: readonly [main: string, upper: string, lower: string],
    private readonly colors: Edges,
    depth: number,
  ) {
    this.bands = scene.add.graphics();
    this.root = scene.add.container(0, 0, [this.bands]).setDepth(depth);
    this.attachArt();
  }

  attachArt(): boolean {
    const count = this.layers.length;
    for (const [index, key] of this.keys.entries()) {
      if (this.scene.textures.exists(key) && !this.layers.some((layer) => layer.key === key)) {
        const { x, y, width, height } = this.bounds;
        const row = y + (index === 0 ? 0 : index === 1 ? -height : height);
        this.layers.push({ key, bounds: { ...this.bounds, y: row } });
        this.root.add(
          this.scene.add.image(x, row, key).setOrigin(0, 0).setDisplaySize(width, height),
        );
      }
    }
    return this.layers.length !== count;
  }

  fit(view: Rect): void {
    this.bands.clear();
    for (const strip of this.strips) {
      strip.destroy();
    }
    const top = Math.min(this.bounds.y, ...this.layers.map(({ bounds }) => bounds.y));
    const bottom = Math.max(
      this.bounds.y + this.bounds.height,
      ...this.layers.map(({ bounds }) => bounds.y + bounds.height),
    );
    for (const band of edgeFill({ ...this.bounds, y: top, height: bottom - top }, this.colors, view)
      .bands) {
      this.bands
        .fillStyle(band.color, band.alpha)
        .fillRect(band.x, band.y, band.width, band.height);
    }
    this.strips = this.layers.flatMap(({ key, bounds }) => {
      const texture = this.scene.textures.get(key);
      const source = texture.getSourceImage();
      return edgeFill(bounds, this.colors, view).stretches.map((strip) => {
        const frame = `column-${strip.sourceX}`;
        if (!texture.has(frame)) {
          const x = textureColumn(strip.sourceX, source.width / bounds.width, source.width);
          texture.add(frame, 0, x, 0, 1, source.height);
        }
        return this.scene.add
          .image(strip.x, bounds.y, key, frame)
          .setOrigin(0, 0)
          .setDisplaySize(strip.width, bounds.height);
      });
    });
    this.root.addAt(this.strips, 1);
  }
}

export function fitOutdoorCamera(scene: Phaser.Scene, layout: Layout, ground: string): Rect {
  const view = visibleArtRect(ROOM_LAYOUT, layout.world);
  const camera = scene.cameras.main;
  camera.setSize(layout.canvas.width, layout.canvas.height).setZoom(layout.renderScale);
  camera.centerOn(view.x + view.width / 2, view.y + view.height / 2);
  camera.setBackgroundColor(parseColor(ground));
  return view;
}
