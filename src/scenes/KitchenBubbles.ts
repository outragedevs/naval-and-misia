import type Phaser from 'phaser';
import { KITCHEN_LAYOUT } from '../game/kitchen';
import type { Point } from '../game/play';
import { insideRect } from '../game/props';
import { gameSound } from '../sound/sound';
import { kitchenKey } from './kitchen-art';

const FAUCET = KITCHEN_LAYOUT.faucet;
const STREAM = {
  ...FAUCET.stream,
  x: FAUCET.x + FAUCET.stream.x,
  y: FAUCET.y + FAUCET.stream.y,
};
const ORIGIN = { x: STREAM.x + STREAM.width / 2, y: STREAM.y };
const FAUCET_DEPTH = -0.75;
const DEPTH = -0.5;
const TOUCH_RADIUS = 70;

interface BubbleSpot extends Point {
  readonly diameter: number;
}

// Settle above the worktop and inside the phone safe area, away from both doors.
const FIRST_SPOTS: readonly BubbleSpot[] = [
  { x: 1006, y: 226, diameter: 90 },
  { x: 1152, y: 171, diameter: 104 },
  { x: 1301, y: 213, diameter: 92 },
];
const OTHER_SPOTS: readonly BubbleSpot[] = [
  { x: 987, y: 171, diameter: 84 },
  { x: 1137, y: 218, diameter: 110 },
  { x: 1291, y: 167, diameter: 98 },
];

export class KitchenBubbles {
  private faucet?: Phaser.GameObjects.Image;
  private stream?: Phaser.GameObjects.Image;
  private readonly floating = new Map<number, Phaser.GameObjects.Image>();
  private readonly popping = new Set<Phaser.GameObjects.Image>();
  private spots = OTHER_SPOTS;
  private discovered = false;
  private hint: Phaser.Time.TimerEvent | undefined;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly reducedMotion: boolean,
    private readonly look: (x: number) => void,
  ) {
    this.attachArt();
  }

  /** The faucet and its effects may arrive separately after the cats walk in. */
  attachArt(): void {
    const faucetKey = kitchenKey('faucet');
    if (!this.faucet && this.scene.textures.exists(faucetKey)) {
      this.faucet = this.scene.add
        .image(FAUCET.x, FAUCET.y, faucetKey)
        .setName('kitchen-faucet')
        .setOrigin(0, 0)
        .setDisplaySize(FAUCET.width, FAUCET.height)
        .setDepth(FAUCET_DEPTH);
    }
    const streamKey = kitchenKey('faucetStream');
    if (!this.stream && this.scene.textures.exists(streamKey)) {
      this.stream = this.scene.add
        .image(STREAM.x, STREAM.y, streamKey)
        .setName('kitchen-faucet-stream')
        .setOrigin(0, 0)
        .setDisplaySize(STREAM.width, STREAM.height)
        .setDepth(DEPTH)
        .setVisible(false);
    }
  }

  /** A little drip draws the eye to the spout on the first quiet visit. */
  invite(): void {
    const stream = this.stream;
    if (!this.faucet || !stream || this.discovered) {
      return;
    }
    this.hint?.remove();
    this.hint = this.scene.time.delayedCall(2_400, () => {
      stream
        .setPosition(STREAM.x, STREAM.y + 4)
        .setCrop(0, 0, stream.width, stream.height * 0.27)
        .setAlpha(0.82)
        .setVisible(true);
      this.scene.tweens.add({
        targets: stream,
        y: this.reducedMotion ? stream.y : STREAM.y + 23,
        alpha: 0,
        duration: 620,
        onComplete: () => stream.setVisible(false),
      });
    });
  }

  tap(point: Point): boolean {
    const local = { x: point.x - FAUCET.x, y: point.y - FAUCET.y };
    if (this.faucet && (insideRect(FAUCET.hit, local) || insideRect(FAUCET.handleHit, local))) {
      const water = this.runWater();
      const bubbles = this.fill();
      if (water || bubbles) {
        this.discovered = true;
        this.hint?.remove();
        this.hint = undefined;
        this.look(ORIGIN.x);
      }
      return true;
    }
    let closest: [number, Phaser.GameObjects.Image] | undefined;
    let distance = TOUCH_RADIUS;
    for (const [slot, image] of this.floating) {
      const gap = Math.hypot(point.x - image.x, point.y - image.y);
      if (image.visible && gap <= distance && gap <= image.displayWidth / 2 + 25) {
        closest = [slot, image];
        distance = gap;
      }
    }
    if (!closest) {
      return false;
    }
    this.pop(...closest);
    return true;
  }

  clear(): void {
    this.hint?.remove();
    this.hint = undefined;
    if (this.stream) {
      this.scene.tweens.killTweensOf(this.stream);
      this.stream.setVisible(false);
    }
    for (const image of [...this.floating.values(), ...this.popping]) {
      this.scene.tweens.killTweensOf(image);
      image.destroy();
    }
    this.floating.clear();
    this.popping.clear();
  }

  private runWater(): boolean {
    const stream = this.stream;
    if (!stream) {
      return false;
    }
    this.scene.tweens.killTweensOf(stream);
    stream
      .setPosition(STREAM.x, STREAM.y)
      .setCrop()
      .setDisplaySize(STREAM.width, STREAM.height)
      .setAlpha(1)
      .setVisible(true);
    const fullLength = stream.scaleY;
    this.scene.tweens.add({
      targets: stream,
      scaleY: this.reducedMotion ? fullLength : { from: fullLength * 0.66, to: fullLength },
      alpha: { from: 0.62, to: 1 },
      duration: 240,
      hold: 460,
      yoyo: true,
      ease: 'Sine.easeInOut',
      onComplete: () => stream.setVisible(false),
    });
    return true;
  }

  private fill(): boolean {
    const [blue, rose = blue] = [kitchenKey('bubble'), kitchenKey('bubbleRose')].filter((key) =>
      this.scene.textures.exists(key),
    );
    if (!blue || !rose || this.floating.size === this.spots.length) {
      return false;
    }
    if (this.floating.size === 0) {
      this.spots = this.spots === FIRST_SPOTS ? OTHER_SPOTS : FIRST_SPOTS;
    }
    const offset = this.spots === FIRST_SPOTS ? 0 : 1;
    this.spots.forEach((spot, slot) => {
      if (this.floating.has(slot)) {
        return;
      }
      const from = this.reducedMotion ? spot : ORIGIN;
      const image = this.scene.add
        .image(from.x, from.y, (slot + offset) % 2 === 0 ? blue : rose)
        .setName('kitchen-bubble')
        .setDisplaySize(spot.diameter, spot.diameter)
        .setDepth(DEPTH);
      this.floating.set(slot, image);
      if (!this.reducedMotion) {
        const { scaleX, scaleY } = image;
        image.setScale(scaleX * 0.28, scaleY * 0.28).setVisible(false);
        this.scene.tweens.add({
          targets: image,
          x: spot.x,
          y: spot.y,
          scaleX,
          scaleY,
          delay: 50 + slot * 146,
          duration: 820 + slot * 70,
          ease: 'Sine.easeOut',
          onStart: () => image.setVisible(true),
        });
      }
    });
    return true;
  }

  private pop(slot: number, image: Phaser.GameObjects.Image): void {
    this.floating.delete(slot);
    this.scene.tweens.killTweensOf(image);
    this.look(image.x);
    gameSound.sunCaught();
    const popArt = kitchenKey('bubblePop');
    if (!this.scene.textures.exists(popArt)) {
      image.destroy();
      return;
    }
    const size = Math.max(60, image.displayWidth);
    image.setName('kitchen-bubble-pop').setTexture(popArt).setDisplaySize(size, size);
    this.popping.add(image);
    this.scene.tweens.add({
      targets: image,
      scaleX: image.scaleX * (this.reducedMotion ? 1 : 1.24),
      scaleY: image.scaleY * (this.reducedMotion ? 1 : 1.24),
      alpha: 0,
      duration: 230,
      ease: 'Sine.easeOut',
      onComplete: () => {
        this.popping.delete(image);
        image.destroy();
      },
    });
  }
}
