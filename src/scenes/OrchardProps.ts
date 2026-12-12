import type Phaser from 'phaser';
import type { Rect } from '../game/layout';
import { ORCHARD_ART } from '../game/orchard';
import { jumpPoint, type Point } from '../game/play';
import { insideRect } from '../game/props';
import { orchardKey, type OrchardArt } from './orchard-art';

const BOAT_HOME = { x: 828, y: 445 };
const BOAT_PIER = { x: 924, y: 441 };
const BOAT_BANK = { x: 740, y: 445 };
const FROG_HOME = { x: 1095, y: 480 };
const FROG_SPLASH = { x: 1016, y: 498 };
const FROG_SWIM = { x: 980, y: 505 };
const PEAR_HOME = { x: 1428.5, y: 275.5 };
const PEAR_BASKET = { x: 1428, y: 595 };

type Image = Phaser.GameObjects.Image;

/** The orchard's painted toys and the movements their taps set off. */
export class OrchardProps {
  private exit: Image | undefined;
  private nightExit: Image | undefined;
  private log: Image | undefined;
  private lily: Image | undefined;
  private boat: Image | undefined;
  private frog: Image | undefined;
  private pear: Image | undefined;
  private basket: Image | undefined;
  private basketFront: Image | undefined;
  private sailing = false;
  private swimming = false;
  private rocking = false;
  private fruit: 'tree' | 'falling' | 'basket' = 'tree';

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly reducedMotion: boolean,
  ) {
    this.attachArt();
  }

  attachArt(): void {
    this.exit ??= this.paint('exit', ORCHARD_ART.exit);
    this.nightExit ??= this.paint('nightExit', ORCHARD_ART.exit)?.setVisible(false);
    this.log ??= this.paint('log', ORCHARD_ART.log);
    this.lily ??= this.paint('lily', ORCHARD_ART.lily);
    this.basket ??= this.paint('basket', ORCHARD_ART.basket);
    this.pear ??=
      this.basket &&
      this.paint('pear', ORCHARD_ART.pear)
        ?.setOrigin(0.5)
        .setPosition(PEAR_HOME.x, PEAR_HOME.y)
        .setDepth(2);
    this.basketFront ??= this.basket && this.paint('basketFront', ORCHARD_ART.basket)?.setDepth(3);
    this.boat ??= this.paint('boat', ORCHARD_ART.boat)
      ?.setOrigin(0.5, 31 / ORCHARD_ART.boat.height)
      .setPosition(BOAT_HOME.x, BOAT_HOME.y)
      .setDepth(2);
    this.frog ??= this.paint('frog', ORCHARD_ART.frog)
      ?.setOrigin(47 / ORCHARD_ART.frog.width, 73 / ORCHARD_ART.frog.height)
      .setPosition(FROG_HOME.x, FROG_HOME.y)
      .setDepth(2);
  }

  setNight(night: boolean): void {
    const showNightExit = night && this.nightExit !== undefined;
    this.exit?.setVisible(!showNightExit);
    this.nightExit?.setVisible(showNightExit);
    for (const prop of [this.log, this.lily, this.basket, this.basketFront, this.boat, this.frog]) {
      prop?.setTint(night ? 0xe1dee9 : 0xffffff);
    }
  }

  private paint(name: OrchardArt, rect: Rect): Image | undefined {
    const key = orchardKey(name);
    if (this.scene.textures.exists(key)) {
      return this.scene.add
        .image(rect.x, rect.y, key)
        .setName(`orchard-${name}`)
        .setOrigin(0, 0)
        .setDisplaySize(rect.width, rect.height);
    }
    return undefined;
  }

  tap(point: Point, caught: (x: number) => void): number | undefined {
    if (this.frog && (hits(this.frog, point, 26) || insideRect(ORCHARD_ART.lily, point))) {
      this.swim(this.frog);
      return this.frog.x;
    }
    if (this.boat && hits(this.boat, point, 30)) {
      this.sail(this.boat);
      return this.boat.x;
    }
    if (!this.pear || !this.basket) {
      return undefined;
    }
    if (this.fruit === 'tree' && hits(this.pear, point, 32)) {
      this.drop(this.pear, caught);
      return this.pear.x;
    }
    if (this.fruit === 'basket' && (hits(this.pear, point) || hits(this.basket, point))) {
      this.fruit = 'tree';
      this.pear.setPosition(PEAR_HOME.x, PEAR_HOME.y);
      return PEAR_HOME.x;
    }
    return undefined;
  }

  private sail(boat: Image): void {
    if (this.sailing) {
      return;
    }
    this.sailing = true;
    const end = boat.x === BOAT_PIER.x ? BOAT_BANK : BOAT_PIER;
    this.ripple({ x: boat.x, y: boat.y + 30 });
    this.scene.tweens.add({
      targets: boat,
      x: end.x,
      y: end.y,
      duration: this.reducedMotion ? 440 : 850 + 3 * Math.abs(boat.x - end.x),
      ease: 'Sine.easeInOut',
      onComplete: () => {
        this.sailing = false;
        this.ripple({ x: boat.x, y: boat.y + 30 });
      },
    });
  }

  private swim(frog: Image): void {
    if (this.swimming) {
      return;
    }
    this.swimming = true;
    frog.setFlipX(true);
    this.hop(frog, FROG_SPLASH, () => {
      this.ripple(FROG_SPLASH);
      this.scene.tweens.add({
        targets: frog,
        x: FROG_SWIM.x,
        y: FROG_SWIM.y,
        duration: this.reducedMotion ? 200 : 340,
        ease: 'Sine.easeOut',
        onComplete: () => {
          this.ripple(FROG_SWIM);
          if (this.boat && this.boat.x >= 870) {
            this.surpriseBoat(this.boat);
          }
          frog.setFlipX(false);
          this.hop(frog, FROG_HOME, () => {
            this.swimming = false;
          });
        },
      });
    });
  }

  private hop(frog: Image, to: Point, done: () => void): void {
    const start = { x: frog.x, y: frog.y };
    const arc = { t: 0 };
    this.scene.tweens.add({
      targets: arc,
      t: 1,
      duration: this.reducedMotion ? 230 : 420,
      ease: 'Linear',
      onUpdate: () => {
        const { x, y } = jumpPoint(start, to, this.reducedMotion ? 8 : 66, arc.t);
        frog.setPosition(x, y);
      },
      onComplete: () => {
        frog.setPosition(to.x, to.y);
        done();
      },
    });
  }

  private surpriseBoat(boat: Image): void {
    this.ripple({ x: boat.x, y: boat.y + 30 });
    if (!this.reducedMotion && !this.rocking) {
      this.rocking = true;
      this.scene.tweens.add({
        targets: boat,
        rotation: -0.13,
        duration: 180,
        ease: 'Sine.easeInOut',
        yoyo: true,
        onComplete: () => {
          this.rocking = false;
        },
      });
    }
  }

  private ripple(point: Point): void {
    const { width, height } = ORCHARD_ART.ripple;
    const ripple = this.paint('ripple', { ...point, width, height })
      ?.setOrigin(0.5)
      .setDisplaySize(width * 0.6, height * 0.6)
      .setAlpha(0.7)
      .setDepth(1);
    if (ripple) {
      this.scene.tweens.add({
        targets: ripple,
        displayWidth: this.reducedMotion ? width * 0.6 : width,
        displayHeight: this.reducedMotion ? height * 0.6 : height,
        alpha: 0,
        duration: this.reducedMotion ? 330 : 650,
        ease: 'Sine.easeOut',
        onComplete: () => {
          ripple.destroy();
        },
      });
    }
  }

  private drop(pear: Image, caught: (x: number) => void): void {
    this.fruit = 'falling';
    this.scene.tweens.add({
      targets: pear,
      x: PEAR_BASKET.x,
      y: PEAR_BASKET.y,
      rotation: this.reducedMotion ? 0 : 0.16,
      duration: this.reducedMotion ? 320 : 520,
      ease: 'Quad.easeIn',
      onComplete: () => {
        pear.setRotation(0);
        caught(pear.x);
        if (this.reducedMotion) {
          this.fruit = 'basket';
          return;
        }
        const basket = [this.basket, this.basketFront, pear].filter((image) => image !== undefined);
        this.scene.tweens.add({
          targets: basket,
          y: '+=5',
          duration: 130,
          ease: 'Sine.easeOut',
          yoyo: true,
          onComplete: () => {
            this.fruit = 'basket';
          },
        });
      },
    });
  }
}

function hits(image: Image, point: Point, padding = 0): boolean {
  const { x, y, width, height } = image.getBounds();
  return insideRect(
    { x: x - padding, y: y - padding, width: width + 2 * padding, height: height + 2 * padding },
    point,
  );
}
