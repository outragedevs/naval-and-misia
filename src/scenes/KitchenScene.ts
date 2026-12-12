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
  KITCHEN_GARDEN_DOOR,
  KITCHEN_LAYOUT,
  kitchenCounterFloor,
  kitchenCounterSeat,
  kitchenWalkArea,
  planChestnutSwat,
  type ChestnutSwat,
} from '../game/kitchen';
import type { Layout } from '../game/layout';
import { maskPainted, type AlphaMask, type PartMasks } from '../game/mask';
import {
  drawnHit,
  FIRST_ACTIVE_CAT,
  otherCat,
  resolveTap,
  walkRoute,
  walkTarget,
  type Point,
} from '../game/play';
import { insideRect } from '../game/props';
import { LAYOUT_KEY, readLayout } from '../game/responsive';
import { edgeFill, parseColor, visibleArtRect } from '../game/room';
import { gameSound } from '../sound/sound';
import { CatActor } from './CatActor';
import { WindupMouse } from './WindupMouse';
import {
  arriveThroughDoor,
  leaveThroughDoor,
  type DoorArrival,
  type DoorwayPath,
} from './door-travel';
import { shareFrameTime } from './frame-time';
import { freezeWhileHidden } from './freeze';
import { gardenArtReady, loadGardenArt, removeGardenArt } from './garden-art';
import { SceneKey } from './keys';
import { kitchenKey, retryKitchenDecorations } from './kitchen-art';
import { KitchenBubbles } from './KitchenBubbles';
import { readTextureMasks } from './masks';
import { viewOf } from './RigView';

const LAYOUT_EVENT = `changedata-${LAYOUT_KEY}`;
const [canvasWidth, canvasHeight] = KITCHEN_LAYOUT.canvas;
if (canvasWidth === undefined || canvasHeight === undefined) {
  throw new Error('Incomplete kitchen art geometry');
}
const BACKGROUND = {
  x: 0,
  y: 0,
  width: canvasWidth,
  height: canvasHeight,
  side_margin: KITCHEN_LAYOUT.background.sideMargin,
};
const EDGES = {
  top: { color: KITCHEN_LAYOUT.background.top, opacity: 1 },
  bottom: { color: KITCHEN_LAYOUT.background.bottom, opacity: 1 },
};

const TO_LIVING: DoorwayPath = {
  threshold: {
    x: KITCHEN_LAYOUT.kitchenDoor.threshold[0] ?? 545,
    y: KITCHEN_LAYOUT.kitchenDoor.threshold[1] ?? 608,
  },
  floor: { naval: { x: 668, y: 796 }, misia: { x: 838, y: 675 } },
};
const TO_GARDEN: DoorwayPath = {
  threshold: { x: 1552, y: 602 },
  floor: { naval: { x: 1275, y: 785 }, misia: { x: 1495, y: 672 } },
};
type KitchenExit = typeof SceneKey.Room | typeof SceneKey.Garden;
type BackgroundLayer = 'top' | 'background' | 'bottom';

type KitchenOrder =
  | { readonly kind: 'floor'; readonly cat: CatName; readonly point: Point }
  | { readonly kind: 'counter'; readonly cat: CatName; readonly point: Point }
  | { readonly kind: 'chestnut'; readonly cat: CatName; readonly selection: number };

/** The kitchen keeps its toy between visits. Both cats arrive together through the door. */
export class KitchenScene extends Phaser.Scene {
  private cats!: Record<CatName, CatActor>;
  private bubbles!: KitchenBubbles;
  private windupMouse!: WindupMouse;
  private nut!: Phaser.GameObjects.Image;
  private nutMask: AlphaMask | undefined;
  private edges: Phaser.GameObjects.Image[] = [];
  private edgePaint!: Phaser.GameObjects.Graphics;
  private backgroundKeys: BackgroundLayer[] = [];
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
  private arrival: DoorArrival | undefined;
  private leavingFor: KitchenExit | undefined;
  private exitRequests = 0;
  private crossing = false;
  private gardenDoorReady = false;
  private waitingForGarden = false;
  private gardenArtRequest: AbortController | undefined;

  constructor() {
    super(SceneKey.Kitchen);
  }

  init(data: DoorArrival | undefined): void {
    this.arrival = data?.from ? data : undefined;
    this.masks = data?.masks ?? { naval: {}, misia: {} };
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
    this.leavingFor = undefined;
    this.crossing = false;
    this.waitingForGarden = false;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.edgePaint = this.add.graphics().setDepth(-2);
    this.backgroundKeys = [];
    for (const key of ['top', 'background', 'bottom'] as const) {
      this.addBackground(key);
    }
    const door = KITCHEN_LAYOUT.kitchenDoor;
    this.add
      .image(door.x, door.y, kitchenKey('exit'))
      .setOrigin(0, 0)
      .setDisplaySize(door.width, door.height)
      .setDepth(KITCHEN_DOOR_DEPTH);

    this.gardenDoorReady = false;
    this.addGardenDoor();

    this.cats = { naval: this.seatCat('naval'), misia: this.seatCat('misia') };
    this.bubbles = new KitchenBubbles(this, this.reducedMotion, (x) => this.watchBubbles(x));
    const { x, y } = CHESTNUT_START;
    const { width: nutWidth, height: nutHeight } = KITCHEN_LAYOUT.chestnut;
    this.nut = this.add
      .image(x, y, kitchenKey('chestnut'))
      .setDisplaySize(nutWidth, nutHeight)
      .setDepth(chestnutDepth(y))
      .setName('chestnut');
    this.nutMask = readTextureMasks(this.textures, { chestnut: kitchenKey('chestnut') }).chestnut;
    this.windupMouse = new WindupMouse(this, SceneKey.Kitchen, {
      cats: () => Object.values(this.cats),
      props: () => [this.nut.getBounds()],
      active: () => this.cats[this.active ?? this.arrival?.active ?? FIRST_ACTIVE_CAT],
      reducedMotion: this.reducedMotion,
    });

    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.onTap);
    this.registry.events.on(LAYOUT_EVENT, this.onLayoutChange);
    this.textures.on(Phaser.Textures.Events.ADD, this.onArtAdded);
    this.events.on(Phaser.Scenes.Events.WAKE, this.reenter);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off(Phaser.Input.Events.POINTER_DOWN, this.onTap);
      this.registry.events.off(LAYOUT_EVENT, this.onLayoutChange);
      this.textures.off(Phaser.Textures.Events.ADD, this.onArtAdded);
      this.events.off(Phaser.Scenes.Events.WAKE, this.reenter);
      this.bubbles.clear();
      this.gardenArtRequest?.abort();
      this.gardenArtRequest = undefined;
      removeGardenArt(this.textures);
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
    if (this.arrival) {
      this.walkIn(this.arrival, this.arrival.selected === true);
    } else {
      this.bubbles.invite();
    }
  }

  private addBackground(key: BackgroundLayer): void {
    if (this.backgroundKeys.includes(key) || !this.textures.exists(kitchenKey(key))) {
      return;
    }
    this.backgroundKeys.push(key);
    const { x, y, width, height } = this.backgroundBounds(key);
    this.add
      .image(x, y, kitchenKey(key))
      .setOrigin(0, 0)
      .setDisplaySize(width, height)
      .setDepth(-1);
  }

  private addGardenDoor(): void {
    const key = kitchenKey('gardenEntry');
    if (this.gardenDoorReady || !this.textures.exists(key)) {
      return;
    }
    const { x, y, width, height } = KITCHEN_GARDEN_DOOR;
    this.add
      .image(x, y, key)
      .setOrigin(0, 0)
      .setDisplaySize(width, height)
      .setDepth(KITCHEN_DOOR_DEPTH);
    this.gardenDoorReady = true;
  }

  private readonly onArtAdded = (key: string): void => {
    if (key === kitchenKey('top') || key === kitchenKey('bottom')) {
      this.addBackground(key === kitchenKey('top') ? 'top' : 'bottom');
      const layout = readLayout(this.registry);
      if (layout) {
        this.onLayoutChange(undefined, layout);
      }
    } else if (key === kitchenKey('gardenEntry')) {
      this.addGardenDoor();
    } else if (key === kitchenKey('faucet') || key === kitchenKey('faucetStream')) {
      this.bubbles.attachArt();
      if ((this.sys.isActive() || this.sys.isPaused()) && !this.crossing && !this.leavingFor) {
        this.bubbles.invite();
      }
    }
  };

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

  private readonly reenter = (_scene: Phaser.Scenes.Systems, arrival?: DoorArrival): void => {
    if (arrival) {
      this.walkIn(arrival, true);
    }
  };

  private walkIn(arrival: DoorArrival, chooseCat: boolean): void {
    retryKitchenDecorations(this.textures);
    this.arrival = arrival;
    this.active = chooseCat ? arrival.active : undefined;
    this.armed = undefined;
    this.hinted = undefined;
    this.crossing = true;
    arriveThroughDoor(
      this.cats,
      arrival.from === SceneKey.Garden ? TO_GARDEN : TO_LIVING,
      arrival.active,
      () => {
        this.crossing = false;
        if (this.active) {
          viewOf(this, this.active).setFocus(true);
        }
        this.bubbles.invite();
      },
    );
  }

  override update(): void {
    if (this.waitingForGarden && !this.gardenArtRequest) {
      this.waitingForGarden = false;
      if (gardenArtReady(this.textures)) {
        this.requestExit(SceneKey.Garden);
      } else {
        this.windupMouse.gardenUnavailable();
      }
    }
    this.windupMouse.sync(!this.crossing && !this.leavingFor);
    const destination = this.leavingFor;
    if (
      !destination ||
      this.crossing ||
      this.rolling ||
      Object.values(this.cats).some((cat) => cat.isJumping())
    ) {
      return;
    }
    this.crossing = true;
    this.moving = undefined;
    this.clearing = false;
    if (this.active) {
      viewOf(this, this.active).setFocus(false);
    }
    this.armed = undefined;
    const active = this.active ?? this.arrival?.active ?? FIRST_ACTIVE_CAT;
    const path = destination === SceneKey.Room ? TO_LIVING : TO_GARDEN;
    leaveThroughDoor(
      this.cats,
      path,
      active,
      kitchenWalkArea,
      (cat, other) =>
        kitchenCounterFloor(cat.name, cat.getPosition().x, cat.getPosition(), other) ??
        path.floor[cat.name],
      () => {
        this.leavingFor = undefined;
        gameSound.roomPaused(destination === SceneKey.Room ? 'living' : 'kitchen');
        this.sys.sleep();
        this.scene.run(destination, {
          from: SceneKey.Kitchen,
          active,
          masks: this.masks,
        } satisfies DoorArrival);
      },
    );
  }

  private requestExit(destination: KitchenExit): void {
    if (this.leavingFor === destination) {
      return;
    }
    this.leavingFor = destination;
    this.exitRequests += 1;
    this.queued = undefined;
    this.bubbles.clear();
    gameSound.narratorInvitationEnded('chestnut-invite');
    gameSound.narratorInvitationEnded('chestnut-turn');
    gameSound.doorOpened();
  }

  private readonly onTap = (pointer: Phaser.Input.Pointer): void => {
    if (!this.sys.isActive() || pointer.button !== 0 || this.crossing) {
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
    const exit = doorHit(point, KITCHEN_LAYOUT.kitchenDoor)
      ? SceneKey.Room
      : this.gardenDoorReady && doorHit(point, KITCHEN_GARDEN_DOOR)
        ? SceneKey.Garden
        : undefined;
    if (exit && !onNut && !nearSwat && !painted) {
      if (exit === SceneKey.Garden && (this.gardenArtRequest || !gardenArtReady(this.textures))) {
        this.leavingFor = undefined;
        this.waitingForGarden = true;
        if (!this.gardenArtRequest) {
          const request = new AbortController();
          this.gardenArtRequest = request;
          void loadGardenArt(this, request).finally(() => {
            if (this.gardenArtRequest === request) {
              this.gardenArtRequest = undefined;
            }
          });
        }
      } else {
        this.waitingForGarden = false;
        this.requestExit(exit);
      }
      return;
    }
    // A later tap can lead the cats elsewhere while the garden drawing is still on its way.
    this.waitingForGarden = false;
    if (!painted && !onNut && this.bubbles.tap(point)) {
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
    } else if (
      !painted &&
      !this.windupMouse.tap(point) &&
      this.active &&
      point.y >= KITCHEN_FLOOR_EDGE
    ) {
      gameSound.narratorInvitationEnded('chestnut-turn');
      this.request({ kind: 'floor', cat: this.active, point });
    }
  };

  private watchBubbles(x: number): void {
    const cat = this.cats[this.active ?? this.arrival?.active ?? FIRST_ACTIVE_CAT];
    if (this.moving === cat.name || !cat.lookAt(x, false)) {
      cat.cheer();
    }
  }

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
    this.leavingFor = undefined;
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
    const exitRequests = this.exitRequests;
    cat.jumpTo(landing, 'floor', () => {
      gameSound.jumpEnded(cat.name);
      // An exit tap discarded the walk that originally sent this cat down.
      if (this.exitRequests !== exitRequests || this.queued?.cat === cat.name) {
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
    if (name === swatter || this.moving || this.armed || this.leavingFor) {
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

  private backgroundBounds(key: BackgroundLayer) {
    const y = key === 'top' ? -BACKGROUND.height : key === 'bottom' ? BACKGROUND.height : 0;
    return { ...BACKGROUND, y };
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
    const top = this.backgroundKeys.includes('top') ? -BACKGROUND.height : 0;
    const bottom = this.backgroundKeys.includes('bottom')
      ? 2 * BACKGROUND.height
      : BACKGROUND.height;
    const fill = edgeFill({ ...BACKGROUND, y: top, height: bottom - top }, EDGES, view);
    for (const band of fill.bands) {
      this.edgePaint
        .fillStyle(band.color, band.alpha)
        .fillRect(band.x, band.y, band.width, band.height);
    }
    camera.setBackgroundColor(parseColor(EDGES.bottom.color));
    this.edges = this.backgroundKeys.flatMap((layer) => {
      const key = kitchenKey(layer);
      const texture = this.textures.get(key);
      const source = texture.getSourceImage();
      const bounds = this.backgroundBounds(layer);
      return edgeFill(bounds, EDGES, view).stretches.map((strip) => {
        const frame = `column-${strip.sourceX}`;
        if (!texture.has(frame)) {
          texture.add(
            frame,
            0,
            Math.floor((strip.sourceX * source.width) / bounds.width),
            0,
            1,
            source.height,
          );
        }
        return this.add
          .image(strip.x, bounds.y, key, frame)
          .setOrigin(0, 0)
          .setDisplaySize(strip.width, bounds.height)
          .setDepth(-2);
      });
    });
  };
}
