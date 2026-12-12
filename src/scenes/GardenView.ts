import type Phaser from 'phaser';
import { CAN_POUR, GARDEN_ART, GARDEN_CHIMES, type GardenChime } from '../game/garden';
import type { Layout, Rect } from '../game/layout';
import { maskPainted, type AlphaMask } from '../game/mask';
import type { Point } from '../game/play';
import { GardenBackdrop } from './GardenBackdrop';
import { GardenEvening } from './GardenEvening';
import { gardenImage, gardenKey, type GardenArt } from './garden-art';
import { readTextureMasks } from './masks';

const CAN_HOME = { x: 1476, y: 592.5 };
const BUTTERFLY_ORIGIN = { x: 42 / 84, y: 43 / 68 };
const BIRD_PERCH = { x: 1419, y: 320 };
const BIRD_NEXT_PERCH = { x: 1458, y: 329 };
const GARDEN_AIR = 7;
// In front of the backdrop and behind the can, lantern and cats.
const GATE_DEPTH = -0.5;
const NIGHT_GATE_DEPTH = -0.4;
const CHIME_NAMES = ['low', 'mid', 'high'] as const;
const CHIME_KEYS = { low: 'chimeLow', mid: 'chimeMid', high: 'chimeHigh' } as const;
const BUTTERFLY_PARTS = ['butterflyLeft', 'butterflyRight', 'butterflyBody'] as const;

/** Props from the artist's export, and the short movements each tap sets off. */
export class GardenView {
  private readonly backdrop: GardenBackdrop;
  readonly evening: GardenEvening;
  private orchardGate: Phaser.GameObjects.Image | undefined;
  private orchardGateNight: Phaser.GameObjects.Image | undefined;
  private readonly flowerHeads: Phaser.GameObjects.Image;
  private readonly can: Phaser.GameObjects.Image;
  private readonly canMask: AlphaMask | undefined;
  private drops: Phaser.GameObjects.Image | undefined;
  private bird: Phaser.GameObjects.Image | undefined;
  private birdAtHome = true;
  private birdTween: Phaser.Tweens.Tween | undefined;
  private readonly butterfly: Phaser.GameObjects.Container;
  private readonly insect: Partial<
    Record<(typeof BUTTERFLY_PARTS)[number], Phaser.GameObjects.Image>
  > = {};
  private readonly wings: Phaser.GameObjects.Image[] = [];
  private butterflyPresent = false;
  private butterflyTween: Phaser.Tweens.Tween | undefined;
  private chimeMount: Phaser.GameObjects.Image | undefined;
  private readonly pipes: Record<GardenChime, Phaser.GameObjects.Image | undefined> = {
    low: undefined,
    mid: undefined,
    high: undefined,
  };
  private readonly swings: Partial<Record<GardenChime, Phaser.Tweens.Tween>> = {};

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly reducedMotion: boolean,
  ) {
    this.backdrop = new GardenBackdrop(scene);
    this.paint('exit', GARDEN_ART.exit);
    this.paint('bench', GARDEN_ART.bench);
    this.paint('flowerStems', GARDEN_ART.flower);
    this.flowerHeads = this.paint('flowerHeads', GARDEN_ART.flower).setAlpha(0);
    this.can = this.paint('can', GARDEN_ART.can).setOrigin(0.5).setPosition(CAN_HOME.x, CAN_HOME.y);
    this.canMask = readTextureMasks(scene.textures, { can: gardenKey('can') }).can;
    const butterfly = GARDEN_ART.butterfly;
    this.butterfly = scene.add
      .container(butterfly.x + 42, butterfly.y + 43)
      .setVisible(false)
      .setDepth(GARDEN_AIR);
    this.evening = new GardenEvening(
      scene,
      reducedMotion,
      () => this.backdrop.canSwitch(),
      (night) => {
        this.backdrop.setNight(night, this.reducedMotion);
        const nightGate = this.orchardGateNight;
        if (this.orchardGate && nightGate) {
          this.scene.tweens.killTweensOf(nightGate);
          this.scene.tweens.add({
            targets: nightGate,
            alpha: night ? 1 : 0,
            duration: reducedMotion ? 140 : 490,
            ease: 'Sine.easeInOut',
          });
        }
        this.bird?.setVisible(!night);
        this.butterfly.setVisible(!night && this.butterflyPresent);
      },
    );
    this.attachArt();
  }

  get hasOrchardGate(): boolean {
    return this.orchardGate !== undefined || this.orchardGateNight !== undefined;
  }

  attachArt(): void {
    this.backdrop.attachArt();
    this.evening.attachArt();
    const dayGate = this.orchardGate;
    const nightGate = this.orchardGateNight;
    this.orchardGate ??= this.optional('orchardGate', GARDEN_ART.orchardGate)?.setDepth(GATE_DEPTH);
    this.orchardGateNight ??= this.optional('orchardGateNight', GARDEN_ART.orchardGate)?.setDepth(
      NIGHT_GATE_DEPTH,
    );
    if (dayGate !== this.orchardGate || nightGate !== this.orchardGateNight) {
      this.orchardGateNight?.setAlpha(!this.orchardGate || this.evening.night ? 1 : 0);
    }
    this.drops ??= this.optional('drops', GARDEN_ART.drops)?.setAlpha(0).setDepth(GARDEN_AIR);
    this.bird ??= this.optional('bird', GARDEN_ART.bird)
      ?.setOrigin(42 / 71, 55 / 60)
      .setPosition(BIRD_PERCH.x, BIRD_PERCH.y)
      .setVisible(!this.evening.night);

    const chimes = GARDEN_ART.chimes;
    this.chimeMount ??= this.optional('chimeMount', chimes)?.setDepth(-0.2);
    for (const note of CHIME_NAMES) {
      const { x, y } = GARDEN_CHIMES[note];
      this.pipes[note] ??= this.optional(CHIME_KEYS[note], chimes)
        ?.setOrigin((x - chimes.x) / chimes.width, (y - chimes.y) / chimes.height)
        .setPosition(x, y);
    }
    for (const name of BUTTERFLY_PARTS) {
      if (this.insect[name]) {
        continue;
      }
      const part = this.optional(name, GARDEN_ART.butterfly)
        ?.setPosition(0, 0)
        .setOrigin(BUTTERFLY_ORIGIN.x, BUTTERFLY_ORIGIN.y);
      if (part) {
        this.insect[name] = part;
        if (name !== 'butterflyBody') {
          this.wings.push(part);
        }
        // Keep a recovered wing behind the body which may already be visible.
        this.butterfly.addAt(part, name === 'butterflyBody' ? this.wings.length : 0);
      }
    }
  }

  private paint(name: GardenArt, rect: Rect): Phaser.GameObjects.Image {
    return gardenImage(this.scene, name, rect);
  }

  private optional(name: GardenArt, rect: Rect): Phaser.GameObjects.Image | undefined {
    return this.scene.textures.exists(gardenKey(name)) ? this.paint(name, rect) : undefined;
  }

  fit(layout: Layout): void {
    this.backdrop.fit(layout);
  }

  canPaintedAt(point: Point): boolean {
    const local = this.can.getLocalPoint(point.x, point.y);
    return (
      this.canMask !== undefined &&
      maskPainted(this.canMask, local.x / this.can.width, local.y / this.can.height)
    );
  }

  canReady(armed: boolean): void {
    this.scene.tweens.killTweensOf(this.can);
    this.scene.tweens.add({
      targets: this.can,
      y: CAN_HOME.y - (armed ? 14 : 0),
      rotation: !this.reducedMotion && armed ? -0.07 : 0,
      alpha: 1,
      duration: 200,
      ease: 'Sine.easeOut',
    });
  }

  /** Show which object is ready to water, even on a touch to an unwatered bud. */
  hintAtCan(): void {
    if (this.reducedMotion) {
      return;
    }
    this.scene.tweens.killTweensOf(this.can);
    this.scene.tweens.add({
      targets: this.can,
      y: CAN_HOME.y - 7,
      rotation: -0.08,
      duration: 230,
      ease: 'Sine.easeInOut',
      yoyo: true,
    });
  }

  water(bloom: () => void, end: () => void): void {
    this.scene.tweens.killTweensOf(this.can);
    const wet = () => {
      if (this.drops) {
        this.drops.setAlpha(this.reducedMotion ? 1 : 0);
        this.scene.tweens.add({
          targets: this.drops,
          alpha: this.reducedMotion ? 0 : 1,
          duration: this.reducedMotion ? 560 : 260,
          yoyo: !this.reducedMotion,
        });
      }
      // Rewatering lets the petals breathe again while keeping the bloom in place.
      if (this.flowerHeads.alpha > 0) {
        this.flowerHeads.setAlpha(0.72);
      }
      this.scene.tweens.add({ targets: this.flowerHeads, alpha: 1, duration: 480 });
      bloom();
      this.scene.time.delayedCall(560, putDown);
    };
    const putDown = () => {
      this.scene.tweens.add({
        targets: this.can,
        ...CAN_HOME,
        rotation: 0,
        duration: this.reducedMotion ? 180 : 420,
        ease: 'Sine.easeInOut',
        onComplete: end,
      });
    };
    if (this.reducedMotion) {
      wet();
    } else {
      this.scene.tweens.add({
        targets: this.can,
        ...CAN_POUR,
        duration: 420,
        ease: 'Sine.easeInOut',
        onComplete: wet,
      });
    }
  }

  butterflyAt(): Point | undefined {
    return !this.evening.night && this.butterflyPresent ? this.butterfly : undefined;
  }

  hasButterfly(): boolean {
    return this.butterflyPresent;
  }

  stopButterflyFlight(): void {
    this.butterflyTween?.stop();
    this.butterflyTween = undefined;
    this.butterfly.setAlpha(1).setRotation(0);
    this.flap(1);
  }

  /** The insect stops within reach after a slow arc, and never needs to be timed. */
  flyButterfly(to: Point, lift: number, done?: () => void): void {
    if (this.butterfly.length === 0) {
      done?.();
      return;
    }
    const butterfly = this.butterfly;
    if (!this.butterflyPresent) {
      this.butterflyPresent = true;
      butterfly.setVisible(!this.evening.night).setAlpha(0);
    }
    this.butterflyTween?.stop();
    const { x, y, alpha } = butterfly;
    const arrive = () => {
      this.butterflyTween = undefined;
      butterfly.setPosition(to.x, to.y).setAlpha(1).setRotation(0);
      this.flap(1);
      done?.();
    };
    if (this.reducedMotion) {
      butterfly.setPosition(to.x, to.y).setAlpha(Math.min(alpha, 0.6));
      this.butterflyTween = this.scene.tweens.add({
        targets: butterfly,
        alpha: 1,
        duration: 150,
        onComplete: arrive,
      });
      return;
    }
    this.butterflyTween = this.scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: Math.min(1150, 540 + Math.hypot(x - to.x, y - to.y) * 0.9),
      ease: 'Sine.easeInOut',
      onUpdate: (tween) => {
        const t = tween.getValue() ?? 0;
        const bend = Math.sin(Math.PI * t);
        butterfly
          .setPosition(
            x + (to.x - x) * t + Math.sin(2 * Math.PI * t) * 20,
            y + (to.y - y) * t - bend * lift,
          )
          .setRotation(Math.sign(to.x - x) * 0.22 * bend)
          .setAlpha(Math.min(1, alpha + t * 5));
        this.flap(0.35 + Math.abs(Math.cos(t * 19)) * 0.65);
      },
      onComplete: arrive,
    });
  }

  private flap(width: number): void {
    for (const wing of this.wings) {
      wing.setScale(
        (GARDEN_ART.butterfly.width / wing.width) * width,
        GARDEN_ART.butterfly.height / wing.height,
      );
    }
  }

  birdAt(): Point | undefined {
    return this.evening.night ? undefined : this.bird;
  }

  hopBird(): void {
    const bird = this.bird;
    if (!bird || this.evening.night) {
      return;
    }
    this.birdTween?.stop();
    const to = this.birdAtHome ? BIRD_NEXT_PERCH : BIRD_PERCH;
    this.birdAtHome = !this.birdAtHome;
    bird.setFlipX(this.birdAtHome);
    if (this.reducedMotion) {
      bird.setPosition(to.x, to.y);
      return;
    }
    const { x, y } = bird;
    this.birdTween = this.scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: 510,
      ease: 'Sine.easeInOut',
      onUpdate: (tween) => {
        const t = tween.getValue() ?? 0;
        bird.setPosition(x + (to.x - x) * t, y + (to.y - y) * t - 32 * Math.sin(Math.PI * t));
      },
      onComplete: () => {
        this.birdTween = undefined;
        bird.setPosition(to.x, to.y);
      },
    });
  }

  tapChime(point: Point): GardenChime | undefined {
    for (const note of CHIME_NAMES) {
      const { x, y } = GARDEN_CHIMES[note];
      const pipe = this.pipes[note];
      if (pipe && Math.abs(point.x - x) <= 58 && point.y >= y - 4 && point.y <= y + 166) {
        this.ring(note, pipe);
        return note;
      }
    }
    return undefined;
  }

  private ring(note: GardenChime, pipe: Phaser.GameObjects.Image): void {
    this.swings[note]?.stop();
    if (this.reducedMotion) {
      pipe.setAlpha(0.65);
      this.swings[note] = this.scene.tweens.add({ targets: pipe, alpha: 1, duration: 300 });
      return;
    }
    const from = pipe.rotation;
    this.swings[note] = this.scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: 850,
      onUpdate: (tween) => {
        const t = tween.getValue() ?? 0;
        pipe.setRotation((1 - t) * (from + Math.sin(t * 4 * Math.PI) * 0.13));
      },
      onComplete: () => {
        delete this.swings[note];
        pipe.setRotation(0);
      },
    });
  }
}
