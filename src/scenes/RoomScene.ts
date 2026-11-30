import Phaser from 'phaser';
import { CAT_NAMES, POSES, RIGS, ROOM_LAYOUT, type CatName, type LayerBounds } from '../game/art';
import type { Layout } from '../game/layout';
import { MAX_RENDER_SCALE } from '../game/layout';
import {
  canHeadbump,
  FIRST_ACTIVE_CAT,
  handsOnTurn,
  headbumpSpot,
  headContact,
  planTap,
  resolveTap,
  startPosition,
  walkArea,
  afterWalk,
  walkRoute,
  type BumpingCat,
  type CatMotion,
  type FrontProp,
  type Point,
  type TapAction,
  type TapResult,
} from '../game/play';
import { TAPPABLE_DRAWINGS, windowsill } from '../game/props';
import {
  backgroundEdges,
  edgeFill,
  LIGHT_NAME,
  sunnyPropFiles,
  sunnyProps,
  visibleArtRect,
  type EdgeFill,
} from '../game/room';
import type { EdgePaint } from '../game/art';
import { PerFrame } from '../game/frame';
import type { PartMasks } from '../game/mask';
import type { DrawnPart } from '../game/shape';
import { LAYOUT_KEY, readLayout } from '../game/responsive';
import { fitTextureScale, textureColumn, textureLimit } from '../game/texture';
import { catPartUrl, roomUrl } from './assets';
import { CatActor } from './CatActor';
import { RoomProps } from './RoomProps';
import { buildAtlas } from './atlas';
import { readPartMasks, readTextureMasks } from './masks';
import { catAtlasKey, catViewOf, partTextureKey } from './CatView';
import { SceneKey } from './keys';
import { gameSound } from '../sound/sound';

const LAYOUT_EVENT = `changedata-${LAYOUT_KEY}`;

/** What the tap rules need to know about a cat. */
function motion(cat: CatActor): CatMotion {
  return {
    position: cat.getPosition(),
    destination: cat.destination(),
    walking: cat.isWalking(),
    airborne: cat.isJumping(),
    onSill: cat.getPerch() === 'sill',
  };
}

/** The windowsill of the room (src/game/props.ts). */
const SILL = windowsill(ROOM_LAYOUT);

/** Each cat's walk area. */
const AREAS: Readonly<Record<CatName, ReturnType<typeof walkArea>>> = {
  naval: walkArea(ROOM_LAYOUT, 'naval', RIGS.naval),
  misia: walkArea(ROOM_LAYOUT, 'misia', RIGS.misia),
};

/** A cat as one side of a head bump. */
function bumping(cat: CatActor): BumpingCat {
  return { name: cat.name, rig: cat.rig, pose: cat.headbumpPose() };
}

/**
 * Texture pixels per art unit for the room SVGs on a device without a tight
 * texture limit. The camera never renders more than MAX_RENDER_SCALE device
 * pixels per design unit, and one art unit is one design unit, so rasterising
 * at that scale keeps the art sharp without wasting texture memory.
 */
const WANTED_TEXTURE_SCALE = MAX_RENDER_SCALE;

const Key = {
  background: 'room:bg',
  light: 'room:light',
  prop: (name: string) => `room:prop:${name}`,
  propAtlas: 'room:props',
} as const;

/** Every texture this scene loads or builds; all are released on shutdown. */
function roomTextureKeys(): string[] {
  return [
    Key.background,
    Key.light,
    Key.propAtlas,
    ...sunnyPropFiles().map(Key.prop),
    ...CAT_NAMES.flatMap((cat) => [
      catAtlasKey(cat),
      ...RIGS[cat].parts.map((part) => partTextureKey(cat, part.id)),
    ]),
  ];
}

/** Depths outside the props' z range (layout.json z values are 0–100). */
const Depth = {
  backgroundFill: -2,
  background: -1,
  light: 1000,
  lightFill: 1001,
} as const;

/** A full-scene layer (background or light) with its edge fill objects. */
interface SceneLayer {
  readonly key: string;
  readonly bounds: LayerBounds;
  readonly edges: { readonly top: EdgePaint; readonly bottom: EdgePaint };
  readonly depth: number;
  readonly fillDepth: number;
  /** Opaque layers may overlap their stretched columns; translucent ones may not. */
  readonly opaque: boolean;
  fill: Phaser.GameObjects.GameObject[];
}

/**
 * The room: background, props, light and both cats, composed from the art in
 * `art/` as `art/room/compose.py` composes the sunny scene. The scene works in
 * art coordinates; the camera shows the part of the art plane that the current
 * world covers, with the safe area mapped exactly onto the layout's safe area.
 */
export class RoomScene extends Phaser.Scene {
  private layers: SceneLayer[] = [];
  private cats: CatActor[] = [];
  /** The cat floor taps walk; set again on every entry (see create()). */
  private active: CatName = FIRST_ACTIVE_CAT;
  /**
   * Taps cats wait to carry out until the motion in their way has ended: the
   * other cat's walk or jump, or their own jump (one per cat, the latest tap
   * wins; see planTap in src/game/play.ts).
   */
  private waiting: Partial<Record<CatName, TapResult>> = {};
  /** Cats on their way to the windowsill: they jump up when their walk gets there. */
  private climbing = new Set<CatName>();
  /** Scene 1's props that answer taps; set in create(). */
  private props: RoomProps | undefined;
  /** Alpha masks of each cat's part textures for the tap rules; set in create(). */
  private masks: Record<CatName, PartMasks> = { naval: {}, misia: {} };
  /**
   * Both cats' visible parts as drawn in the frame on screen, read once per
   * rendered frame (src/game/frame.ts): every touch of a frame is judged
   * against what the player sees, even after an earlier touch changed it.
   */
  private readonly drawn = new PerFrame((): Record<CatName, readonly DrawnPart[]> => ({
    naval: catViewOf(this, 'naval').drawnParts(),
    misia: catViewOf(this, 'misia').drawnParts(),
  }));
  /** Longest texture side the renderer accepts (see src/game/texture.ts). */
  private maxTextureSide = 0;
  /** Texture pixels per art unit the room SVGs are rasterised at. */
  private textureScale = WANTED_TEXTURE_SCALE;

  constructor() {
    super(SceneKey.Room);
  }

  preload(): void {
    // The texture manager outlives the scene. Releasing this scene's textures
    // on shutdown lets the next entry load and build them afresh at the scale
    // computed for that entry, instead of meeting keys that are still taken
    // (or reusing pixels rasterised at another scale). Registered here, not in
    // create(), so a shutdown during loading also cleans up. Listeners run in
    // registration order, so the display list has destroyed this scene's game
    // objects before their textures go.
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.releaseTextures);

    const renderer = this.game.renderer;
    this.maxTextureSide = textureLimit(
      renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer ? renderer.getMaxTextureSize() : null,
    );
    // The full-scene layers are the largest textures; props are smaller.
    this.textureScale = fitTextureScale(WANTED_TEXTURE_SCALE, this.maxTextureSide, [
      ROOM_LAYOUT.background,
      ROOM_LAYOUT.light,
    ]);
    const scale = this.textureScale;
    this.load.svg(Key.background, roomUrl('bg/room-bg.svg'), { scale });
    this.load.svg(Key.light, roomUrl(`light/light-${LIGHT_NAME}.svg`), { scale });
    for (const name of sunnyPropFiles()) {
      this.load.svg(Key.prop(name), roomUrl(`props/${name}.svg`), { scale });
    }
    for (const cat of CAT_NAMES) {
      for (const part of RIGS[cat].parts) {
        this.load.image(partTextureKey(cat, part.id), catPartUrl(cat, part.image));
      }
    }
  }

  create(): void {
    const lightEdges = ROOM_LAYOUT.light.edge[LIGHT_NAME];
    if (!lightEdges) {
      throw new Error(`layout.json has no edges for the ${LIGHT_NAME} light`);
    }
    this.layers = [
      this.addLayer(Key.background, ROOM_LAYOUT.background, backgroundEdges(ROOM_LAYOUT), {
        depth: Depth.background,
        fillDepth: Depth.backgroundFill,
        opaque: true,
      }),
      this.addLayer(Key.light, ROOM_LAYOUT.light, lightEdges, {
        depth: Depth.light,
        fillDepth: Depth.lightFill,
        opaque: false,
      }),
    ];

    // Read the parts' alpha while the part images still exist: packing them
    // into the cats' atlases below removes them.
    this.masks = {
      naval: readPartMasks(this.textures, 'naval', RIGS.naval),
      misia: readPartMasks(this.textures, 'misia', RIGS.misia),
    };
    // The same for the drawings of the props that answer taps.
    const propMasks = readTextureMasks(
      this.textures,
      Object.fromEntries(TAPPABLE_DRAWINGS.map((name) => [name, Key.prop(name)])),
    );

    // A handful of atlases instead of dozens of small textures.
    buildAtlas(this.textures, Key.propAtlas, sunnyPropFiles().map(Key.prop), this.maxTextureSide);
    for (const cat of CAT_NAMES) {
      buildAtlas(
        this.textures,
        catAtlasKey(cat),
        RIGS[cat].parts.map((part) => partTextureKey(cat, part.id)),
        this.maxTextureSide,
      );
    }

    const fronts: FrontProp[] = [];
    const images = new Map<string, Phaser.GameObjects.Image>();
    for (const prop of sunnyProps(ROOM_LAYOUT)) {
      const image = this.add.image(prop.x, prop.y, Key.propAtlas, Key.prop(prop.name));
      image.setOrigin(0, 0).setScale(1 / this.textureScale);
      // z first; the draw order breaks ties as compose.py's stable sort does.
      image.setDepth(prop.z + prop.order / 1000);
      if (prop.front) {
        fronts.push({ z: prop.z, bottom: prop.y + image.displayHeight });
      }
      images.set(prop.name, image);
    }
    const image = (name: string): Phaser.GameObjects.Image => {
      const found = images.get(name);
      if (!found) {
        throw new Error(`the room has no ${name}`);
      }
      return found;
    };

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.props = new RoomProps(
      this,
      {
        yarn: image('yarn'),
        cup: image('cup'),
        box: image('box'),
        boxFront: image('box-front'),
        windowsill: image('windowsill'),
      },
      ROOM_LAYOUT,
      fronts,
      { key: Key.propAtlas, frame: Key.prop('cup-fallen') },
      propMasks,
      reducedMotion,
    );
    this.cats = CAT_NAMES.map(
      (name) =>
        new CatActor(
          this,
          name,
          RIGS[name],
          POSES[name],
          startPosition(name, RIGS[name]),
          ROOM_LAYOUT,
          fronts,
          reducedMotion,
        ),
    );

    // The scene object outlives a restart, so the play state starts afresh here.
    this.active = FIRST_ACTIVE_CAT;
    this.waiting = {};
    this.climbing = new Set();
    // New views: nothing of a previous entry may be handed out.
    this.drawn.frameDrawn();
    this.events.on(Phaser.Scenes.Events.RENDER, this.onRender);
    // Pointer down, not up: the cat answers the moment the finger lands.
    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.onTap);

    const layout = readLayout(this.registry);
    if (layout) {
      this.applyLayout(layout);
    }
    this.registry.events.on(LAYOUT_EVENT, this.onLayoutChange);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.registry.events.off(LAYOUT_EVENT, this.onLayoutChange);
      this.events.off(Phaser.Scenes.Events.RENDER, this.onRender);
      this.input.off(Phaser.Input.Events.POINTER_DOWN, this.onTap);
      for (const cat of this.cats) {
        cat.destroy();
      }
      this.props?.destroy();
      // A purr or yawn still waiting belongs to this room, not the next one.
      gameSound.roomLeft();
    });
  }

  private addLayer(
    key: string,
    bounds: LayerBounds,
    edges: SceneLayer['edges'],
    options: Pick<SceneLayer, 'depth' | 'fillDepth' | 'opaque'>,
  ): SceneLayer {
    const image = this.add.image(bounds.x, bounds.y, key);
    // Exactly the layer's bounds, even when a lowered texture scale rounds the
    // texture size, so the edge fill meets the layer without a seam.
    image.setOrigin(0, 0).setDisplaySize(bounds.width, bounds.height).setDepth(options.depth);
    return { key, bounds, edges, ...options, fill: [] };
  }

  /** Shutdown handler; an arrow function so `this` stays bound. */
  private readonly releaseTextures = (): void => {
    for (const key of roomTextureKeys()) {
      if (this.textures.exists(key)) {
        this.textures.remove(key);
      }
    }
  };

  /** Registry `changedata` handler; an arrow function so `this` stays bound. */
  private readonly onLayoutChange = (_parent: unknown, layout: Layout): void => {
    this.applyLayout(layout);
  };

  private applyLayout(layout: Layout): void {
    const camera = this.cameras.main;
    camera.setSize(layout.canvas.width, layout.canvas.height);
    camera.setZoom(layout.renderScale);
    const view = visibleArtRect(ROOM_LAYOUT, layout.world);
    camera.centerOn(view.x + view.width / 2, view.y + view.height / 2);

    for (const layer of this.layers) {
      this.drawEdgeFill(layer, edgeFill(layer.bounds, layer.edges, view, layer.opaque));
    }
  }

  /** Replaces a layer's edge fill with bands and stretched columns for this view. */
  private drawEdgeFill(layer: SceneLayer, fill: EdgeFill): void {
    for (const object of layer.fill) {
      object.destroy();
    }
    layer.fill = [];
    for (const band of fill.bands) {
      const rect = this.add.rectangle(
        band.x,
        band.y,
        band.width,
        band.height,
        band.color,
        band.alpha,
      );
      rect.setOrigin(0, 0).setDepth(layer.fillDepth);
      layer.fill.push(rect);
    }
    const texture = this.textures.get(layer.key);
    const source = texture.getSourceImage();
    for (const stretch of fill.stretches) {
      // A one-pixel-wide frame of the layer's texture, stretched sideways.
      const frameName = `column-${stretch.sourceX}`;
      if (!texture.has(frameName)) {
        texture.add(
          frameName,
          0,
          textureColumn(stretch.sourceX, this.textureScale, source.width),
          0,
          1,
          source.height,
        );
      }
      // The whole column spans the layer's height; rows outside the view
      // are simply off screen.
      const column = this.add.image(stretch.x, layer.bounds.y, layer.key, frameName);
      column
        .setOrigin(0, 0)
        .setScale(stretch.width, layer.bounds.height / source.height)
        .setDepth(layer.fillDepth);
      layer.fill.push(column);
    }
  }

  private actor(name: CatName): CatActor {
    const cat = this.cats.find((candidate) => candidate.name === name);
    if (!cat) {
      throw new Error(`no cat ${name}`);
    }
    return cat;
  }

  /** Scene render handler: the frame on screen has changed. */
  private readonly onRender = (): void => {
    this.drawn.frameDrawn();
  };

  private readonly onTap = (pointer: Phaser.Input.Pointer): void => {
    // Only a tap or its primary-click equivalent plays; touch reports button 0.
    if (pointer.button !== 0) {
      return;
    }
    // Every touch-down is a tap of its own, judged against the frame on
    // screen: a resting palm costs at most one stray tap when it lands and
    // never blocks later taps; of two fingers landing together the later one
    // wins, which is harmless in a game without failure.
    const point = { x: pointer.worldX, y: pointer.worldY };
    const drawn = this.drawn.get();
    const tap = resolveTap(
      point,
      this.cats.map((cat) => ({
        name: cat.name,
        position: cat.getPosition(),
        rig: cat.rig,
        depth: cat.depth(),
        // As drawn in the frame on screen, squash of a hop included.
        parts: drawn[cat.name],
        masks: this.masks[cat.name],
      })),
      this.props?.spots() ?? [],
    );
    const { active, action } = planTap(tap, this.active, this.motions(), AREAS, SILL);
    this.active = active;
    this.execute(action);
  };

  private motions(): Record<CatName, CatMotion> {
    return { naval: motion(this.actor('naval')), misia: motion(this.actor('misia')) };
  }

  /**
   * Carries out a planned tap. Returns whether the cat it concerns now does
   * something (walks, jumps or reacts), so a landing does not also settle it.
   */
  private execute(action: TapAction): boolean {
    switch (action.kind) {
      case 'react':
        if (action.whileWalking) {
          this.actor(action.cat).cheer();
        } else {
          this.actor(action.cat).react();
        }
        gameSound.catTapped(action.cat);
        return true;
      case 'walk':
        // A floor tap ends a way to the windowsill.
        this.climbing.delete(action.cat);
        return this.walk(this.actor(action.cat), action.target);
      case 'climb': {
        const cat = this.actor(action.cat);
        const here = cat.getPosition();
        if (
          Math.hypot(action.target.x - here.x, action.target.y - here.y) < 1 &&
          !cat.isWalking()
        ) {
          // Already below the window: straight up.
          this.climbing.delete(action.cat);
          this.jumpUp(cat);
          return true;
        }
        if (this.walk(cat, action.target)) {
          this.climbing.add(action.cat);
          return true;
        }
        return false;
      }
      case 'descend': {
        const cat = this.actor(action.cat);
        const after = action.after;
        cat.jumpTo(action.landing, 'floor', () => this.landed(cat, after));
        return true;
      }
      case 'prop':
        this.props?.tap(action.prop, action.point);
        return false;
      case 'wait': {
        // Heard: the waiting cat answers with its voice, as a tapped cat
        // does, and (on the ground) turns towards where the tap sends it; it
        // moves only when its turn comes.
        const cat = this.actor(action.cat);
        gameSound.catTapped(action.cat);
        this.waiting[action.cat] = action.tap;
        if (!cat.isJumping() && action.point.x !== cat.getPosition().x) {
          cat.face(action.point.x < cat.getPosition().x ? -1 : 1);
        }
        return false;
      }
      case 'none':
        return false;
    }
    return false;
  }

  /** Plans a remembered tap of `cat` again, now that its turn has come. */
  private replay(cat: CatActor, tap: TapResult): { action: TapAction; started: boolean } {
    const { action } = planTap(tap, cat.name, this.motions(), AREAS, SILL);
    return { action, started: this.execute(action) };
  }

  /** Hands the turn to the other cat's remembered tap, if it has one. */
  private release(cat: CatActor): void {
    const tap = this.waiting[cat.name];
    if (tap) {
      delete this.waiting[cat.name];
      this.replay(cat, tap);
    }
  }

  /** Jumps a cat standing below the window onto the windowsill. */
  private jumpUp(cat: CatActor): void {
    cat.jumpTo(SILL.seat, 'sill', () => this.landed(cat));
  }

  /**
   * A jump has ended. A tap the cat got while in the air comes first (it
   * replaces `after`, the floor tap a jump down was for); if the cat does not
   * go on with anything, the other cat's remembered tap gets its turn.
   * Returns whether the cat goes on with something.
   */
  private landed(cat: CatActor, after?: TapResult): boolean {
    const tap = this.waiting[cat.name] ?? after;
    delete this.waiting[cat.name];
    const replayed = tap ? this.replay(cat, tap) : undefined;
    // Only a walk or jump that really started keeps the turn; a reaction, an
    // empty route or a tap that came to nothing hands it on (handsOnTurn).
    const other = this.other(cat);
    if (other && handsOnTurn(replayed?.action, cat.isWalking() || cat.isJumping())) {
      this.release(other);
    }
    return replayed?.started ?? false;
  }

  private other(cat: CatActor): CatActor | undefined {
    return this.cats.find((candidate) => candidate !== cat);
  }

  /**
   * Walks a cat to an end point the spacing rule already approved, around the
   * other, standing cat if the straight way would pass through it (see
   * walkRoute), one leg after the other. A cat on the windowsill is out of
   * the way. Returns whether a walk started.
   */
  private walk(walker: CatActor, target: Point): boolean {
    const other = this.other(walker);
    if (!other) {
      return false;
    }
    const obstacles = other.getPerch() === 'sill' ? [] : [other.getPosition()];
    const route = walkRoute(walker.getPosition(), target, obstacles, AREAS[walker.name]);
    if (route.points.length === 0) {
      // Nowhere to go without coming too close: no walk at all (not even a
      // march on the spot). A resting cat turns towards the tap; a walking cat
      // keeps the walk it has, whose end releases a waiting cat as usual.
      if (!walker.isWalking() && target.x !== walker.getPosition().x) {
        walker.face(target.x < walker.getPosition().x ? -1 : 1);
      }
      return false;
    }
    this.walkLegs(walker, other, route.points, route.reached);
    return true;
  }

  private walkLegs(
    walker: CatActor,
    other: CatActor,
    [next, ...rest]: readonly Point[],
    reached: boolean,
  ): void {
    if (!next) {
      return;
    }
    walker.walkTo(next, () => {
      if (rest.length > 0) {
        this.walkLegs(walker, other, rest, reached);
        return true;
      }
      return this.arrived(walker, other, reached);
    });
  }

  /**
   * A walk has ended. A cat on its way to the windowsill that got there
   * jumps up (its turn goes on until it lands). Otherwise (see afterWalk in
   * src/game/play.ts): a tap the other cat was waiting with is carried out
   * now; else, if the walk reached its target, the walker may go on to a head
   * bump; a walk cut short just stops. Returns whether the walker goes on
   * with something.
   */
  private arrived(walker: CatActor, other: CatActor, reached: boolean): boolean {
    if (this.climbing.delete(walker.name) && reached) {
      this.jumpUp(walker);
      return true;
    }
    const next = afterWalk(reached, this.waiting[other.name] !== undefined);
    if (next === 'greet') {
      return this.approachForHeadbump(walker, other);
    }
    if (next === 'release') {
      this.release(other);
    }
    return false;
  }

  /**
   * At the end of a walk next to an idle cat: steps to where the heads touch
   * and starts the head bump. Returns false when there is no head bump.
   */
  private approachForHeadbump(walker: CatActor, other: CatActor): boolean {
    const here = walker.getPosition();
    const there = other.getPosition();
    if (!other.isIdle() || !canHeadbump(here, there)) {
      return false;
    }
    const spot = headbumpSpot(
      here,
      there,
      walkArea(ROOM_LAYOUT, walker.name, walker.rig),
      (walkerLeft, dy) =>
        walkerLeft
          ? headContact(bumping(walker), bumping(other), dy)
          : headContact(bumping(other), bumping(walker), dy),
    );
    if (!spot) {
      return false;
    }
    const towards = there.x >= spot.x ? 1 : -1;
    walker.walkTo(
      spot,
      () => {
        if (!other.isIdle() || this.waiting[other.name]) {
          // No second greeting: only hand over a waiting turn.
          return this.arrived(walker, other, false);
        }
        walker.headbump(towards);
        other.headbump(towards === 1 ? -1 : 1);
        gameSound.catsHeadbump(walker.name, other.name);
        return true;
      },
      towards,
    );
    return true;
  }
}
