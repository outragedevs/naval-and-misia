import Phaser from 'phaser';
import type { Layout, Rect } from '../game/layout';
import { LAYOUT_KEY, readLayout } from '../game/responsive';
import { SceneKey } from './keys';

const LAYOUT_EVENT = `changedata-${LAYOUT_KEY}`;

/** Placeholder palette until real artwork arrives. */
const Color = {
  wallTop: 0xd9b48f,
  wallBottom: 0xe8c9a4,
  skirting: 0x8a5a3c,
  floorFar: 0xb07a4f,
  floorNear: 0x8e5b37,
  floorSeam: 0x6f4329,
  frame: 0xf3ead8,
  skyTop: 0x8fc4e8,
  skyBottom: 0xd6ecf7,
  sill: 0xe2d6bf,
  curtain: 0x7f9c8a,
  rugOuter: 0xa8443a,
  rugInner: 0xd9835b,
} as const;

/** Mixes two 0xRRGGBB colours; `t` = 0 gives `a`, `t` = 1 gives `b`. */
function mixColor(a: number, b: number, t: number): number {
  const channel = (shift: number): number => {
    const from = (a >> shift) & 0xff;
    const to = (b >> shift) & 0xff;
    return Math.round(from + (to - from) * t) << shift;
  };
  return channel(16) | channel(8) | channel(0);
}

/**
 * Placeholder room drawn with code only: back wall, floor with a slight
 * perspective, a window with curtains and a rug. Wall and floor fill the whole
 * world; the window and rug stay inside the safe area.
 */
export class RoomScene extends Phaser.Scene {
  private room!: Phaser.GameObjects.Graphics;
  /** Whether the WebGL renderer is active; the Canvas renderer ignores gradients. */
  private gradients = false;

  constructor() {
    super(SceneKey.Room);
  }

  create(): void {
    this.room = this.add.graphics();
    // Phaser.AUTO has resolved to WEBGL or CANVAS by the time a scene starts.
    this.gradients = this.game.config.renderType === Phaser.WEBGL;

    const layout = readLayout(this.registry);
    if (layout) {
      this.applyLayout(layout);
    }

    this.registry.events.on(LAYOUT_EVENT, this.onLayoutChange);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.registry.events.off(LAYOUT_EVENT, this.onLayoutChange);
    });
  }

  /** Registry `changedata` handler; an arrow function so `this` stays bound. */
  private readonly onLayoutChange = (_parent: unknown, layout: Layout): void => {
    this.applyLayout(layout);
  };

  private applyLayout(layout: Layout): void {
    const { world, canvas, renderScale } = layout;
    const camera = this.cameras.main;
    camera.setSize(canvas.width, canvas.height);
    camera.setZoom(renderScale);
    camera.centerOn(world.width / 2, world.height / 2);

    this.drawRoom(layout);
  }

  private drawRoom({ world, safeArea }: Layout): void {
    const g = this.room;
    g.clear();

    const floorY = safeArea.y + safeArea.height * 0.64;

    // Back wall across the whole world width, from the top edge to the floor.
    this.fillVerticalGradient(g, 0, 0, world.width, floorY, Color.wallTop, Color.wallBottom);

    // Floor down to the bottom edge, lighter in the distance.
    this.fillVerticalGradient(
      g,
      0,
      floorY,
      world.width,
      world.height - floorY,
      Color.floorFar,
      Color.floorNear,
    );
    this.drawFloorSeams(g, world.width, world.height, floorY);

    g.fillStyle(Color.skirting);
    g.fillRect(0, floorY - 16, world.width, 16);

    this.drawWindow(g, safeArea);
    this.drawRug(g, safeArea);
  }

  /**
   * Fills a rectangle with a top-to-bottom gradient. The Canvas renderer
   * ignores `fillGradientStyle()`, so it gets a solid fill in the mid colour.
   */
  private fillVerticalGradient(
    g: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    width: number,
    height: number,
    top: number,
    bottom: number,
  ): void {
    if (this.gradients) {
      g.fillGradientStyle(top, top, bottom, bottom);
    } else {
      g.fillStyle(mixColor(top, bottom, 0.5));
    }
    g.fillRect(x, y, width, height);
  }

  /** Floorboard seams converging towards a vanishing point above the room. */
  private drawFloorSeams(
    g: Phaser.GameObjects.Graphics,
    width: number,
    height: number,
    floorY: number,
  ): void {
    const vanishX = width / 2;
    const vanishY = floorY - 1400;
    const spread = (height - vanishY) / (floorY - vanishY);
    const boardWidth = 90;

    g.lineStyle(2, Color.floorSeam, 0.35);

    // Seams start on the floor line and fan out towards the bottom edge.
    const reach = Math.ceil(width / 2 / boardWidth) + 1;
    for (let i = -reach; i <= reach; i++) {
      const topX = vanishX + i * boardWidth;
      const bottomX = vanishX + (topX - vanishX) * spread;
      g.lineBetween(topX, floorY, bottomX, height);
    }

    // Cross seams get further apart towards the viewer.
    const steps = 5;
    for (let k = 1; k <= steps; k++) {
      const y = floorY + (height - floorY) * (k / (steps + 1)) ** 1.4;
      g.lineBetween(0, y, width, y);
    }
  }

  private drawWindow(g: Phaser.GameObjects.Graphics, safe: Rect): void {
    const width = 300;
    const height = 260;
    const x = safe.x + safe.width * 0.62;
    const y = safe.y + 90;
    const border = 18;

    // Curtains either side of the window.
    g.fillStyle(Color.curtain);
    g.fillRoundedRect(x - 70, y - 30, 64, height + 90, 12);
    g.fillRoundedRect(x + width + 6, y - 30, 64, height + 90, 12);

    g.fillStyle(Color.frame);
    g.fillRoundedRect(x - border, y - border, width + border * 2, height + border * 2, 10);

    this.fillVerticalGradient(g, x, y, width, height, Color.skyTop, Color.skyBottom);

    // Mullions dividing the glass into four panes.
    g.fillStyle(Color.frame);
    g.fillRect(x + width / 2 - 6, y, 12, height);
    g.fillRect(x, y + height / 2 - 6, width, 12);

    g.fillStyle(Color.sill);
    g.fillRoundedRect(x - border - 24, y + height + border - 4, width + (border + 24) * 2, 22, 6);
  }

  private drawRug(g: Phaser.GameObjects.Graphics, safe: Rect): void {
    const centerX = safe.x + safe.width * 0.42;
    const centerY = safe.y + safe.height * 0.82;

    g.fillStyle(Color.rugOuter);
    g.fillEllipse(centerX, centerY, 560, 150);
    g.fillStyle(Color.rugInner);
    g.fillEllipse(centerX, centerY, 470, 112);
  }
}
