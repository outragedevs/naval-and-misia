import Phaser from 'phaser';
import { POSES, RIGS, ROOM_LAYOUT, type CatName } from '../game/art';
import { CHESTNUT_LANE, doorHit, KITCHEN_DOOR_DEPTH, KITCHEN_LAYOUT } from '../game/kitchen';
import type { Layout } from '../game/layout';
import { catBodyDepth, otherCat } from '../game/play';
import { LAYOUT_KEY, readLayout } from '../game/responsive';
import { edgeFill, parseColor, visibleArtRect } from '../game/room';
import { CatActor } from './CatActor';
import { shareFrameTime } from './frame-time';
import { freezeWhileHidden } from './freeze';
import { SceneKey } from './keys';
import { kitchenKey } from './kitchen-art';

const LAYOUT_EVENT = `changedata-${LAYOUT_KEY}`;
const [width, height] = KITCHEN_LAYOUT.canvas;
const [, floorContact] = KITCHEN_LAYOUT.chestnut.contact;
if (width === undefined || height === undefined || floorContact === undefined) {
  throw new Error('Incomplete kitchen art geometry');
}
const NUT_FLOOR_OFFSET = floorContact - KITCHEN_LAYOUT.chestnut.height / 2;
const BACKGROUND = {
  x: 0,
  y: 0,
  width,
  height,
  side_margin: KITCHEN_LAYOUT.background.sideMargin,
};
const EDGES = {
  top: { color: KITCHEN_LAYOUT.background.top, opacity: 1 },
  bottom: { color: KITCHEN_LAYOUT.background.bottom, opacity: 1 },
};
const ROLL_TIME = 680;
const CATCH_LEAD = 255;
const CATCH_HOLD = 150;
const RETURN_PAUSE = 420;

/** The kitchen is an optional pause in the day. Both scenes keep their own poses and clocks. */
export class KitchenScene extends Phaser.Scene {
  private cats!: Record<CatName, CatActor>;
  private nut!: Phaser.GameObjects.Image;
  private edges: Phaser.GameObjects.Image[] = [];
  private edgePaint!: Phaser.GameObjects.Graphics;
  private passing = false;
  private reducedMotion = false;

  constructor() {
    super(SceneKey.Kitchen);
  }

  create(): void {
    this.passing = false;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.edgePaint = this.add.graphics().setDepth(-2);
    this.add
      .image(0, 0, kitchenKey('background'))
      .setOrigin(0, 0)
      .setDisplaySize(BACKGROUND.width, BACKGROUND.height)
      .setDepth(-1);
    const door = KITCHEN_LAYOUT.kitchenDoor;
    this.add
      .image(door.x, door.y, kitchenKey('exit'))
      .setOrigin(0, 0)
      .setDisplaySize(door.width, door.height)
      .setDepth(KITCHEN_DOOR_DEPTH);

    this.cats = { naval: this.seatCat('naval'), misia: this.seatCat('misia') };
    const { x, y } = CHESTNUT_LANE.naval.nut;
    const { width: nutWidth, height: nutHeight } = KITCHEN_LAYOUT.chestnut;
    this.nut = this.add
      .image(x, y, kitchenKey('chestnut'))
      .setDisplaySize(nutWidth, nutHeight)
      .setDepth(catBodyDepth(ROOM_LAYOUT, y + NUT_FLOOR_OFFSET, []) + 0.01)
      .setName('chestnut');

    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.onTap);
    this.registry.events.on(LAYOUT_EVENT, this.onLayoutChange);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off(Phaser.Input.Events.POINTER_DOWN, this.onTap);
      this.registry.events.off(LAYOUT_EVENT, this.onLayoutChange);
      for (const cat of Object.values(this.cats)) {
        cat.destroy();
      }
      this.edges = [];
    });
    const layout = readLayout(this.registry);
    if (layout) {
      this.onLayoutChange(undefined, layout);
    }
    shareFrameTime(this);
    freezeWhileHidden(this);
  }

  private seatCat(name: CatName): CatActor {
    const { cat: at, facing } = CHESTNUT_LANE[name];
    const cat = new CatActor(
      this,
      name,
      RIGS[name],
      POSES[name],
      at,
      ROOM_LAYOUT,
      [],
      this.reducedMotion,
    );
    cat.face(facing);
    cat.sitDown();
    return cat;
  }

  private readonly onTap = (pointer: Phaser.Input.Pointer): void => {
    if (!this.sys.isActive() || pointer.button !== 0) {
      return;
    }
    const point = { x: pointer.worldX, y: pointer.worldY };
    if (doorHit(point, KITCHEN_LAYOUT.kitchenDoor)) {
      this.sys.sleep();
      this.scene.wake(SceneKey.Room);
      return;
    }
    // The small nut has a forgiving target on both phone orientations.
    if (!this.passing && Math.hypot(point.x - this.nut.x, point.y - this.nut.y) <= 75) {
      this.passing = true;
      this.passChestnut('naval', () => {
        this.time.delayedCall(RETURN_PAUSE, () => {
          this.passChestnut('misia', () => {
            this.passing = false;
          });
        });
      });
    }
  };

  private passChestnut(from: CatName, received: () => void): void {
    const to = otherCat(from);
    const sender = this.cats[from];
    const receiver = this.cats[to];
    sender.hold(
      'reach-under',
      90,
      () => sender.sitDown(),
      () => {
        const start = CHESTNUT_LANE[from].nut;
        const end = CHESTNUT_LANE[to].nut;
        const travel = end.x - start.x;
        const angle = this.nut.rotation;
        this.time.delayedCall(ROLL_TIME - CATCH_LEAD, () => receiver.stay('reach-under'));
        this.tweens.addCounter({
          from: 0,
          to: travel,
          duration: ROLL_TIME,
          ease: 'Quad.easeOut',
          onUpdate: (tween) => {
            const moved = tween.getValue() ?? 0;
            this.nut.setX(start.x + moved);
            if (!this.reducedMotion) {
              this.nut.setRotation(angle + moved / (KITCHEN_LAYOUT.chestnut.width / 2));
            }
          },
          onComplete: () => {
            this.nut.setPosition(end.x, end.y);
            this.time.delayedCall(CATCH_HOLD, () => {
              receiver.sitDown();
              received();
            });
          },
        });
      },
    );
  }

  private readonly onLayoutChange = (_parent: unknown, layout: Layout): void => {
    const view = visibleArtRect(ROOM_LAYOUT, layout.world);
    const camera = this.cameras.main;
    camera.setSize(layout.canvas.width, layout.canvas.height).setZoom(layout.renderScale);
    camera.centerOn(view.x + view.width / 2, view.y + view.height / 2);

    this.edgePaint.clear();
    for (const image of this.edges) {
      image.destroy();
    }
    const fill = edgeFill(BACKGROUND, EDGES, view);
    for (const band of fill.bands) {
      this.edgePaint
        .fillStyle(band.color, band.alpha)
        .fillRect(band.x, band.y, band.width, band.height);
    }
    camera.setBackgroundColor(parseColor(EDGES.bottom.color));
    const key = kitchenKey('background');
    const texture = this.textures.get(key);
    const source = texture.getSourceImage();
    this.edges = fill.stretches.map((strip) => {
      const frame = `column-${strip.sourceX}`;
      if (!texture.has(frame)) {
        texture.add(
          frame,
          0,
          Math.floor((strip.sourceX * source.width) / BACKGROUND.width),
          0,
          1,
          source.height,
        );
      }
      return this.add
        .image(strip.x, 0, key, frame)
        .setOrigin(0, 0)
        .setDisplaySize(strip.width, BACKGROUND.height)
        .setDepth(-2);
    });
  };
}
