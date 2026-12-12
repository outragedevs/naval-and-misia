import type Phaser from 'phaser';
import { frameStep } from '../game/clock';
import {
  GARDEN_FIREFLIES,
  GARDEN_LANTERN,
  GARDEN_LANTERN_GLASS,
  GARDEN_SKY_LIGHT,
} from '../game/garden';
import type { Point } from '../game/play';
import { gardenImage, gardenKey } from './garden-art';

const FIREFLY_SIZE = { width: 96, height: 80 };
const PERCH_SCALE = 0.34;
const FLIGHT_DEPTH = 8;
const INITIAL_GLOW = 0.21;

interface Firefly {
  readonly image: Phaser.GameObjects.Image;
  readonly home: Point;
  readonly glass: Point;
  readonly sway: number;
  stage: 'free' | 'visiting' | 'perched' | 'returning';
  tween?: Phaser.Tweens.Tween;
}

/** Evening's own light and insects. A light is always either flying or within reach. */
export class GardenEvening {
  night = false;
  private lantern: Phaser.GameObjects.Image | undefined;
  private glow: Phaser.GameObjects.Image | undefined;
  private fireflies: readonly Firefly[] = [];
  private glowTween: Phaser.Tweens.Tween | undefined;
  private elapsed = 0;
  private discovered = false;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly reducedMotion: boolean,
    private readonly available: () => boolean,
    private readonly lightChanged: (night: boolean) => void,
  ) {
    this.attachArt();
  }

  attachArt(): void {
    const { scene } = this;
    if (!this.lantern && scene.textures.exists(gardenKey('lantern'))) {
      this.lantern = gardenImage(scene, 'lantern', GARDEN_LANTERN);
    }
    if (this.lantern && !this.glow && scene.textures.exists(gardenKey('lanternGlow'))) {
      this.glow = gardenImage(scene, 'lanternGlow', GARDEN_LANTERN).setAlpha(this.glowLevel());
    }
    if (
      !this.lantern ||
      this.fireflies.length > 0 ||
      !scene.textures.exists(gardenKey('firefly'))
    ) {
      return;
    }
    this.fireflies = GARDEN_FIREFLIES.map((home, index) => {
      const image = gardenImage(scene, 'firefly', { ...FIREFLY_SIZE, ...home })
        .setOrigin(0.5)
        .setDepth(FLIGHT_DEPTH)
        .setName(`firefly-${String(index)}`)
        .setVisible(this.night);
      const glass = {
        x: GARDEN_LANTERN_GLASS.x + (index - 1) * 13,
        y: GARDEN_LANTERN_GLASS.y + Math.abs(index - 1) * 9,
      };
      return { image, home, glass, sway: index * 1.7, stage: 'free' };
    });
  }

  tap(point: Point): Point | undefined {
    if (!this.available()) {
      return undefined;
    }
    if (distance(point, GARDEN_SKY_LIGHT) <= 74) {
      this.changeLight();
      return GARDEN_SKY_LIGHT;
    }
    if (this.lantern && distance(point, GARDEN_LANTERN_GLASS) <= 76) {
      if (this.night) {
        this.release();
      } else {
        this.changeLight();
      }
      return GARDEN_LANTERN_GLASS;
    }
    if (this.night) {
      const firefly = this.fireflies.find(
        (fly) =>
          (fly.stage === 'free' || fly.stage === 'returning') && distance(point, fly.image) <= 74,
      );
      if (firefly) {
        this.fly(firefly, 'visiting');
        return GARDEN_LANTERN_GLASS;
      }
    }
    return undefined;
  }

  hint(): boolean {
    if (!this.discovered && this.available() && this.glow) {
      this.pulse();
      return true;
    }
    return false;
  }

  private changeLight(): void {
    this.discovered = true;
    this.night = !this.night;
    this.lightChanged(this.night);
    this.elapsed = 0;
    for (const fly of this.fireflies) {
      fly.tween?.stop();
      delete fly.tween;
      fly.stage = 'free';
      this.place(fly, fly.home, 1);
      fly.image.setVisible(this.night).setAlpha(this.night ? 1 : 0);
    }
    this.adjustGlow();
  }

  update(delta: number): void {
    if (!this.night || this.reducedMotion) {
      return;
    }
    this.elapsed += frameStep(delta);
    for (const fly of this.fireflies) {
      if (fly.stage === 'free') {
        const phase = this.elapsed / 1100 + fly.sway;
        fly.image
          .setPosition(fly.home.x + Math.sin(phase) * 5, fly.home.y + Math.cos(phase) * 4)
          .setAlpha(0.91 + Math.sin(2 * phase) * 0.09);
      }
    }
  }

  private release(): void {
    let released = false;
    for (const fly of this.fireflies) {
      if (fly.stage === 'visiting' || fly.stage === 'perched') {
        this.fly(fly, 'returning');
        released = true;
      }
    }
    if (released) {
      this.adjustGlow();
    } else {
      this.pulse();
    }
  }

  private fly(fly: Firefly, direction: 'visiting' | 'returning'): void {
    const arriving = direction === 'visiting';
    const to = arriving ? fly.glass : fly.home;
    const endScale = arriving ? PERCH_SCALE : 1;
    const { x, y, displayWidth, alpha } = fly.image;
    const startScale = displayWidth / FIREFLY_SIZE.width;
    fly.tween?.stop();
    fly.stage = direction;
    const complete = () => {
      delete fly.tween;
      fly.stage = arriving ? 'perched' : 'free';
      this.place(fly, to, endScale);
      if (arriving) {
        this.adjustGlow();
      }
    };
    if (this.reducedMotion) {
      this.place(fly, to, endScale);
      fly.image.setAlpha(0.45);
      fly.tween = this.scene.tweens.add({
        targets: fly.image,
        alpha: 1,
        duration: 130,
        onComplete: complete,
      });
      return;
    }
    fly.tween = this.scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: Math.min(1150, 340 + 0.9 * distance({ x, y }, to)),
      ease: 'Sine.easeInOut',
      onUpdate: (tween) => {
        const t = tween.getValue() ?? 0;
        this.place(
          fly,
          {
            x: x + (to.x - x) * t + Math.sin(t * Math.PI * 2) * 18,
            y: y + (to.y - y) * t - Math.sin(t * Math.PI) * (48 + fly.sway * 12),
          },
          startScale + (endScale - startScale) * t,
        );
        fly.image.setAlpha(alpha + (1 - alpha) * t);
      },
      onComplete: complete,
    });
  }

  private place(fly: Firefly, point: Point, scale: number): void {
    fly.image
      .setPosition(point.x, point.y)
      .setDisplaySize(FIREFLY_SIZE.width * scale, FIREFLY_SIZE.height * scale);
  }

  private glowLevel(): number {
    return this.night
      ? INITIAL_GLOW + 0.25 * this.fireflies.filter((fly) => fly.stage === 'perched').length
      : 0;
  }

  private adjustGlow(): void {
    if (this.glow) {
      this.glowTween?.stop();
      this.glowTween = this.scene.tweens.add({
        targets: this.glow,
        alpha: this.glowLevel(),
        duration: 220,
      });
    }
  }

  private pulse(): void {
    const glow = this.glow;
    if (glow) {
      this.glowTween?.stop();
      this.glowTween = this.scene.tweens.add({
        targets: glow,
        alpha: this.glowLevel() + 0.32,
        duration: 440,
        ease: 'Sine.easeInOut',
        yoyo: true,
        onComplete: () => {
          glow.setAlpha(this.glowLevel());
        },
      });
    }
  }
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
