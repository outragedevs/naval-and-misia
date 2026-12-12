import Phaser from 'phaser';
import { ROOM_LAYOUT } from '../game/art';
import type { Rect } from '../game/layout';
import {
  MOUSE_DRAWING,
  mouseBody,
  mouseParking,
  mouseRoute,
  mouseStop,
  mouseTouchTarget,
  type MouseRoom,
} from '../game/mouse';
import { catBodyBox, type FrontProp, type Point } from '../game/play';
import { floorDepth, insideRect, overlaps } from '../game/props';
import type { CatActor } from './CatActor';
import { kitchenKey } from './kitchen-art';

interface Trail {
  index: number;
  at: Point | undefined;
}

interface MouseOptions {
  readonly cats: () => readonly CatActor[];
  readonly props: () => readonly Rect[];
  readonly active: () => CatActor | undefined;
  readonly reducedMotion: boolean;
  readonly fronts?: readonly FrontProp[];
}

const trails = new WeakMap<Phaser.Game, Trail>();
const PEEKING = kitchenKey('mousePeeking');
const ROLLING = kitchenKey('mouseRolling');

/** Each room draws its own view of the same toy. Only the room on its route shows it. */
export class WindupMouse {
  private readonly trail: Trail;
  private image: Phaser.GameObjects.Image | undefined;
  private motion: Phaser.Tweens.Tween | undefined;
  private enabled = false;
  private parked = -1;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly room: MouseRoom,
    private readonly options: MouseOptions,
  ) {
    const known = room === 'Room' ? undefined : trails.get(scene.game);
    this.trail = known ?? { index: 0, at: undefined };
    trails.set(scene.game, this.trail);
  }

  sync(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.motion?.stop();
      this.motion = undefined;
      this.hide();
      return;
    }
    if (this.motion) {
      return;
    }
    const stop = mouseStop(this.trail.index);
    const parkedTexture = this.texture(PEEKING, ROLLING);
    if (stop.room !== this.room || !parkedTexture) {
      this.hide();
      return;
    }
    const blockers = this.blockers();
    const shown = this.image;
    if (
      shown?.visible &&
      this.parked === this.trail.index &&
      blockers.every((rect) => !overlaps(mouseBody(shown), rect))
    ) {
      if (shown.texture.key !== parkedTexture) {
        this.silhouette(shown, parkedTexture);
      }
      return;
    }
    const saved = this.trail.at;
    const at =
      saved && blockers.every((rect) => !overlaps(mouseBody(saved), rect))
        ? saved
        : mouseParking(stop.at, blockers);
    if (!at) {
      this.hide();
      return;
    }
    const image = shown ?? this.scene.add.image(at.x, at.y, parkedTexture).setName('windup-mouse');
    this.image = image;
    this.silhouette(image, parkedTexture);
    image.setAlpha(1).setVisible(true);
    this.place(image, at);
    this.trail.at = at;
    this.parked = this.trail.index;
  }

  tap(point: Point): boolean {
    const image = this.image;
    if (!this.enabled || !image?.visible || !insideRect(mouseTouchTarget(image), point)) {
      return false;
    }
    if (!this.motion && this.parked === this.trail.index) {
      this.roll(image);
    }
    return true;
  }

  gardenUnavailable(): void {
    while (mouseStop(this.trail.index).room === 'Garden') {
      this.trail.index += 1;
      this.trail.at = undefined;
    }
  }

  private roll(image: Phaser.GameObjects.Image): void {
    const stop = mouseStop(this.trail.index);
    let nextIndex = this.trail.index + 1;
    if (!this.scene.textures.exists(kitchenKey('gardenEntry'))) {
      while (mouseStop(nextIndex).room === 'Garden') {
        nextIndex += 1;
      }
    }
    const next = mouseStop(nextIndex);
    const blockers = this.blockers();
    const exit = next.room !== this.room;
    const target = exit ? stop.exit : mouseParking(next.at, [...blockers, mouseBody(image)]);
    if (!target) {
      return;
    }
    this.trail.index = nextIndex;
    this.trail.at = exit ? undefined : target;
    this.parked = -1;
    this.silhouette(image, this.texture(ROLLING, PEEKING) ?? image.texture.key);
    const path = new Phaser.Curves.Path(image.x, image.y);
    for (const point of mouseRoute(image, target, blockers)) {
      path.lineTo(point.x, point.y);
    }
    const cat = this.options.active();
    if (cat?.isIdle()) {
      cat.lookAt(target.x, false);
    }
    const travel = { t: 0 };
    this.motion = this.scene.tweens.add({
      targets: travel,
      t: 1,
      duration: this.options.reducedMotion
        ? 360
        : Math.max(400, Math.min(1400, path.getLength() * 1.7)),
      onUpdate: () => {
        const point = path.getPoint(travel.t);
        if (point) {
          if (Math.abs(point.x - image.x) > 0.1) {
            image.setFlipX(point.x < image.x);
          }
          this.place(image, point);
        }
        if (exit) {
          image.setAlpha(Math.min(1, (1 - travel.t) * 5));
        }
      },
      onComplete: () => {
        this.motion = undefined;
        this.sync(this.enabled);
      },
    });
  }

  private blockers(): Rect[] {
    return [
      ...this.options.props(),
      ...this.options.cats().map((cat) => catBodyBox(cat.getPosition(), cat.name, cat.rig)),
    ];
  }

  private hide(): void {
    this.parked = -1;
    this.image?.setVisible(false);
  }

  private texture(preferred: string, spare: string): string | undefined {
    return [preferred, spare].find((key) => this.scene.textures.exists(key));
  }

  private silhouette(image: Phaser.GameObjects.Image, key: string): void {
    const { width, height, anchor } = MOUSE_DRAWING;
    image
      .setTexture(key)
      .setDisplaySize(width, height)
      .setOrigin(anchor.x / width, anchor.y / height);
  }

  private place(image: Phaser.GameObjects.Image, point: Point): void {
    image
      .setPosition(point.x, point.y)
      .setDepth(floorDepth(ROOM_LAYOUT, point.y, this.options.fronts ?? []) + 1e-6);
  }
}
