import Phaser from 'phaser';
import { POSES, RIGS, ROOM_LAYOUT, type CatName } from '../game/art';
import {
  CHESTNUT_START,
  chestnutDepth,
  doorHit,
  KITCHEN_CAT_START,
  KITCHEN_COUNTER_HIT,
  KITCHEN_DOOR_DEPTH,
  KITCHEN_FLOOR_EDGE,
  KITCHEN_FLOOR_TOP,
  KITCHEN_LAYOUT,
  kitchenCounterFloor,
  kitchenCounterSeat,
  kitchenWalkArea,
  planChestnutSwat,
  type ChestnutSwat,
} from '../game/kitchen';
import type { Layout } from '../game/layout';
import { maskPainted, type AlphaMask, type PartMasks } from '../game/mask';
import { drawnHit, otherCat, resolveTap, walkRoute, walkTarget, type Point } from '../game/play';
import { insideRect } from '../game/props';
import { LAYOUT_KEY, readLayout } from '../game/responsive';
import { edgeFill, parseColor, visibleArtRect } from '../game/room';
import { gameSound } from '../sound/sound';
import { CatActor } from './CatActor';
import { shareFrameTime } from './frame-time';
import { freezeWhileHidden } from './freeze';
import { SceneKey } from './keys';
import { kitchenKey } from './kitchen-art';
import { readTextureMasks } from './masks';
import { viewOf } from './RigView';

const LAYOUT_EVENT = `changedata-${LAYOUT_KEY}`;
const [width, height] = KITCHEN_LAYOUT.canvas;
if (width === undefined || height === undefined) {
  throw new Error('Incomplete kitchen art geometry');
}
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

type KitchenOrder =
  | { readonly kind: 'floor'; readonly cat: CatName; readonly point: Point }
  | { readonly kind: 'counter'; readonly cat: CatName; readonly point: Point }
  | { readonly kind: 'chestnut'; readonly cat: CatName; readonly selection: number };

/** The kitchen is an optional pause in the day. Both scenes keep their own poses and clocks. */
export class KitchenScene extends Phaser.Scene {
  private cats!: Record<CatName, CatActor>;
  private nut!: Phaser.GameObjects.Image;
  private nutMask: AlphaMask | undefined;
  private edges: Phaser.GameObjects.Image[] = [];
  private edgePaint!: Phaser.GameObjects.Graphics;
  private masks: Readonly<Record<CatName, PartMasks>> = { naval: {}, misia: {} };
  private active: CatName | undefined;
  private armed: CatName | undefined;
  private hinted: CatName | undefined;
  private nextHint: CatName = 'naval';
  /** The other cat for the first manual roll, until the child or the hint takes its turn. */
  private chestnutTurn: CatName | 'done' | undefined;
  private selection = 0;
  private moving: CatName | undefined;
  private queued: KitchenOrder | undefined;
  private rolling = false;
  private clearing = false;
  private reducedMotion = false;

  constructor() {
    super(SceneKey.Kitchen);
  }

  init(data: { readonly masks?: Readonly<Record<CatName, PartMasks>> }): void {
    this.masks = data.masks ?? { naval: {}, misia: {} };
  }

  create(): void {
    this.active = undefined;
    this.armed = undefined;
    this.hinted = undefined;
    this.nextHint = 'naval';
    this.chestnutTurn = undefined;
    this.selection = 0;
    this.moving = undefined;
    this.queued = undefined;
    this.rolling = false;
    this.clearing = false;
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
    const { x, y } = CHESTNUT_START;
    const { width: nutWidth, height: nutHeight } = KITCHEN_LAYOUT.chestnut;
    this.nut = this.add
      .image(x, y, kitchenKey('chestnut'))
      .setDisplaySize(nutWidth, nutHeight)
      .setDepth(chestnutDepth(y))
      .setName('chestnut');
    this.nutMask = readTextureMasks(this.textures, { chestnut: kitchenKey('chestnut') }).chestnut;

    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.onTap);
    this.registry.events.on(LAYOUT_EVENT, this.onLayoutChange);
    this.events.on(Phaser.Scenes.Events.WAKE, this.resumeWalkingSound);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off(Phaser.Input.Events.POINTER_DOWN, this.onTap);
      this.registry.events.off(LAYOUT_EVENT, this.onLayoutChange);
      this.events.off(Phaser.Scenes.Events.WAKE, this.resumeWalkingSound);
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
    const cat = new CatActor(
      this,
      name,
      RIGS[name],
      POSES[name],
      KITCHEN_CAT_START[name],
      ROOM_LAYOUT,
      [],
      this.reducedMotion,
      KITCHEN_FLOOR_TOP,
    );
    cat.face(name === 'naval' ? 1 : -1);
    cat.sitDown();
    return cat;
  }

  private readonly resumeWalkingSound = (): void => {
    if (this.moving && this.cats[this.moving].isWalking()) {
      gameSound.catWalking(this.moving);
    }
  };

  private readonly onTap = (pointer: Phaser.Input.Pointer): void => {
    if (!this.sys.isActive() || pointer.button !== 0) {
      return;
    }
    const point = { x: pointer.worldX, y: pointer.worldY };
    const cats = Object.values(this.cats).map((cat) => ({
      name: cat.name,
      position: cat.getPosition(),
      depth: cat.depth(),
      rig: cat.rig,
      parts: viewOf(this, cat.name).drawnParts(),
      masks: this.masks[cat.name],
    }));
    const painted = drawnHit(point, cats);
    const local = this.nut.getLocalPoint(point.x, point.y);
    const onNut =
      this.nutMask &&
      maskPainted(this.nutMask, local.x / this.nut.width, local.y / this.nut.height) &&
      (!painted || this.nut.depth >= painted.depth);
    const nearNut = Math.hypot(point.x - this.nut.x, point.y - this.nut.y) <= 75;
    const nearSwat = this.armed !== undefined && nearNut;
    if (!onNut && !nearSwat && !painted && doorHit(point, KITCHEN_LAYOUT.kitchenDoor)) {
      gameSound.roomPaused('living');
      gameSound.doorOpened();
      this.sys.sleep();
      this.scene.wake(SceneKey.Room);
      return;
    }
    const result = onNut ? undefined : (painted?.result ?? resolveTap(point, cats));
    if (result?.kind === 'cat') {
      this.select(result.cat);
      return;
    }
    const nearFirstHint = this.active === undefined && point.y >= KITCHEN_FLOOR_EDGE && nearNut;
    if (onNut || nearSwat || nearFirstHint) {
      if (!this.armed) {
        this.hintAtChestnut();
      } else if (this.request({ kind: 'chestnut', cat: this.armed, selection: this.selection })) {
        gameSound.narratorInvitationEnded('chestnut-invite');
        gameSound.narratorInvitationEnded('chestnut-turn');
        viewOf(this, this.armed).setFocus(true);
        this.armed = undefined;
      }
      return;
    }
    if (this.active && insideRect(KITCHEN_COUNTER_HIT, point)) {
      gameSound.narratorInvitationEnded('chestnut-turn');
      this.request({ kind: 'counter', cat: this.active, point });
    } else if (this.active && point.y >= KITCHEN_FLOOR_EDGE) {
      gameSound.narratorInvitationEnded('chestnut-turn');
      this.request({ kind: 'floor', cat: this.active, point });
    }
  };

  private hintAtChestnut(): void {
    if (this.hinted && this.cats[this.hinted].isReacting()) {
      return;
    }
    this.hinted = this.nextHint;
    const cat = this.cats[this.nextHint];
    if (cat.lookAt(this.nut.x, false)) {
      this.nextHint = otherCat(this.nextHint);
    } else {
      cat.cheer();
    }
  }

  private select(name: CatName): void {
    gameSound.narratorInvitationEnded('chestnut-turn');
    if (this.chestnutTurn === name) {
      this.chestnutTurn = 'done';
    }
    if (this.active) {
      viewOf(this, this.active).setFocus(false);
    }
    if (this.active !== name) {
      this.selection += 1;
    }
    this.active = name;
    this.armed = name;
    viewOf(this, name).setFocus(true, true);
    const cat = this.cats[name];
    gameSound.catTapped(name);
    if (this.chestnutTurn === undefined) {
      gameSound.narratorInvites('chestnut-invite');
    }
    if (this.moving === name) {
      cat.cheer();
    } else {
      cat.react();
    }
  }

  /** One cat moves at a time; a new aim of the same walking cat can redirect it. */
  private request(order: KitchenOrder): boolean {
    if (
      this.moving &&
      (this.moving !== order.cat ||
        this.rolling ||
        this.clearing ||
        this.cats[this.moving].isJumping())
    ) {
      this.queued = order;
      return true;
    }
    this.queued = undefined;
    return this.start(order);
  }

  private start(order: KitchenOrder): boolean {
    const cat = this.cats[order.cat];
    const from = cat.getPosition();
    const companion = this.cats[otherCat(order.cat)];
    const other = companion.getPerch() === 'floor' ? companion.getPosition() : undefined;
    if (order.kind === 'counter') {
      return this.climbCounter(cat, order.point, companion, other);
    }
    if (cat.getPerch() === 'shelf') {
      return this.leaveCounter(cat, order, other);
    }
    if (order.kind === 'chestnut') {
      const plan = planChestnutSwat(order.cat, from, other, this.nut, cat.facing());
      if (!plan) {
        cat.cheer();
        return false;
      }
      if (!plan.sidestep) {
        return this.approach(cat, plan.swat, order.selection);
      }
      if (this.moving === cat.name) {
        cat.stopWalk();
      }
      this.clearing = true;
      this.moving = companion.name;
      return this.walk(companion, plan.sidestep, () => {
        this.clearing = false;
        this.moving = undefined;
        if (!this.releasePending()) {
          this.approach(cat, plan.swat, order.selection);
        }
        return this.moving === companion.name;
      });
    }
    const area = kitchenWalkArea(order.cat);
    const to = walkTarget(order.point, from, other, area);
    if (!to) {
      return false;
    }
    const { points } = walkRoute(from, to, other ? [other] : [], area);
    if (points.length === 0) {
      return false;
    }
    this.moving = cat.name;
    return this.walk(cat, points, () => this.finished(cat.name));
  }

  private climbCounter(
    cat: CatActor,
    point: Point,
    companion: CatActor,
    other: Point | undefined,
  ): boolean {
    if (cat.getPerch() === 'shelf') {
      cat.cheer();
      return false;
    }
    const from = cat.getPosition();
    const { x, y, facing } = kitchenCounterSeat(
      point.x,
      other ? undefined : companion.getPosition().x,
    );
    const launch = kitchenCounterFloor(cat.name, x, from, other);
    if (!launch) {
      return false;
    }
    const route = walkRoute(from, launch, other ? [other] : [], kitchenWalkArea(cat.name));
    if (!route.reached) {
      cat.cheer();
      return false;
    }
    this.moving = cat.name;
    return this.walk(cat, route.points, () => {
      cat.jumpTo({ x, y }, 'shelf', () => {
        gameSound.jumpEnded(cat.name);
        cat.face(facing);
        return this.finished(cat.name);
      });
      return true;
    });
  }

  private leaveCounter(cat: CatActor, order: KitchenOrder, other: Point | undefined): boolean {
    const from = cat.getPosition();
    const landing = kitchenCounterFloor(cat.name, from.x, from, other);
    if (!landing) {
      return false;
    }
    this.moving = cat.name;
    cat.jumpTo(landing, 'floor', () => {
      gameSound.jumpEnded(cat.name);
      if (this.queued?.cat === cat.name) {
        return this.finished(cat.name);
      }
      this.moving = undefined;
      this.start(order);
      // Landing at the requested point can already have released the other cat's walk.
      if (!this.moving && this.queued) {
        this.releasePending();
      }
      return this.moving === cat.name;
    });
    return true;
  }

  private approach(cat: CatActor, swat: ChestnutSwat, selection: number): boolean {
    this.moving = cat.name;
    return this.walk(cat, swat.route, () => this.swat(cat, swat, selection));
  }

  private walk(
    cat: CatActor,
    [point, ...rest]: readonly Point[],
    finished: () => boolean,
  ): boolean {
    if (!point) {
      return finished();
    }
    const { x, y } = cat.getPosition();
    if (Math.hypot(point.x - x, point.y - y) < 0.1) {
      cat.stopWalk();
      return this.walk(cat, rest, finished);
    }
    cat.walkTo(point, () => this.walk(cat, rest, finished));
    return true;
  }

  private finished(cat: CatName): boolean {
    this.moving = undefined;
    return this.releasePending() && this.moving === cat;
  }

  private releasePending(): boolean {
    const queued = this.queued;
    this.queued = undefined;
    return queued !== undefined && this.start(queued);
  }

  private swat(
    cat: CatActor,
    { facing, end, travel, pull }: ChestnutSwat,
    selection: number,
  ): boolean {
    // Queued or redirected approaches never claim the turn. A child who
    // already changed cats between asking and this swat needs no invitation.
    this.chestnutTurn ??= selection === this.selection ? otherCat(cat.name) : 'done';
    this.rolling = true;
    cat.face(facing);
    const roll = () => {
      const { x, y, rotation } = this.nut;
      const direction = end.x < x ? -1 : 1;
      this.tweens.addCounter({
        from: 0,
        to: 1,
        duration: Math.max(330, travel * 2.5),
        ease: 'Quad.easeOut',
        onUpdate: (tween) => {
          const progress = tween.getValue() ?? 0;
          this.placeNut(x + (end.x - x) * progress, y + (end.y - y) * progress);
          if (!this.reducedMotion) {
            this.nut.setRotation(
              rotation + (direction * travel * progress) / (KITCHEN_LAYOUT.chestnut.width / 2),
            );
          }
        },
        onComplete: () => {
          this.placeNut(end.x, end.y);
          this.rolling = false;
          this.finished(cat.name);
          this.inviteOtherCat(cat.name);
        },
      });
    };
    // At an edge a cat hooks the nut back toward the floor as it retracts its paw.
    const retract = () => {
      cat.sitDown();
      if (pull) {
        roll();
      }
    };
    cat.hold('reach-under', 90, retract, pull ? undefined : roll);
    return true;
  }

  /** One quiet look from the other cat after the first roll, if the child has not taken its turn. */
  private inviteOtherCat(swatter: CatName): void {
    const name = this.chestnutTurn;
    if (!name || name === 'done') {
      return;
    }
    this.chestnutTurn = 'done';
    if (name === swatter || this.moving || this.armed) {
      return;
    }
    const cat = this.cats[name];
    if (!cat.lookAt(this.nut.x, false)) {
      cat.cheer();
    }
    gameSound.narratorInvites('chestnut-turn');
  }

  private placeNut(x: number, y: number): void {
    this.nut.setPosition(x, y).setDepth(chestnutDepth(y));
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
