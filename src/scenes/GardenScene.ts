import Phaser from 'phaser';
import { CAT_NAMES, POSES, RIGS, ROOM_LAYOUT, type CatName } from '../game/art';
import {
  BUTTERFLY_VISITS,
  FLOWER_VISIT,
  GARDEN_ART,
  GARDEN_DOOR,
  GARDEN_FLOOR_TOP,
  GARDEN_LANTERN_GLASS,
  GARDEN_ORCHARD_DOOR,
  gardenBenchFloor,
  gardenBenchSeat,
  gardenButterflyPaw,
  gardenWalkArea,
} from '../game/garden';
import { doorHit } from '../game/kitchen';
import type { Layout } from '../game/layout';
import type { PartMasks } from '../game/mask';
import { drawnHit, otherCat, resolveTap, walkRoute, walkTarget, type Point } from '../game/play';
import { insideRect } from '../game/props';
import { LAYOUT_KEY, readLayout } from '../game/responsive';
import { gameSound } from '../sound/sound';
import { CatActor } from './CatActor';
import { arriveThroughDoor, leaveThroughDoor, type DoorArrival } from './door-travel';
import { shareFrameTime } from './frame-time';
import { freezeWhileHidden } from './freeze';
import { GardenView } from './GardenView';
import { WindupMouse } from './WindupMouse';
import { gardenArtReady, loadOptionalGardenArt } from './garden-art';
import { SceneKey } from './keys';
import { loadOrchardArt, orchardArtReady, removeOrchardArt } from './orchard-art';
import { viewOf } from './RigView';

const LAYOUT_EVENT = `changedata-${LAYOUT_KEY}`;
type GardenExit = typeof SceneKey.Kitchen | typeof SceneKey.Orchard;

type GardenOrder =
  | { readonly kind: 'floor' | 'bench'; readonly cat: CatName; readonly point: Point }
  | { readonly kind: 'butterfly'; readonly cat: CatName };

export class GardenScene extends Phaser.Scene {
  private cats!: Readonly<Record<CatName, CatActor>>;
  private art!: GardenView;
  private windupMouse!: WindupMouse;
  private arrival: DoorArrival | undefined;
  private masks: Readonly<Record<CatName, PartMasks>> = { naval: {}, misia: {} };
  private active: CatName = 'naval';
  private moving: CatName | undefined;
  private chasing = false;
  private queued: GardenOrder | undefined;
  private crossing = false;
  private leavingFor: GardenExit | undefined;
  private waitingForOrchard = false;
  private gardenArtRequest: AbortController | undefined;
  private orchardArtRequest: AbortController | undefined;
  private watering: 'idle' | 'armed' | 'pouring' = 'idle';
  private bloomed = false;
  private visit = 0;
  private hinted = false;
  private reducedMotion = false;

  constructor() {
    super(SceneKey.Garden);
  }

  init(data?: DoorArrival): void {
    this.arrival = data;
  }

  create(): void {
    if (!gardenArtReady(this.textures)) {
      const { active = 'naval', masks = this.masks } = this.arrival ?? {};
      this.scene.stop();
      this.scene.run(SceneKey.Kitchen, { from: SceneKey.Garden, active, masks });
      return;
    }
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.watering = 'idle';
    this.bloomed = false;
    this.visit = 0;
    this.hinted = false;
    this.art = new GardenView(this, this.reducedMotion);
    this.cats = { naval: this.makeCat('naval'), misia: this.makeCat('misia') };
    this.windupMouse = new WindupMouse(this, SceneKey.Garden, {
      cats: () => Object.values(this.cats),
      props: () => [GARDEN_ART.bench, GARDEN_ART.flower, GARDEN_ART.can],
      active: () => this.cats[this.active],
      reducedMotion: this.reducedMotion,
    });
    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.onTap);
    this.events.on(Phaser.Scenes.Events.WAKE, this.onWake);
    this.registry.events.on(LAYOUT_EVENT, this.onLayoutChange);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off(Phaser.Input.Events.POINTER_DOWN, this.onTap);
      this.events.off(Phaser.Scenes.Events.WAKE, this.onWake);
      this.registry.events.off(LAYOUT_EVENT, this.onLayoutChange);
      this.gardenArtRequest?.abort();
      this.gardenArtRequest = undefined;
      this.orchardArtRequest?.abort();
      this.orchardArtRequest = undefined;
      removeOrchardArt(this.textures);
      for (const cat of Object.values(this.cats)) {
        cat.destroy();
      }
    });
    const layout = readLayout(this.registry);
    if (layout) {
      this.art.fit(layout);
    }
    shareFrameTime(this);
    freezeWhileHidden(this);
    this.walkIn(this.arrival);
    this.prepareOptionalArt();
  }

  override update(_time: number, delta: number): void {
    if (this.waitingForOrchard && !this.orchardArtRequest) {
      this.waitingForOrchard = false;
      if (orchardArtReady(this.textures)) {
        this.requestExit(SceneKey.Orchard);
      }
    }
    this.art?.evening.update(delta);
    this.windupMouse?.sync(!this.crossing && !this.leavingFor);
  }

  private makeCat(name: CatName): CatActor {
    return new CatActor(
      this,
      name,
      RIGS[name],
      POSES[name],
      GARDEN_DOOR.floor[name],
      ROOM_LAYOUT,
      [],
      this.reducedMotion,
      GARDEN_FLOOR_TOP,
    );
  }

  private readonly onWake = (_scene: Phaser.Scenes.Systems, arrival?: DoorArrival): void => {
    this.walkIn(arrival);
    this.prepareOptionalArt();
  };

  private prepareOptionalArt(): void {
    if (!this.gardenArtRequest) {
      const request = new AbortController();
      this.gardenArtRequest = request;
      void loadOptionalGardenArt(this, request, () => {
        this.art.attachArt();
        if (this.bloomed && !this.art.hasButterfly()) {
          this.art.flyButterfly(FLOWER_VISIT, 38);
        }
      }).finally(() => {
        if (this.gardenArtRequest === request) {
          this.gardenArtRequest = undefined;
        }
      });
    }
  }

  private walkIn(arrival?: DoorArrival): void {
    this.active = arrival?.active ?? 'naval';
    this.masks = arrival?.masks ?? { naval: {}, misia: {} };
    this.crossing = true;
    this.leavingFor = undefined;
    this.waitingForOrchard = false;
    this.moving = undefined;
    this.chasing = false;
    this.queued = undefined;
    for (const name of CAT_NAMES) {
      viewOf(this, name).setFocus(name === this.active);
    }
    const door = arrival?.from === SceneKey.Orchard ? GARDEN_ORCHARD_DOOR : GARDEN_DOOR;
    arriveThroughDoor(this.cats, door, this.active, () => {
      this.crossing = false;
      if (!this.hinted && !this.bloomed) {
        this.hinted = true;
        this.time.delayedCall(2800, () => {
          if (
            !this.crossing &&
            !this.leavingFor &&
            !this.bloomed &&
            this.watering === 'idle' &&
            !this.art.evening.night
          ) {
            this.art.hintAtCan();
            this.lookAt(GARDEN_ART.can.x);
          }
        });
        this.time.delayedCall(5500, () => {
          if (!this.crossing && !this.leavingFor && this.art.evening.hint()) {
            this.lookAt(GARDEN_LANTERN_GLASS.x);
          }
        });
      }
    });
  }

  private readonly onLayoutChange = (_parent: unknown, layout: Layout): void => {
    this.art.fit(layout);
  };

  private readonly onTap = (pointer: Phaser.Input.Pointer): void => {
    if (!this.sys.isActive() || this.crossing || pointer.button !== 0) {
      return;
    }
    const point = { x: pointer.worldX, y: pointer.worldY };
    const insideGate = this.art.hasOrchardGate && insideRect(GARDEN_ART.orchardGate.hit, point);
    const canInFront = insideGate && this.art.canPaintedAt(point);
    const orchardGate = insideGate && !canInFront;
    if (!orchardGate) {
      this.waitingForOrchard = false;
    }
    const wasNight = this.art.evening.night;
    const evening = this.art.evening.tap(point);
    if (evening) {
      if (!wasNight && this.art.evening.night) {
        this.endChaseAtDusk();
      }
      const cat = this.cats[this.active];
      if (this.moving === cat.name || !cat.lookAt(evening.x, false)) {
        cat.cheer();
      }
      this.lookAt(evening.x);
      return;
    }
    const cats = Object.values(this.cats).map((cat) => ({
      name: cat.name,
      position: cat.getPosition(),
      depth: cat.depth(),
      rig: cat.rig,
      parts: viewOf(this, cat.name).drawnParts(),
      masks: this.masks[cat.name],
    }));
    const flower = insideRect(GARDEN_ART.flower, point);
    const armedFlower = flower && this.watering === 'armed';
    // The cats are drawn in front of the butterfly even at its low landing spots.
    const painted = drawnHit(point, cats)?.result;
    if (painted?.kind === 'cat') {
      this.waitingForOrchard = false;
      this.select(painted.cat);
      return;
    }
    if (armedFlower) {
      this.tapFlower();
      return;
    }
    const butterfly = this.art.butterflyAt();
    if (butterfly && near(point, butterfly, 48)) {
      this.waitingForOrchard = false;
      this.request({ kind: 'butterfly', cat: this.active });
      return;
    }
    if (canInFront) {
      this.tapCan();
      return;
    }
    if (doorHit(point, GARDEN_ART.exit)) {
      this.requestExit(SceneKey.Kitchen);
      return;
    }
    if (orchardGate) {
      if (this.orchardArtRequest || !orchardArtReady(this.textures)) {
        this.leavingFor = undefined;
        this.waitingForOrchard = true;
        if (!this.orchardArtRequest) {
          const request = new AbortController();
          this.orchardArtRequest = request;
          void loadOrchardArt(this, request).finally(() => {
            if (this.orchardArtRequest === request) {
              this.orchardArtRequest = undefined;
            }
          });
        }
      } else {
        this.requestExit(SceneKey.Orchard);
      }
      return;
    }
    const chime = this.art.tapChime(point);
    if (chime) {
      gameSound.gardenChime(chime);
      this.art.hopBird();
      this.lookAt(point.x);
      return;
    }
    const bird = this.art.birdAt();
    if (butterfly && near(point, butterfly, 78)) {
      this.request({ kind: 'butterfly', cat: this.active });
    } else if (bird && near(point, { x: bird.x, y: bird.y - 22 }, 65)) {
      this.art.hopBird();
      this.lookAt(bird.x);
    } else if (flower) {
      this.tapFlower();
    } else if (insideRect(GARDEN_ART.can, point)) {
      this.tapCan();
    } else if (insideRect(GARDEN_ART.bench, point)) {
      this.request({ kind: 'bench', cat: this.active, point });
    } else {
      const padded = resolveTap(point, cats);
      if (padded.kind === 'cat') {
        this.select(padded.cat);
      } else if (!this.windupMouse.tap(point) && point.y >= GARDEN_FLOOR_TOP) {
        this.request({ kind: 'floor', cat: this.active, point });
      }
    }
  };

  private select(name: CatName): void {
    viewOf(this, this.active).setFocus(false);
    this.active = name;
    viewOf(this, name).setFocus(true);
    const cat = this.cats[name];
    gameSound.catTapped(name);
    if (this.moving === name) {
      cat.cheer();
    } else {
      cat.react();
    }
  }

  private tapCan(): void {
    if (this.watering === 'pouring') {
      return;
    }
    this.watering = 'armed';
    this.art.canReady(true);
    this.lookAt(FLOWER_VISIT.x);
  }

  private tapFlower(): void {
    if (this.watering === 'idle') {
      this.art.hintAtCan();
      this.lookAt(GARDEN_ART.can.x);
    } else if (this.watering === 'armed') {
      this.watering = 'pouring';
      this.art.water(
        () => {
          this.bloomed = true;
          if (!this.art.hasButterfly()) {
            this.art.flyButterfly(FLOWER_VISIT, 38);
          }
          this.lookAt(FLOWER_VISIT.x);
        },
        () => {
          this.watering = 'idle';
        },
      );
    }
  }

  private lookAt(x: number): void {
    const companion = this.cats[otherCat(this.active)];
    if (this.moving !== companion.name) {
      companion.lookAt(x, false);
    }
  }

  private request(order: GardenOrder): void {
    this.leavingFor = undefined;
    this.waitingForOrchard = false;
    if (this.moving && (this.moving !== order.cat || !this.cats[order.cat].isWalking())) {
      this.queued = order;
      return;
    }
    this.queued = undefined;
    this.start(order);
  }

  private start(order: GardenOrder): boolean {
    const cat = this.cats[order.cat];
    const from = cat.getPosition();
    const companion = this.cats[otherCat(cat.name)];
    const other = companion.getPerch() === 'floor' ? companion.getPosition() : undefined;
    if (order.kind === 'bench') {
      if (cat.getPerch() === 'shelf') {
        cat.cheer();
        return false;
      }
      const seat = gardenBenchSeat(order.point.x, other ? undefined : companion.getPosition().x);
      const launch = gardenBenchFloor(cat.name, seat.x, from, other);
      const route = walkRoute(from, launch, other ? [other] : [], gardenWalkArea(cat.name));
      if (!route.reached) {
        return false;
      }
      this.chasing = false;
      this.moving = cat.name;
      return this.walk(cat, route.points, () => {
        cat.jumpTo({ x: seat.x, y: seat.y }, 'shelf', () => {
          gameSound.jumpEnded(cat.name);
          cat.face(seat.facing);
          return this.finish(cat.name);
        });
        return true;
      });
    }
    if (cat.getPerch() === 'shelf') {
      this.moving = cat.name;
      const chase = order.kind === 'butterfly';
      this.chasing = chase;
      cat.jumpTo(gardenBenchFloor(cat.name, from.x, from, other), 'floor', () => {
        gameSound.jumpEnded(cat.name);
        if (this.leavingFor || this.queued || (chase && !this.chasing)) {
          return this.finish(cat.name);
        }
        this.moving = undefined;
        this.chasing = false;
        return this.start(order);
      });
      return true;
    }
    if (order.kind === 'butterfly') {
      return this.chase(cat, from, other);
    }
    const area = gardenWalkArea(cat.name);
    const to = walkTarget(order.point, from, other, area);
    const route = to ? walkRoute(from, to, other ? [other] : [], area) : undefined;
    if (!route?.points.length) {
      return false;
    }
    this.chasing = false;
    this.moving = cat.name;
    return this.walk(cat, route.points, () => this.finish(cat.name));
  }

  private walk(
    cat: CatActor,
    [point, ...rest]: readonly Point[],
    done: () => boolean,
    chase = false,
  ): boolean {
    if (!point) {
      return done();
    }
    if (near(point, cat.getPosition(), 0.1)) {
      cat.stopWalk();
      return this.walk(cat, rest, done, chase);
    }
    const next = () => this.walk(cat, rest, done, chase);
    if (chase && !this.reducedMotion) {
      cat.runTo(point, next);
    } else {
      cat.walkTo(point, next);
    }
    return true;
  }

  private chase(cat: CatActor, from: Point, other?: Point): boolean {
    const butterfly = this.art.butterflyAt();
    const plan = butterfly && gardenButterflyPaw(cat.name, from, other, this.visit);
    if (!butterfly || !plan) {
      return false;
    }
    this.moving = cat.name;
    this.chasing = true;
    cat.stopWalk();
    const run = () => {
      if (this.leavingFor || !this.chasing || this.moving !== cat.name) {
        return false;
      }
      return this.walk(cat, plan.points, () => this.paw(cat, plan.facing, plan.index), true);
    };
    if (near(butterfly, plan.spot, 1)) {
      return run();
    }
    this.art.flyButterfly(plan.spot, 54, run);
    return true;
  }

  private paw(cat: CatActor, facing: 1 | -1, index: number): boolean {
    cat.face(facing);
    cat.hold(
      'reach-under',
      120,
      () => {
        cat.sitDown();
        this.finish(cat.name);
      },
      () => {
        gameSound.sunCaught();
        this.visit = (index + 1) % BUTTERFLY_VISITS.length;
        const next = BUTTERFLY_VISITS[this.visit];
        if (next) {
          this.art.flyButterfly(next, 135);
        }
      },
    );
    return true;
  }

  private finish(cat: CatName): boolean {
    this.moving = undefined;
    this.chasing = false;
    if (this.leavingFor) {
      this.leave(this.leavingFor);
      return true;
    }
    const queued = this.queued;
    this.queued = undefined;
    return queued !== undefined && this.start(queued) && this.moving === cat;
  }

  private endChaseAtDusk(): void {
    if (this.queued?.kind === 'butterfly') {
      this.queued = undefined;
    }
    if (this.chasing && this.moving) {
      const cat = this.cats[this.moving];
      this.chasing = false;
      this.art.stopButterflyFlight();
      if (!cat.isJumping()) {
        cat.sitDown();
        this.finish(cat.name);
      }
    }
  }

  private requestExit(destination: GardenExit): void {
    this.leavingFor = destination;
    this.queued = undefined;
    if (!this.moving || !this.cats[this.moving].isJumping()) {
      this.leave(destination);
    }
  }

  private leave(destination: GardenExit): void {
    if (this.crossing) {
      return;
    }
    this.crossing = true;
    // Both cats now belong to the doorway. A held paw must not settle or complete
    // a chase while its cat is waiting for the companion to cross first.
    if (this.chasing && this.moving) {
      this.cats[this.moving].sitDown();
    }
    this.moving = undefined;
    this.chasing = false;
    if (destination === SceneKey.Kitchen && this.watering === 'armed') {
      this.watering = 'idle';
      this.art.canReady(false);
    }
    leaveThroughDoor(
      this.cats,
      destination === SceneKey.Orchard ? GARDEN_ORCHARD_DOOR : GARDEN_DOOR,
      this.active,
      gardenWalkArea,
      (cat, other) => gardenBenchFloor(cat.name, cat.getPosition().x, cat.getPosition(), other),
      () => {
        gameSound.roomPaused('kitchen');
        gameSound.doorOpened();
        const arrival: DoorArrival = {
          from: SceneKey.Garden,
          active: this.active,
          masks: this.masks,
          ...(destination === SceneKey.Orchard ? { night: this.art.evening.night } : {}),
        };
        this.sys.sleep();
        this.scene.run(destination, arrival);
      },
    );
  }
}

function near(a: Point, b: Point, radius: number): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= radius;
}
