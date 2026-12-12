import Phaser from 'phaser';
import { CAT_NAMES, POSES, RIGS, ROOM_LAYOUT, type CatName } from '../game/art';
import { doorHit } from '../game/kitchen';
import type { Layout } from '../game/layout';
import type { PartMasks } from '../game/mask';
import {
  ORCHARD_ART,
  ORCHARD_BACKGROUND,
  ORCHARD_DOOR,
  ORCHARD_EDGES,
  ORCHARD_FLOOR_TOP,
  ORCHARD_NIGHT_EDGES,
  orchardLogFloor,
  orchardLogSeat,
  orchardWalkArea,
} from '../game/orchard';
import { drawnHit, otherCat, resolveTap, walkRoute, walkTarget, type Point } from '../game/play';
import { insideRect } from '../game/props';
import { LAYOUT_KEY, readLayout } from '../game/responsive';
import { gameSound } from '../sound/sound';
import { CatActor } from './CatActor';
import { arriveThroughDoor, leaveThroughDoor, type DoorArrival } from './door-travel';
import { shareFrameTime } from './frame-time';
import { freezeWhileHidden } from './freeze';
import { SceneKey } from './keys';
import { OrchardProps } from './OrchardProps';
import { loadOptionalOrchardArt, orchardArtReady, orchardKey } from './orchard-art';
import { fitOutdoorCamera, OutdoorBackdrop } from './OutdoorBackdrop';
import { viewOf } from './RigView';

const LAYOUT_EVENT = `changedata-${LAYOUT_KEY}`;

type WalkOrder = { readonly kind: 'floor' | 'log'; readonly cat: CatName; readonly point: Point };

export class OrchardScene extends Phaser.Scene {
  private cats!: Readonly<Record<CatName, CatActor>>;
  private backdrop!: OutdoorBackdrop;
  private nightBackdrop: OutdoorBackdrop | undefined;
  private props!: OrchardProps;
  private arrival: DoorArrival | undefined;
  private night = false;
  private requestedNight = false;
  private artRequest: AbortController | undefined;
  private active: CatName = 'naval';
  private masks: Readonly<Record<CatName, PartMasks>> = { naval: {}, misia: {} };
  private crossing = false;
  private leaving = false;
  private moving: CatName | undefined;
  private queued: WalkOrder | undefined;

  constructor() {
    super(SceneKey.Orchard);
  }

  init(data?: DoorArrival): void {
    this.arrival = data;
  }

  create(): void {
    if (!orchardArtReady(this.textures)) {
      this.scene.stop();
      this.returnToGarden(this.arrival?.active ?? 'naval', this.arrival?.masks ?? this.masks);
      return;
    }

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.backdrop = new OutdoorBackdrop(
      this,
      ORCHARD_BACKGROUND,
      [orchardKey('background'), orchardKey('top'), orchardKey('bottom')],
      ORCHARD_EDGES,
      -2,
    );
    this.backdrop.root.setName('orchard-day-backdrop');
    this.nightBackdrop = undefined;
    this.attachNightBackdrop();
    this.props = new OrchardProps(this, reducedMotion);
    this.cats = {
      naval: this.makeCat('naval', reducedMotion),
      misia: this.makeCat('misia', reducedMotion),
    };

    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.onTap);
    this.events.on(Phaser.Scenes.Events.WAKE, this.onWake);
    this.registry.events.on(LAYOUT_EVENT, this.onLayoutChange);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off(Phaser.Input.Events.POINTER_DOWN, this.onTap);
      this.events.off(Phaser.Scenes.Events.WAKE, this.onWake);
      this.registry.events.off(LAYOUT_EVENT, this.onLayoutChange);
      this.artRequest?.abort();
      this.artRequest = undefined;
      for (const cat of Object.values(this.cats)) {
        cat.destroy();
      }
    });

    shareFrameTime(this);
    freezeWhileHidden(this);
    this.enter(this.arrival);
    this.prepareOptionalArt();
  }

  private makeCat(name: CatName, reducedMotion: boolean): CatActor {
    return new CatActor(
      this,
      name,
      RIGS[name],
      POSES[name],
      ORCHARD_DOOR.floor[name],
      ROOM_LAYOUT,
      [],
      reducedMotion,
      ORCHARD_FLOOR_TOP,
    );
  }

  private readonly onWake = (_scene: Phaser.Scenes.Systems, arrival?: DoorArrival): void => {
    this.enter(arrival);
    this.prepareOptionalArt();
  };

  private prepareOptionalArt(): void {
    if (!this.artRequest) {
      const request = new AbortController();
      this.artRequest = request;
      void loadOptionalOrchardArt(this, request, () => {
        const dayChanged = this.backdrop.attachArt();
        const nightChanged = this.attachNightBackdrop();
        this.props.attachArt();
        if (dayChanged || nightChanged) {
          this.applyLight();
        } else {
          this.props.setNight(this.night);
        }
      }).finally(() => {
        if (this.artRequest === request) {
          this.artRequest = undefined;
        }
      });
    }
  }

  private attachNightBackdrop(): boolean {
    if (this.nightBackdrop) {
      return this.nightBackdrop.attachArt();
    }
    if (!this.textures.exists(orchardKey('nightBackground'))) {
      return false;
    }
    this.nightBackdrop = new OutdoorBackdrop(
      this,
      ORCHARD_BACKGROUND,
      [orchardKey('nightBackground'), orchardKey('nightTop'), orchardKey('nightBottom')],
      ORCHARD_NIGHT_EDGES,
      -2,
    );
    this.nightBackdrop.root.setName('orchard-night-backdrop');
    return true;
  }

  private applyLight(): void {
    this.night = this.requestedNight && this.nightBackdrop !== undefined;
    this.backdrop.root.setVisible(!this.night);
    this.nightBackdrop?.root.setVisible(this.night);
    this.props.setNight(this.night);
    const layout = readLayout(this.registry);
    if (layout) {
      this.onLayoutChange(undefined, layout);
    }
  }

  private enter(arrival?: DoorArrival): void {
    this.active = arrival?.active ?? 'naval';
    this.masks = arrival?.masks ?? { naval: {}, misia: {} };
    this.requestedNight = arrival?.night === true;
    this.applyLight();
    this.crossing = true;
    this.leaving = false;
    this.moving = undefined;
    this.queued = undefined;
    for (const name of CAT_NAMES) {
      viewOf(this, name).setFocus(name === this.active);
    }
    arriveThroughDoor(this.cats, ORCHARD_DOOR, this.active, () => {
      this.crossing = false;
    });
  }

  private readonly onLayoutChange = (_parent: unknown, layout: Layout): void => {
    if (this.night && this.nightBackdrop) {
      this.nightBackdrop.fit(fitOutdoorCamera(this, layout, ORCHARD_NIGHT_EDGES.bottom.color));
    } else {
      this.backdrop.fit(fitOutdoorCamera(this, layout, ORCHARD_EDGES.bottom.color));
    }
  };

  private readonly onTap = (pointer: Phaser.Input.Pointer): void => {
    if (!this.sys.isActive() || this.crossing || pointer.button !== 0) {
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
    const painted = drawnHit(point, cats)?.result;
    if (painted?.kind === 'cat') {
      this.select(painted.cat);
      return;
    }
    if (doorHit(point, ORCHARD_ART.exit)) {
      this.leaving = true;
      this.queued = undefined;
      if (!this.moving || !this.cats[this.moving].isJumping()) {
        this.leave();
      }
      return;
    }
    const reacting = this.active;
    const toy = this.props.tap(point, (x) => {
      if (this.leaving) {
        return;
      }
      const cat = this.cats[reacting];
      if (this.moving !== reacting) {
        cat.face(x >= cat.getPosition().x ? 1 : -1);
      }
      cat.cheer();
      gameSound.treatDropped();
    });
    if (toy !== undefined) {
      for (const cat of Object.values(this.cats)) {
        if (this.moving !== cat.name) {
          cat.lookAt(toy, false);
        }
      }
      return;
    }
    if (this.textures.exists(orchardKey('log')) && insideRect(ORCHARD_ART.log, point)) {
      this.request({ kind: 'log', cat: this.active, point });
      return;
    }
    const padded = resolveTap(point, cats);
    if (padded.kind === 'cat') {
      this.select(padded.cat);
    } else if (point.y >= ORCHARD_FLOOR_TOP) {
      this.request({ kind: 'floor', cat: this.active, point });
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

  private request(order: WalkOrder): void {
    this.leaving = false;
    if (this.moving && (this.moving !== order.cat || this.cats[this.moving].isJumping())) {
      this.queued = order;
      return;
    }
    this.queued = undefined;
    this.start(order);
  }

  private start(order: WalkOrder): boolean {
    const cat = this.cats[order.cat];
    const from = cat.getPosition();
    const companion = this.cats[otherCat(cat.name)];
    const other = companion.getPerch() === 'floor' ? companion.getPosition() : undefined;
    if (cat.getPerch() === 'shelf') {
      this.moving = cat.name;
      cat.jumpTo(orchardLogFloor(cat.name, from.x, from, other), 'floor', () => {
        gameSound.jumpEnded(cat.name);
        if (order.kind === 'floor' && !this.leaving && !this.queued) {
          this.moving = undefined;
          return this.start(order);
        }
        return this.finish(cat.name);
      });
      return true;
    }

    const area = orchardWalkArea(cat.name);
    const obstacles = other ? [other] : [];
    if (order.kind === 'log') {
      const seat = orchardLogSeat(order.point.x, other ? undefined : companion.getPosition().x);
      const launch = orchardLogFloor(cat.name, seat.x, from, other);
      const route = walkRoute(from, launch, obstacles, area);
      if (!route.reached) {
        return false;
      }
      this.moving = cat.name;
      return this.walk(cat, route.points, () => {
        cat.jumpTo(seat, 'shelf', () => {
          gameSound.jumpEnded(cat.name);
          cat.face(seat.facing);
          return this.finish(cat.name);
        });
        return true;
      });
    }

    const target = walkTarget(order.point, from, other, area);
    const route = target && walkRoute(from, target, obstacles, area);
    if (!route || route.points.length === 0) {
      return false;
    }
    this.moving = cat.name;
    return this.walk(cat, route.points, () => this.finish(cat.name));
  }

  private walk(cat: CatActor, [point, ...rest]: readonly Point[], done: () => boolean): boolean {
    if (!point) {
      return done();
    }
    const from = cat.getPosition();
    if (Math.hypot(point.x - from.x, point.y - from.y) < 0.1) {
      cat.stopWalk();
      return this.walk(cat, rest, done);
    }
    cat.walkTo(point, () => this.walk(cat, rest, done));
    return true;
  }

  private finish(cat: CatName): boolean {
    this.moving = undefined;
    if (this.leaving) {
      this.leave();
      return true;
    }
    const queued = this.queued;
    this.queued = undefined;
    return queued !== undefined && this.start(queued) && this.moving === cat;
  }

  private leave(): void {
    this.moving = undefined;
    this.crossing = true;
    leaveThroughDoor(
      this.cats,
      ORCHARD_DOOR,
      this.active,
      orchardWalkArea,
      (cat, other) => orchardLogFloor(cat.name, cat.getPosition().x, cat.getPosition(), other),
      () => {
        gameSound.roomPaused('kitchen');
        gameSound.doorOpened();
        this.sys.sleep();
        this.returnToGarden(this.active, this.masks);
      },
    );
  }

  private returnToGarden(active: CatName, masks: Readonly<Record<CatName, PartMasks>>): void {
    const arrival: DoorArrival = { from: SceneKey.Orchard, active, masks };
    this.scene.run(SceneKey.Garden, arrival);
  }
}
