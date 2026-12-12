import Phaser from 'phaser';
import {
  CAT_NAMES,
  HELENKA_POSES,
  HELENKA_RIG,
  POSES,
  RIGS,
  rigOf,
  ROOM_LAYOUT,
  type CatName,
  type CharacterName,
  type LayerBounds,
} from '../game/art';
import type { Layout } from '../game/layout';
import { MAX_RENDER_SCALE } from '../game/layout';
import {
  doorHit,
  KITCHEN_DOOR_DEPTH,
  KITCHEN_ENABLED,
  KITCHEN_LAYOUT,
  KITCHEN_PREVIEW,
} from '../game/kitchen';
import {
  canHeadbump,
  catBodyBox,
  catReach,
  drawnHit,
  FIRST_ACTIVE_CAT,
  handsOnTurn,
  headbumpSpot,
  headContact,
  MIN_CAT_GAP,
  offFloor,
  planTap,
  resolveTap,
  startPosition,
  tooClose,
  walkArea,
  afterWalk,
  walkRoute,
  walkTarget,
  drawDepth,
  otherCat as otherName,
  type BumpingCat,
  type CatMotion,
  type FrontProp,
  type Perch,
  type Point,
  type ArtSpot,
  type TapAction,
  type Tap,
  type TapResult,
  type TapPlan,
} from '../game/play';
import {
  asideRect,
  boxTopSeat,
  frontFurniture,
  FRONT_FURNITURE,
  frontProps,
  HIT_DRAWINGS,
  overlaps,
  propRect,
  shelfFloor,
  shelfSeat,
  windowsill,
  yarnCentre,
  yarnStart,
  type DresserStaging,
} from '../game/props';
import {
  answerHint,
  dresserZone,
  fetchStance,
  GlassesBeat,
  handOverStance,
  pushStance,
  STEP_TURN,
  stepAwayStance,
  storyTap,
  watchStance,
  type Stance,
  type TurnPart,
} from '../game/glasses';
import { narratorHintReply } from '../game/hints';
import { contactStance, FETCH_POSES, HAND_OVER_POSES, PUSH_POSES } from '../game/heads';
import {
  atStance,
  claimsOther,
  planStep,
  StepEscalation,
  stepStart,
  type CatStatus,
  type StanceKind,
} from '../game/step-walk';
import {
  HAND_OVER_FACING,
  handAtHandOver,
  helenkaRow,
  HELENKA_POSE_CHANGE,
  helenkaSpot,
  helenkaStage,
  helenkaExit,
  helenkaExitLongest,
  helenkaStart,
  farHand,
  nearHand,
} from '../game/helenka';
import { PlayClock } from '../game/clock';
import { shareFrameTime } from './frame-time';
import {
  FreePlayBeat,
  HelenkaEntersBeat,
  Story,
  tappedThing,
  type Interaction,
  type StoryEffect,
  type StoryHint,
  type StoryTap,
} from '../game/story';
import {
  backgroundEdges,
  BOX_TAIL_DRAWING,
  edgeFill,
  LIGHT_FILES,
  roomPropFiles,
  SERVED_DRAWINGS,
  artSafeArea,
  roomProps,
  shownIn,
  START_LIGHT,
  visibleArtRect,
  type EdgeFill,
  type RoomLight,
} from '../game/room';
import {
  boxApproach,
  boxLanding,
  boxLaunch,
  clipWait,
  boxSeat,
  boxTap,
  boxZone,
  ComfortBeat,
  ComfortTiming,
  comfortStance,
  HeldPress,
  strokedCats,
  strokeSpot,
  SunBeat,
  SunShow,
  SunWaitMax,
  windowSpot,
} from '../game/sun';
import {
  besideView,
  BOWL_X,
  bowlRect,
  BowlShow,
  bowlStances,
  bowlTap,
  BowlWaitMax,
  clearEnd,
  coversBowl,
  droppedTreat,
  eatingMouth,
  giveSpot,
  headAt,
  hides,
  mouthAtBowl,
  NUDGE,
  nextTreat,
  SEAT,
  setDownSpot,
  ShareBeat,
  sharing,
  TREATS,
  type BowlStances,
  type InView,
} from '../game/bowl';
import {
  catchSpot,
  chaseStance,
  nearSide,
  onPatch,
  PATCH_PAINTED_ALPHA,
  PatchShow,
  patchTap,
  planChase,
  SunPatchBeat,
  type Side,
} from '../game/patch';
import {
  EVENING_PLAY_SPOTS,
  EveningPlayBeat,
  GoodNightBeat,
  NightShow,
  placeSpot,
  REST_STANCES,
  rugTap,
  SLEEP_SPOTS,
  toyBox,
} from '../game/night';
import { hasKeepsake, rememberKeepsake } from '../game/keepsake';
import type { EdgePaint } from '../game/art';
import { PerFrame } from '../game/frame';
import { movesCat, TapQueue } from '../game/tap-queue';
import type { PartMasks } from '../game/mask';
import type { DrawnPart } from '../game/shape';
import { LAYOUT_KEY, readLayout } from '../game/responsive';
import { fitTextureScale, textureColumn, textureLimit } from '../game/texture';
import { partUrl, roomUrl } from './assets';
import {
  LATE_LIGHT_SETTLED,
  LATE_LOAD_TIMEOUT,
  loadSvgImage,
  type LateLightSettled,
  LATE_LIGHT_WARMED,
  type LateLightWarmed,
  warmUp,
} from './late-svg';
import { CatActor } from './CatActor';
import {
  arriveThroughDoor,
  leaveThroughDoor,
  type DoorArrival,
  type DoorwayPath,
} from './door-travel';
import { RoomProps, TREMBLE_TIME } from './RoomProps';
import { yarnCatch, YARN_PAW_POSE, type YarnCatch } from '../game/yarn';
import { HelenkaActor } from './HelenkaActor';
import { freezeWhileHidden } from './freeze';
import { DresserView } from './DresserView';
import { WindowView } from './WindowView';
import { BowlView } from './BowlView';
import { PatchView } from './PatchView';
import { KeepsakeView } from './KeepsakeView';
import { BumpWalks } from '../game/bump-walks';
import { WakeBeat } from '../game/wake';
import { buildAtlas } from './atlas';
import type { Rect } from '../game/layout';
import { paintedAt } from '../game/shape';
import { readPartMasks, readTextureMasks } from './masks';
import { atlasKey, viewOf, partTextureKey } from './RigView';
import { SceneKey } from './keys';
import {
  kitchenArtReady,
  kitchenKey,
  loadKitchenArt,
  prepareKitchenDecorations,
  removeKitchenArt,
} from './kitchen-art';
import { WindupMouse } from './WindupMouse';
import { gameSound } from '../sound/sound';

const LAYOUT_EVENT = `changedata-${LAYOUT_KEY}`;

const TO_KITCHEN: DoorwayPath = {
  threshold: {
    x: KITCHEN_LAYOUT.livingRoomDoor.threshold[0] ?? 708,
    y: KITCHEN_LAYOUT.livingRoomDoor.threshold[1] ?? 608,
  },
  floor: { naval: { x: 703, y: 741 }, misia: { x: 905, y: 824 } },
};

/** Every rigged character the room loads: the cats and Mrs Helenka. */
const CHARACTERS: readonly CharacterName[] = [...CAT_NAMES, 'helenka'];

/** What the tap rules need to know about a cat. */
function motion(cat: CatActor): CatMotion {
  const perch = cat.getPerch();
  return {
    position: cat.getPosition(),
    destination: cat.destination(),
    walking: cat.isWalking(),
    airborne: cat.isJumping(),
    onSill: perch === 'sill',
    onBox: perch === 'box',
    ...(perch === 'box-top' || perch === 'shelf' ? { elevated: perch } : {}),
  };
}

/** The windowsill of the room (src/game/props.ts). */
const SILL = windowsill(ROOM_LAYOUT);
const BOX_TOP = boxTopSeat(ROOM_LAYOUT);
const SHELF = shelfSeat(ROOM_LAYOUT);
const SHELF_FLOOR = shelfFloor(ROOM_LAYOUT);
const SHELF_TOUCH = KITCHEN_ENABLED
  ? {
      paintedWidth: KITCHEN_LAYOUT.livingRoomShelf.paintedWidth,
      maxRight: KITCHEN_LAYOUT.livingRoomDoor.x - 1,
    }
  : undefined;

/** Each cat's walk area. */
const AREAS: Readonly<Record<CatName, ReturnType<typeof walkArea>>> = {
  naval: walkArea(ROOM_LAYOUT, 'naval', RIGS.naval),
  misia: walkArea(ROOM_LAYOUT, 'misia', RIGS.misia),
};

const BOX_LAUNCH = {
  naval: boxLaunch(ROOM_LAYOUT, AREAS.naval),
  misia: boxLaunch(ROOM_LAYOUT, AREAS.misia),
} as const;

/** Where a tap counts as a tap near the dresser (scene 2). */
const DRESSER_ZONE = dresserZone(ROOM_LAYOUT);

/** Where a tap counts as a tap on the cardboard box (scene 4). */
const BOX_ZONE = boxZone(ROOM_LAYOUT);

/** Her hands in `bend-down`, relative to her anchor, facing right: what she strokes with. */
const STROKE_HANDS = {
  near: nearHand({ rig: HELENKA_RIG, poses: HELENKA_POSES }, 'bend-down'),
  far: farHand({ rig: HELENKA_RIG, poses: HELENKA_POSES }, 'bend-down'),
};

/** Each cat's half width (its widest reach either side of its anchor). */
const CAT_REACHES = {
  naval: catReach('naval', RIGS.naval),
  misia: catReach('misia', RIGS.misia),
};

/** The middle of the box, which the child's cat looks at for a hint (scene 4). */
const BOX_MIDDLE = (() => {
  const rect = propRect(ROOM_LAYOUT, 'box');
  return rect.x + rect.width / 2;
})();

/** The light states with a picture of their own, the one the room opens in first. */
const LIGHTS: readonly RoomLight[] = ['morning', 'sunny', 'evening'];

/**
 * The lights loaded only once the story comes near them, not at the start:
 * the evening's (scene 7) is a full-scene texture, and every page load (a
 * start, a reload, a new build taking over) would pay for decoding and
 * uploading it although most sessions reach it minutes later, if at all.
 * It is loaded in the background when the sun dims (scene 5), long before
 * the evening can come (EARLIEST_DUSK).
 */
const LATE_LIGHTS: ReadonlySet<RoomLight> = new Set(['evening']);

/** The middle of the toy box on the dresser, which the child's cat looks at. */
const TOY_MIDDLE = (() => {
  const rect = toyBox(ROOM_LAYOUT);
  return rect.x + rect.width / 2;
})();

/** A cat this near its stance at the bowl, in art units, still stands at it (it can nudge it). */
const AT_BOWL = NUDGE + 4;

/** The middle of the dresser, which a cat looks at for a hint. */
const DRESSER_MIDDLE = (() => {
  const rect = propRect(ROOM_LAYOUT, 'dresser');
  return rect.x + rect.width / 2;
})();

/** Mrs Helenka's exported rig and poses. */
const HELENKA_ART = { rig: HELENKA_RIG, poses: HELENKA_POSES };

/** How long Misia reaches under the dresser for the glasses, in ms. */
const REACH_UNDER = 1_400;

/** How long Misia stands with the glasses in her mouth before she carries them off, in ms. */
const CARRY_LIFT = 200;

/** How long Misia stands with the glasses at Mrs Helenka's hand before she takes them, in ms. */
const CARRY_OFFER = 300;

/** How long Naval leans into the basket before it slides, in ms. */
const PUSH_LEAN = 250;

/**
 * Depth of carried glasses above their carrier's draw depth (in front of its
 * lip): above the other cat's at the same ground line too (STACKING_STEP is
 * 1e-7), below anything a ground unit further forward.
 */
const CARRIED_DEPTH = 5e-7;

/** Depth of glasses in Mrs Helenka's hand below her draw depth: behind her fingers. */
const IN_HAND_DEPTH = 5e-7;

/** Depth of the bowl in her hand above her draw depth: in front of her apron. */
const BOWL_HELD_DEPTH = 5e-7;

/** How often a cat sent on a step of the story checks whether its way is clear, in ms. */
const STEP_RETRY = 150;

interface YarnPlay {
  readonly cat: CatActor;
  readonly plan: YarnCatch;
  phase: 'approaching' | 'ready' | 'batting' | 'settling';
}

/** The cat a planned tap moves or answers with, if any. */
function actionCat(action: TapAction): CatName | undefined {
  switch (action.kind) {
    case 'react':
    case 'walk':
    case 'climb':
    case 'box-enter':
    case 'perch-jump':
    case 'descend':
    case 'wait':
      return action.cat;
    case 'prop':
    case 'none':
      return undefined;
  }
  return undefined;
}

/** How far in front of its anchor a cat's mouth is while it eats. */
function eatingReach(cat: CatActor): number {
  return eatingMouth(cat.name, cat.rig, POSES[cat.name]).x;
}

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

/**
 * The same for the evening's light: a picture of soft gradients only, so a
 * coarse texture looks the same and takes a sixteenth of the memory of
 * another full-scene layer.
 */
const EVENING_TEXTURE_SCALE = 0.5;

const Key = {
  background: 'room:bg',
  light: (light: RoomLight) => `room:light:${LIGHT_FILES[light]}`,
  prop: (name: string) => `room:prop:${name}`,
  propAtlas: 'room:props',
} as const;

/** Every texture this scene loads or builds; all are released on shutdown. */
function roomTextureKeys(): string[] {
  return [
    Key.background,
    ...LIGHTS.map(Key.light),
    Key.propAtlas,
    ...roomPropFiles().map(Key.prop),
    ...CHARACTERS.flatMap((name) => [
      atlasKey(name),
      ...rigOf(name).parts.map((part) => partTextureKey(name, part.id)),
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
  /** Texture pixels per art unit it is rasterised at. */
  readonly scale: number;
  /** The layer's image itself. */
  readonly image: Phaser.GameObjects.Image;
  /** How much of the layer shows (the lights cross-fade, scene 3): its image and its fill alike. */
  alpha: number;
  fill: (Phaser.GameObjects.Image | Phaser.GameObjects.Rectangle)[];
}

/**
 * The room: background, props, light and both cats, composed from the art in
 * `art/` as `art/room/compose.py` composes the sunny scene. The scene works in
 * art coordinates; the camera shows the part of the art plane that the current
 * world covers, with the safe area mapped exactly onto the layout's safe area.
 */
export class RoomScene extends Phaser.Scene {
  private layers: SceneLayer[] = [];
  /** The light layers by light state (also in `layers`); set in create(). */
  private lightLayers: Partial<Record<RoomLight, SceneLayer>> = {};
  /** Whether the player asked for reduced motion (read in create()). */
  private reducedMotion = false;
  /** The light state the room shows (or cross-fades to) now. */
  private light: RoomLight = START_LIGHT;
  /** The light whose picture shows now (it lags `light` while a late one loads). */
  private lightShown: RoomLight = START_LIGHT;
  /** A late light asked for before its picture had arrived. */
  private lightWanted: RoomLight | undefined;
  /** Late lights being loaded now (LATE_LIGHTS). */
  private lightsLoading = new Set<RoomLight>();
  /** Counts the room's runs, each ended at shutdown, so a load finished after one is ignored. */
  private roomRun = 0;
  /** The lights' cross-fade while it runs. */
  private lightTween: Phaser.Tweens.Tween | undefined;
  /** Scene 3's window (curtains, sash, sun patch); set in create(). */
  private windowView: WindowView | undefined;
  /**
   * The companion hiding in the box (scenes 3 and 4), fixed at the gust; a
   * cat of the story's from then until the comforting is over.
   */
  private hiding: CatName | undefined;
  /** After comforting the box can be played in, as well as answering as a toy. */
  private boxPlayOpen = false;
  /** Scene 5's patch of sunlight, once the window has let it in; set in create(). */
  private patch: PatchView | undefined;
  /** Scene 6's bowl and treats; set in create(). */
  private bowl: BowlView | undefined;
  /**
   * The companion of scene 6, fixed as it is called to its seat: a cat of
   * the story's (its taps are the story's) until the scene is over.
   */
  private seated: CatName | undefined;
  /** Scene 7's box with two holes, on later days a toy; set in create(). */
  private keepsake: KeepsakeView | undefined;
  /**
   * The press whose tap on the box started the comforting: its pointer and
   * the press itself, ended for good by its own button's release (Phaser
   * reuses a pointer object for later presses, HeldPress).
   */
  private comfortFinger:
    { readonly pointer: Phaser.Input.Pointer; readonly press: HeldPress } | undefined;
  /**
   * Settles the deep comforting purr to its softer level, once; set while it
   * purrs deep, so the release of its press settles it at once (onRelease).
   */
  private comfortCalm: (() => void) | undefined;
  /** The pointer of the tap being handled now (onTap), if any. */
  private tapping: Phaser.Input.Pointer | undefined;
  private cats: CatActor[] = [];
  /** The cat floor taps walk; set again on every entry (see create()). */
  private active: CatName = FIRST_ACTIVE_CAT;
  /**
   * Taps cats wait to carry out until the motion in their way has ended (the
   * other cat's walk or jump, or their own jump; see planTap in
   * src/game/play.ts) or their step of the story is over. Every path that
   * takes up or puts aside a waiting tap goes through it (src/game/tap-queue.ts).
   */
  private readonly waiting = new TapQueue<Tap>();
  /** The tap each cat is walking for now, if any (a step stopping the walk keeps it). */
  private readonly walkTaps = new Map<CatName, Tap>();
  /**
   * A cat claimed for the other cat's step (claimsOther in step-walk.ts):
   * its taps are answered as a cat at work's, so its reaction ends and it
   * can be asked to make room.
   */
  private readonly claimed = new Set<CatName>();
  /**
   * The story's turn (scene 2): from a step's request (a tap near the
   * dresser, or the step starting by itself) until its whole visible
   * sequence is over (STEP_TURN: the parts in `turnLeft`), the story moves
   * both cats. Movement taps for either cat are answered (voice, happy
   * look) and kept as its intent (TapQueue); none is carried out until the
   * turn is over.
   */
  private storyTurn = false;
  /** What the current turn still waits for (STEP_TURN); it ends when nothing is left (turnPartOver). */
  private turnLeft = new Set<TurnPart>();
  /** Steps requested while a turn runs: each gets its own turn after it, in order. */
  private pendingSteps: { readonly parts: readonly TurnPart[]; readonly start: () => void }[] = [];
  /** The hint attempt that began showing last, for its confirm-only last ask (answerHint). */
  private hintBegun: { readonly hint: StoryHint; readonly attempt: number } | undefined;
  /** The order of the child's taps (Tap.seq); counts on across restarts. */
  private tapSeq = 0;
  /**
   * Cats on their way to the windowsill, with the taps that sent them (a
   * newer sill tap on the way does not end an older one: both count for
   * their own time once the cat has landed): they jump up when their walk
   * gets there.
   */
  private climbing = new Map<CatName, Tap[]>();
  /**
   * Floor taps predicted to walk a cat into a head bump, each owned by the
   * walk that carries it out (src/game/bump-walks.ts); set in create().
   */
  private bumpWalks = new BumpWalks({ notice: () => {}, withdraw: () => {} });
  /** Scene 1's props that answer taps; set in create(). */
  private props: RoomProps | undefined;
  /** Scene 2's props by the dresser; set in create(). */
  private dresser: DresserView | undefined;
  /**
   * Cats doing a step of the story (scene 2): taps that would move them are
   * answered with their voice and change nothing until the step is over.
   */
  private scripted = new Set<CatName>();
  /** The cat carrying the glasses in its mouth, if any. */
  private carrier: CatActor | undefined;
  /**
   * The glasses rest in Mrs Helenka's hand and the story waits to hear that
   * Misia has stepped clear of them (`glasses-clear`, told once).
   */
  private awaitingClear = false;
  /** Front furniture masks and depths, kept to rebuild `furniture` as scene 2 moves things. */
  private furnitureSource: {
    masks: PartMasks;
    depths: Record<string, number>;
  } = { masks: {}, depths: {} };
  /** Mrs Helenka, hidden until the story lets her in; set in create(). */
  private helenka: HelenkaActor | undefined;
  /** Alpha masks of her part textures, for the tap rules; set in create(). */
  private helenkaMasks: PartMasks = {};
  /** The furniture in front of the cats, for the tap rules; set in create(). */
  private furniture: ArtSpot[] = [];
  /** Play time the story runs on (src/game/clock.ts); starts afresh in create(). */
  private playClock = new PlayClock();
  /** The story's beats (src/game/story.ts); set in create(). */
  private story = new Story([new FreePlayBeat()]);
  /** The part of the room this screen shows (art coordinates). */
  private viewRect = artSafeArea(ROOM_LAYOUT);
  /** Her drawn parts in the frame on screen, like the cats' (see `drawn`). */
  private readonly drawnHelenka = new PerFrame(
    (): readonly DrawnPart[] => this.helenka?.drawnParts() ?? [],
  );
  /** Alpha masks of each cat's part textures for the tap rules; set in create(). */
  private masks: Record<CatName, PartMasks> = { naval: {}, misia: {} };
  /**
   * Both cats' visible parts as drawn in the frame on screen, read once per
   * rendered frame (src/game/frame.ts): every touch of a frame is judged
   * against what the player sees, even after an earlier touch changed it.
   */
  private readonly drawn = new PerFrame((): Record<CatName, readonly DrawnPart[]> => ({
    naval: viewOf(this, 'naval').drawnParts(),
    misia: viewOf(this, 'misia').drawnParts(),
  }));
  /** Longest texture side the renderer accepts (see src/game/texture.ts). */
  private maxTextureSide = 0;
  /** Texture pixels per art unit the room SVGs are rasterised at. */
  private textureScale = WANTED_TEXTURE_SCALE;
  private kitchenDoorReady = false;
  private windupMouse: WindupMouse | undefined;
  /** A story turn or a jump may still own the cats when the child asks to travel. */
  private doorRequested = false;
  private doorAskedBeat: string | undefined;
  private crossingDoor = false;
  private doorCatSelected = false;
  private yarnPlay: YarnPlay | undefined;
  /** The prototype can finish a day without changing the main game's keepsake. */
  private prototypeKeepsake = false;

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
    // A late light still loading belongs to this run: whatever it brings
    // after the shutdown is dropped, also while the next run still preloads.
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.endRun);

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
    if (KITCHEN_ENABLED) {
      loadKitchenArt(this.load, scale);
    }
    for (const light of LIGHTS) {
      if (!LATE_LIGHTS.has(light)) {
        this.loadLight(light);
      }
    }
    for (const name of roomPropFiles()) {
      this.load.svg(Key.prop(name), roomUrl(`props/${name}.svg`), { scale });
    }
    for (const name of CHARACTERS) {
      for (const part of rigOf(name).parts) {
        this.load.image(partTextureKey(name, part.id), partUrl(name, part.image));
      }
    }
  }

  /** Queues a light's picture on the scene's loader. */
  private loadLight(light: RoomLight): void {
    this.load.svg(Key.light(light), roomUrl(`light/light-${LIGHT_FILES[light]}.svg`), {
      scale: this.lightScale(light),
    });
  }

  /**
   * Loads a late light (LATE_LIGHTS) in the background, once, and adds its
   * layer when it is there; a change to it asked for meanwhile cross-fades
   * as soon as it arrives. Its own loader (late-svg.ts) checks the answer is
   * an SVG picture and fails in every other case. A failed load is
   * forgotten, so the next ask (dusk, after the prefetch at the dimmed sun)
   * tries again; an ask made while the prefetch was under way gets one more
   * try. If that fails too, the room stays in the light it shows, and the
   * story, which never waits for a picture, goes on. A room shut down
   * meanwhile (a restart) neither writes the picture nor touches its state.
   */
  private prepareLight(light: RoomLight): void {
    if (this.lightLayers[light] !== undefined || this.lightsLoading.has(light)) {
      return;
    }
    const key = Key.light(light);
    if (this.textures.exists(key)) {
      this.addLightLayer(light);
      return;
    }
    this.lightsLoading.add(light);
    const room = this.roomRun;
    // Whether the light was already asked for when this load began; if not
    // (the prefetch), a failure leaves the ask its own try.
    const askedBefore = this.lightWanted === light;
    const url = roomUrl(`light/light-${LIGHT_FILES[light]}.svg`);
    // Every load is bounded: one that hangs counts as failed.
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort(new Error(`${url}: no picture within ${String(LATE_LOAD_TIMEOUT)} ms`));
    }, LATE_LOAD_TIMEOUT);
    const settled = (loaded: boolean, used: boolean): void => {
      window.clearTimeout(timer);
      const event: LateLightSettled = { light, run: room, loaded, used };
      this.game.events.emit(LATE_LIGHT_SETTLED, event);
    };
    loadSvgImage(url, this.lightScale(light), controller.signal).then(
      (image) => {
        // Checked before anything is written: a restarted room loads its own.
        if (room !== this.roomRun) {
          settled(true, false);
          return;
        }
        this.lightsLoading.delete(light);
        if (!this.textures.exists(key)) {
          this.textures.addImage(key, image);
        }
        this.addLightLayer(light);
        settled(true, true);
        if (this.light === light && this.lightWanted === light) {
          // Asked for while it was loading: it comes now.
          this.lightWanted = undefined;
          this.light = this.lightShown;
          this.changeLight(light);
        }
      },
      () => {
        settled(false, false);
        if (room !== this.roomRun) {
          return;
        }
        // Failed: nothing waits for it. An ask made meanwhile tries once
        // more; otherwise the next ask loads it again.
        this.lightsLoading.delete(light);
        const asked = this.lightWanted === light;
        if (asked && !askedBefore) {
          this.prepareLight(light);
        } else if (asked) {
          this.lightWanted = undefined;
        }
      },
    );
  }

  /** Adds a light's layer, hidden, with its edge fill for the view as it is now. */
  private addLightLayer(light: RoomLight): void {
    if (this.lightLayers[light] !== undefined) {
      // One layer per light, however its picture came (create() or a late load).
      return;
    }
    const edges = ROOM_LAYOUT.light.edge[LIGHT_FILES[light]];
    if (!edges) {
      throw new Error(`layout.json has no edges for the ${LIGHT_FILES[light]} light`);
    }
    const layer = this.addLayer(Key.light(light), ROOM_LAYOUT.light, edges, {
      depth: Depth.light,
      fillDepth: Depth.lightFill,
      opaque: false,
      scale: this.lightScale(light),
    });
    this.lightLayers[light] = layer;
    if (LIGHT_FILES.cloudy === LIGHT_FILES[light]) {
      // The dimmed sun (scene 5) is the same picture again.
      this.lightLayers.cloudy = layer;
    }
    this.layers.push(layer);
    this.drawEdgeFill(layer, edgeFill(layer.bounds, layer.edges, this.viewRect, layer.opaque));
    this.setLayerAlpha(layer, light === this.lightShown ? 1 : 0);
  }

  /** Texture pixels per art unit a light's picture is rasterised at. */
  private lightScale(light: RoomLight): number {
    return light === 'evening'
      ? Math.min(this.textureScale, EVENING_TEXTURE_SCALE)
      : this.textureScale;
  }

  create(): void {
    this.layers = [
      this.addLayer(Key.background, ROOM_LAYOUT.background, backgroundEdges(ROOM_LAYOUT), {
        depth: Depth.background,
        fillDepth: Depth.backgroundFill,
        opaque: true,
        scale: this.textureScale,
      }),
    ];
    this.kitchenDoorReady = KITCHEN_ENABLED && kitchenArtReady(this.textures);
    if (this.kitchenDoorReady) {
      const { x, y, width, height } = KITCHEN_LAYOUT.livingRoomDoor;
      this.add
        .image(x, y, kitchenKey('entry'))
        .setOrigin(0, 0)
        .setDisplaySize(width, height)
        .setDepth(KITCHEN_DOOR_DEPTH);
    }
    // Every light, cross-faded in scenes 3, 5 and 7; the room opens in the morning's.
    this.light = START_LIGHT;
    this.lightTween = undefined;
    this.lightShown = START_LIGHT;
    this.lightWanted = undefined;
    this.lightLayers = {};
    this.lightsLoading = new Set();
    for (const light of LIGHTS) {
      if (!LATE_LIGHTS.has(light) || this.textures.exists(Key.light(light))) {
        this.addLightLayer(light);
      }
    }

    // Read the parts' alpha while the part images still exist: packing them
    // into the cats' atlases below removes them.
    this.masks = {
      naval: readPartMasks(this.textures, 'naval', RIGS.naval),
      misia: readPartMasks(this.textures, 'misia', RIGS.misia),
    };
    this.helenkaMasks = readPartMasks(this.textures, 'helenka', rigOf('helenka'));
    // The same for the drawings of the props that answer taps, the bowl's and the patch's
    // included.
    const propMasks = {
      ...readTextureMasks(
        this.textures,
        Object.fromEntries(
          [...HIT_DRAWINGS, ...SERVED_DRAWINGS].map((name) => [name, Key.prop(name)]),
        ),
      ),
      ...readTextureMasks(
        this.textures,
        { 'sun-patch': Key.prop('sun-patch') },
        PATCH_PAINTED_ALPHA,
      ),
    };

    // A handful of atlases instead of dozens of small textures.
    buildAtlas(this.textures, Key.propAtlas, roomPropFiles().map(Key.prop), this.maxTextureSide);
    for (const name of CHARACTERS) {
      buildAtlas(
        this.textures,
        atlasKey(name),
        rigOf(name).parts.map((part) => partTextureKey(name, part.id)),
        this.maxTextureSide,
      );
    }

    const fronts: FrontProp[] = [];
    const images = new Map<string, Phaser.GameObjects.Image>();
    for (const prop of roomProps(ROOM_LAYOUT)) {
      const image = this.add.image(prop.x, prop.y, Key.propAtlas, Key.prop(prop.name));
      image.setOrigin(0, 0).setScale(1 / this.textureScale);
      // z first; the draw order breaks ties as compose.py's stable sort does.
      image.setDepth(prop.z + prop.order / 1000);
      // The room opens in the morning; the other state's drawings wait unseen.
      image.setVisible(shownIn(prop.shows, START_LIGHT));
      // Named for inspection in tests and the debugger.
      image.setName(prop.name);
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
    const propImage = (name: string): Phaser.GameObjects.Image =>
      this.add
        .image(0, 0, Key.propAtlas, Key.prop(name))
        .setOrigin(0, 0)
        .setScale(1 / this.textureScale)
        .setName(name);

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reducedMotion = reducedMotion;
    this.props = new RoomProps(
      this,
      {
        yarn: image('yarn'),
        cup: image('cup'),
        box: image('box'),
        boxFront: image('box-front'),
        boxTail: propImage(BOX_TAIL_DRAWING),
        windowsill: image('windowsill'),
        shelf: image('shelf'),
      },
      ROOM_LAYOUT,
      fronts,
      { key: Key.propAtlas, frame: Key.prop('cup-fallen') },
      propMasks,
      reducedMotion,
      () => this.hiding === undefined && this.boxOccupant() === undefined,
      SHELF_TOUCH,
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

    this.helenka = new HelenkaActor(this, ROOM_LAYOUT, fronts);
    // The whole glasses, shown once the basket is pushed aside (scene 2).
    const peek = image('glasses-peek');
    const glassesRect = propRect(ROOM_LAYOUT, 'glasses');
    const glasses = this.add
      .image(glassesRect.x, glassesRect.y, Key.propAtlas, Key.prop('glasses'))
      .setOrigin(0, 0)
      .setScale(1 / this.textureScale)
      .setDepth(peek.depth)
      .setName('glasses');
    // The glasses as a cat or Mrs Helenka holds them: placed by DresserView.
    const held = this.add
      .image(0, 0, Key.propAtlas, Key.prop('glasses-held'))
      .setName('glasses-held');
    this.dresser = new DresserView(
      this,
      { basket: image('basket'), peek, glasses, held },
      ROOM_LAYOUT,
      this.textureScale,
      reducedMotion,
    );
    // Scene 3's window: the curtains and the sash of both states, the sun patch.
    this.windowView = new WindowView(
      this,
      {
        curtainLeftClosed: image('curtain-left-closed'),
        curtainLeftOpen: image('curtain-left-open'),
        curtainRightClosed: image('curtain-right-closed'),
        curtainRightOpen: image('curtain-right-open'),
        sashClosed: image('window-sash-closed'),
        sashAjar: image('window-sash-ajar'),
        sunPatch: image('sun-patch'),
      },
      reducedMotion,
    );
    this.patch = new PatchView(this, image('sun-patch'), reducedMotion);
    this.bowl = new BowlView(
      this,
      {
        bowl: propImage('bowl'),
        treats: Array.from({ length: TREATS }, (_, i) => propImage('treat').setName(`treat-${i}`)),
        loose: propImage('treat'),
      },
      ROOM_LAYOUT,
      fronts,
      reducedMotion,
    );
    // Scene 7's box: away, or the toy an earlier day has left (src/game/keepsake.ts).
    this.keepsake = new KeepsakeView(
      this,
      propImage('box-two-holes'),
      ROOM_LAYOUT,
      propMasks,
      reducedMotion,
      KITCHEN_PREVIEW ? this.prototypeKeepsake : hasKeepsake(() => window.localStorage),
    );
    this.windupMouse = this.kitchenDoorReady
      ? new WindupMouse(this, SceneKey.Room, {
          cats: () => this.cats,
          props: () => {
            const bowl = this.bowl?.drawn();
            const basket = this.dresser?.staging().basket;
            return [
              ...(this.props?.spots().map(({ bounds }) => bounds) ?? []),
              propRect(ROOM_LAYOUT, 'dresser-front'),
              { ...propRect(ROOM_LAYOUT, 'basket'), ...basket },
              ...(bowl ? [bowl] : []),
            ];
          },
          active: () => this.actor(this.active),
          reducedMotion,
          fronts,
        })
      : undefined;
    if (this.kitchenDoorReady) {
      prepareKitchenDecorations(this, this.textureScale);
    }
    this.seated = undefined;
    this.scripted = new Set();
    this.carrier = undefined;
    this.awaitingClear = false;
    this.hiding = undefined;
    this.boxPlayOpen = false;
    this.comfortFinger = undefined;
    this.comfortCalm = undefined;
    this.tapping = undefined;
    // Furniture in front of the cats hides what is behind it from taps.
    this.furnitureSource = {
      masks: propMasks,
      depths: {
        ...Object.fromEntries(FRONT_FURNITURE.map((name) => [name, image(name).depth])),
        glasses: peek.depth,
      },
    };
    this.updateFurniture(this.dresser.staging());

    // The scene object outlives a restart, so the play state starts afresh here.
    this.active = FIRST_ACTIVE_CAT;
    this.yarnPlay = undefined;
    this.doorRequested = this.crossingDoor = false;
    this.doorAskedBeat = undefined;
    this.doorCatSelected = false;
    this.waiting.clear();
    this.walkTaps.clear();
    this.claimed.clear();
    this.storyTurn = false;
    this.turnLeft = new Set();
    this.pendingSteps = [];
    this.hintBegun = undefined;
    this.climbing = new Map();
    // New views: nothing of a previous entry may be handed out.
    this.drawn.frameDrawn();
    this.drawnHelenka.frameDrawn();
    this.events.on(Phaser.Scenes.Events.RENDER, this.onRender);
    // Pointer down, not up: the cat answers the moment the finger lands.
    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.onTap);
    // A button let go, over the game or outside it: the press it made is over.
    this.input.on(Phaser.Input.Events.POINTER_UP, this.onRelease);
    this.input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onRelease);

    const layout = readLayout(this.registry);
    if (layout) {
      this.applyLayout(layout);
    }
    // The story starts afresh with every entry of the room, too.
    this.playClock = new PlayClock();
    // Scene 0, the wake-up, comes first; free play begins once both cats
    // are awake (WakeBeat hands it what the child does from then on).
    const freePlay = new FreePlayBeat();
    const helenkaArt = { rig: HELENKA_RIG, poses: HELENKA_POSES };
    const sun = new SunBeat(
      {
        stroke: () =>
          strokeSpot(
            this.cats.map((cat) => ({
              name: cat.name,
              at: cat.destination(),
              facing: cat.facing(),
              onFloor: cat.getPerch() === 'floor' && !cat.isJumping(),
            })),
            this.active,
            helenkaRow(frontProps(ROOM_LAYOUT)),
            helenkaStage(ROOM_LAYOUT),
            windowSpot(ROOM_LAYOUT, helenkaArt).x,
            STROKE_HANDS,
            CAT_REACHES,
          ),
        // Who her hands lie on now, asked as her hand comes down.
        strokes: () => this.strokedNow(),
        window: windowSpot(ROOM_LAYOUT, helenkaArt),
        home: helenkaSpot(ROOM_LAYOUT, helenkaArt),
      },
      // How long her delighted hum, the curtains and the window are heard
      // (undefined without audio): the stages that end with them wait so.
      () => ({
        delighted: gameSound.heardLength({ type: 'helenka-hum', mood: 'delighted' }),
        curtains: gameSound.heardLength({ type: 'curtains' }),
        window: gameSound.heardLength({ type: 'window' }),
      }),
    );
    this.story = new Story([
      new WakeBeat(
        {
          naval: startPosition('naval', RIGS.naval),
          misia: startPosition('misia', RIGS.misia),
        },
        freePlay,
        {
          naval: this.actor('naval').sleepingHeadLooks(),
          misia: this.actor('misia').sleepingHeadLooks(),
        },
        // Sound at a touch, as it stands then (see WakeBeat's soundNow).
        () => gameSound.soundAtTouch('wake'),
      ),
      freePlay,
      new HelenkaEntersBeat(
        () => helenkaStart(ROOM_LAYOUT, this.viewRect),
        helenkaSpot(ROOM_LAYOUT, { rig: HELENKA_RIG, poses: HELENKA_POSES }),
        1,
      ),
      // Under reduced motion her search is played once per wait, then she
      // stands still, as the cats' decorative idles are left out then.
      new GlassesBeat({ repeat: !reducedMotion }),
      sun,
      new ComfortBeat(() => sun.companion()),
      new SunPatchBeat(),
      new ShareBeat(
        {
          bowl: setDownSpot(helenkaArt),
          give: () =>
            giveSpot(helenkaArt, this.pocketTreatSpot(), helenkaRow(frontProps(ROOM_LAYOUT))),
          home: helenkaSpot(ROOM_LAYOUT, helenkaArt),
        },
        () => ({
          bowlDown: gameSound.heardLength({ type: 'bowl-down' }),
          pocket: gameSound.heardLength({ type: 'pocket' }),
        }),
        () => this.helenka?.isPosed() ?? true,
      ),
      new GoodNightBeat(
        {
          window: windowSpot(ROOM_LAYOUT, helenkaArt),
          place: placeSpot(ROOM_LAYOUT, helenkaArt),
          out: () => helenkaExit(ROOM_LAYOUT, this.viewRect).at,
          exitLongest: helenkaExitLongest(ROOM_LAYOUT, placeSpot(ROOM_LAYOUT, helenkaArt)),
        },
        () => ({
          window: gameSound.heardLength({ type: 'window' }),
          boxSill: gameSound.heardLength({ type: 'box-sill' }),
          tender: gameSound.heardLength({ type: 'helenka-hum', mood: 'tender' }),
          hum: gameSound.heardLength({ type: 'helenka-hum', mood: 'goodnight' }),
          line: gameSound.heardLength({ type: 'narrator', line: 'goodnight' }),
          voice: gameSound.helenkaVoice(),
          narration: gameSound.narratorVoice(),
        }),
        () =>
          (this.helenka?.isPosed() ?? true) &&
          this.windowView?.isClosing() !== true &&
          this.keepsake?.isAppearing() !== true,
      ),
      new EveningPlayBeat(),
    ]);
    this.bumpWalks = new BumpWalks(this.story);
    // The morning's ambience: the room (again) opens with the window closed.
    gameSound.setAmbience('morning');
    this.apply(this.story.start(this.playClock.now()));
    // While the page is not shown, nothing in the room advances.
    freezeWhileHidden(this);
    // One time for the story, the tweens and the timers (frame-time.ts).
    shareFrameTime(this);
    // As the room starts, the late lights' pictures are asked for once in
    // the background, unread and undecoded, so the worker keeps them for an
    // offline session even if this visit ends at once (late-svg.ts, warmUp).
    // Decoding waits until the story comes near them (prepareLight).
    for (const light of LATE_LIGHTS) {
      if (!this.textures.exists(Key.light(light)) && !this.lightsLoading.has(light)) {
        const url = roomUrl(`light/light-${LIGHT_FILES[light]}.svg`);
        void warmUp(url).then((result) => {
          const event: LateLightWarmed = { light, ...result };
          this.game.events.emit(LATE_LIGHT_WARMED, event);
        });
      }
    }
    this.registry.events.on(LAYOUT_EVENT, this.onLayoutChange);
    if (KITCHEN_ENABLED) {
      this.events.on(Phaser.Scenes.Events.WAKE, this.reenter);
    }
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.yarnPlay = undefined;
      this.registry.events.off(LAYOUT_EVENT, this.onLayoutChange);
      this.events.off(Phaser.Scenes.Events.WAKE, this.reenter);
      this.events.off(Phaser.Scenes.Events.RENDER, this.onRender);
      this.input.off(Phaser.Input.Events.POINTER_DOWN, this.onTap);
      this.input.off(Phaser.Input.Events.POINTER_UP, this.onRelease);
      this.input.off(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onRelease);
      for (const cat of this.cats) {
        cat.destroy();
      }
      this.props?.destroy();
      this.dresser?.destroy();
      this.windowView?.destroy();
      this.patch?.destroy();
      this.bowl?.destroy();
      this.keepsake?.destroy();
      this.lightTween?.stop();
      this.helenka?.destroy();
      // A purr or yawn still waiting belongs to this room, not the next one.
      gameSound.roomLeft();
    });
  }

  private addLayer(
    key: string,
    bounds: LayerBounds,
    edges: SceneLayer['edges'],
    options: Pick<SceneLayer, 'depth' | 'fillDepth' | 'opaque' | 'scale'>,
  ): SceneLayer {
    const image = this.add.image(bounds.x, bounds.y, key);
    // Exactly the layer's bounds, even when a lowered texture scale rounds the
    // texture size, so the edge fill meets the layer without a seam.
    image.setOrigin(0, 0).setDisplaySize(bounds.width, bounds.height).setDepth(options.depth);
    return { key, bounds, edges, ...options, image, alpha: 1, fill: [] };
  }

  /** Shows a layer (its image and its edge fill) at `alpha`: a light cross-fading. */
  private setLayerAlpha(layer: SceneLayer, alpha: number): void {
    layer.alpha = alpha;
    const shown = alpha > 0;
    layer.image.setAlpha(alpha).setVisible(shown);
    for (const object of layer.fill) {
      object.setAlpha(alpha).setVisible(shown);
    }
  }

  /**
   * The room's light turns to `light` (scene 3: sunny, scene 5: cloudy, scene
   * 7: evening), cross-fading the light pictures (at once under reduced motion); the sun
   * patch comes and goes with the sunny light, and the day's ambience comes
   * with the open window.
   */
  private changeLight(light: RoomLight): void {
    if (light === this.light) {
      return;
    }
    const from = this.lightLayers[this.lightShown];
    const to = this.lightLayers[light];
    this.light = light;
    if (light === 'sunny') {
      this.windowView?.sunIn();
      gameSound.setAmbience('day');
    }
    if (light === 'cloudy') {
      // The sun dims (scene 5): the patch fades with it; outside it is still day.
      this.patch?.settle();
      this.windowView?.sunOut();
      // The evening's picture is loaded in the background from now on.
      this.prepareLight('evening');
    }
    if (light === 'evening' && this.lightWanted !== light) {
      gameSound.setAmbience('evening');
    }
    if (!to && LATE_LIGHTS.has(light)) {
      // Its picture is still on its way: the light changes as it arrives.
      this.lightWanted = light;
      this.prepareLight(light);
      return;
    }
    this.lightTween?.stop();
    if (!from || !to) {
      return;
    }
    // A cross-fade still under way ends where it was going.
    for (const layer of new Set(Object.values(this.lightLayers))) {
      if (layer !== from && layer !== to) {
        this.setLayerAlpha(layer, 0);
      }
    }
    this.lightShown = light;
    if (this.reducedMotion) {
      this.setLayerAlpha(from, 0);
      this.setLayerAlpha(to, 1);
      return;
    }
    this.lightTween = this.tweens.addCounter({
      from: 0,
      to: 1,
      duration: light === 'evening' ? NightShow.light : SunShow.light,
      ease: 'Sine.easeInOut',
      onUpdate: (tween) => {
        const t = tween.getValue() ?? 1;
        this.setLayerAlpha(from, 1 - t);
        this.setLayerAlpha(to, t);
      },
      onComplete: () => {
        this.lightTween = undefined;
      },
    });
  }

  /** Shutdown handler; an arrow function so `this` stays bound. */
  /** Ends this run of the room (see `roomRun`); an arrow function so `this` stays bound. */
  private readonly endRun = (): void => {
    this.roomRun += 1;
  };

  private readonly releaseTextures = (): void => {
    if (KITCHEN_ENABLED) {
      this.scene.stop(SceneKey.Kitchen);
      this.scene.stop(SceneKey.Garden);
      this.scene.stop(SceneKey.Orchard);
      removeKitchenArt(this.textures);
    }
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
    this.viewRect = view;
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
      rect.setAlpha(layer.alpha).setVisible(layer.alpha > 0);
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
          textureColumn(stretch.sourceX, layer.scale, source.width),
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
        .setDepth(layer.fillDepth)
        .setAlpha(layer.alpha)
        .setVisible(layer.alpha > 0);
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
    this.drawnHelenka.frameDrawn();
  };

  /**
   * A frame: the story moves on by the play time the child has seen (see
   * src/game/clock.ts), never by the frame timestamp, which includes time
   * the page spent hidden. While it is hidden the scene is paused and this
   * does not run at all (freeze.ts).
   */
  override update(_time: number, delta: number): void {
    const now = this.crossingDoor ? undefined : this.playClock.tick(delta);
    if (now !== undefined) {
      this.apply(this.story.update(now));
      this.updateYarnPlay();
    }
    // The held glasses follow their holder's anchor as it is drawn now.
    this.dresser?.follow();
    this.bowl?.follow();
    this.keepsake?.follow();
    if (now !== undefined) {
      this.reportGlassesClear();
      if (this.doorRequested) {
        this.tryDoor(now);
      }
    }
    const beat = this.story.current().id;
    this.windupMouse?.sync(
      !this.crossingDoor &&
        !this.doorRequested &&
        (beat === 'free-play' || beat === 'evening-play'),
    );
  }

  /**
   * Once the glasses rest in Mrs Helenka's hand: tells the story, once, when
   * Misia's standing silhouette no longer covers any of them.
   */
  private reportGlassesClear(): void {
    const held = this.awaitingClear ? this.dresser?.heldRectNow() : undefined;
    if (!held || !this.dresser?.heldAtRest()) {
      return;
    }
    const misia = this.actor('misia');
    if (overlaps(catBodyBox(misia.getPosition(), 'misia', misia.rig), held)) {
      return;
    }
    this.awaitingClear = false;
    this.apply(this.story.report({ kind: 'glasses-clear' }, this.playClock.now()));
  }

  /** The furniture in front of the cats as scene 2 has left it, for the tap rules. */
  private updateFurniture(staging: DresserStaging): void {
    const { masks, depths } = this.furnitureSource;
    this.furniture = frontFurniture(ROOM_LAYOUT, masks, depths, staging);
  }

  /**
   * Feeds the story's interaction counter, from exactly two places: every tap
   * on a countable thing (`busy`: keeps its run going, see tappedThing) and
   * the end of a real interaction (counts once per run).
   */
  private notice(thing: Interaction, busy: boolean, since: number): void {
    this.story.notice(thing, this.playClock.now(), busy, since);
  }

  /** Carries out what the story asks for. */
  private apply(effects: readonly StoryEffect[]): void {
    if (this.yarnPlay && this.story.current().id !== 'free-play') {
      this.cancelYarnPlay();
    }
    const helenka = this.helenka;
    for (const effect of effects) {
      switch (effect.kind) {
        case 'yarn-rock':
          this.props?.inviteYarn();
          break;
        case 'yarn-look': {
          const companion = this.actor(otherName(this.active));
          const yarn = yarnCentre(yarnStart(ROOM_LAYOUT));
          if (companion.lookAt(yarn.x, this.scripted.has(companion.name))) {
            this.apply(this.story.report({ kind: 'yarn-look-shown' }, this.playClock.now()));
          }
          break;
        }
        case 'yarn-invite':
          gameSound.narratorInvites('yarn-invite');
          break;
        case 'yarn-invite-end':
          gameSound.narratorInvitationEnded('yarn-invite');
          break;
        case 'sound-end':
          if (effect.sound === 'stroke') {
            gameSound.strokeEnded();
          } else if (effect.sound === 'night-purr') {
            gameSound.nightPurrEnded();
          } else {
            gameSound.humEnded();
          }
          break;
        case 'sound':
          switch (effect.sound) {
            case 'door':
              gameSound.doorOpened();
              break;
            case 'helenka-enter':
              gameSound.helenkaHums('enter');
              break;
            case 'helenka-puzzled':
              gameSound.helenkaHums('puzzled');
              break;
            case 'helenka-tender':
              gameSound.helenkaHums('tender', effect.within);
              break;
            case 'helenka-delighted':
              gameSound.helenkaHums('delighted');
              break;
            case 'glasses-on':
              gameSound.glassesOn();
              break;
            case 'stroke':
              // Asked for only once her hand lies on a cat (SunBeat).
              gameSound.catsStroked();
              break;
            case 'stroke-hum':
              gameSound.strokeHum();
              break;
            case 'curtains':
              gameSound.curtainsOpened();
              break;
            case 'window':
              gameSound.windowOpened();
              break;
            case 'gust':
              gameSound.gustBlew();
              break;
            case 'sun-catch':
              gameSound.sunCaught();
              break;
            case 'bowl-down':
              gameSound.bowlSetDown();
              break;
            case 'pocket':
              gameSound.pocketRustled();
              break;
            case 'night-purr':
              gameSound.nightPurr();
              break;
            case 'box-sill':
              gameSound.boxOnSill();
              break;
            case 'helenka-goodnight':
              gameSound.helenkaHums('goodnight', effect.within);
              break;
          }
          break;
        case 'cats-upright':
          for (const cat of this.cats) {
            cat.keepUpright(effect.on);
          }
          break;
        case 'cats-stroked': {
          // A cat her hand lies on now shows its happy face (whatever it
          // does); any other one, at rest, looks at her hand.
          const hand = this.strokingHandX();
          for (const cat of this.cats) {
            if (effect.cats.includes(cat.name)) {
              cat.cheer();
            } else if (hand !== undefined) {
              cat.lookAt(hand, this.scripted.has(cat.name));
            }
          }
          break;
        }
        case 'curtains-open':
          this.windowView?.openCurtains();
          break;
        case 'window-open':
          this.windowView?.openWindow();
          break;
        case 'light':
          this.changeLight(effect.light);
          break;
        case 'gust':
          // The curtains sway as long as the gust is heard.
          this.windowView?.gust(
            clipWait(SunShow.gust, gameSound.heardLength({ type: 'gust' }), SunWaitMax.gust),
          );
          this.startHide();
          break;
        case 'comfort':
          // The finger whose tap started it, if a tap did (it may be held).
          this.comfortFinger = this.tapping && {
            pointer: this.tapping,
            press: new HeldPress({
              id: this.tapping.id,
              downTime: this.tapping.downTime,
              button: this.tapping.button,
            }),
          };
          this.startComfort();
          break;
        case 'window-close':
          this.windowView?.closeWindow();
          break;
        case 'night-rest':
          this.startRest();
          break;
        case 'night-wake':
          this.wakeForEveningPlay(effect.cat);
          break;
        case 'keepsake-take':
          this.takeKeepsake();
          break;
        case 'keepsake-lower':
          this.keepsake?.lower(() => {
            this.apply(this.story.report({ kind: 'keepsake-stands' }, this.playClock.now()));
          });
          break;
        case 'keepsake-set':
          this.keepsake?.set();
          break;
        case 'keepsake-remember':
          if (KITCHEN_PREVIEW) {
            this.prototypeKeepsake = true;
          } else {
            rememberKeepsake(() => window.localStorage);
          }
          break;
        case 'helenka-leave':
          helenka?.leave();
          break;
        case 'cat-heard':
          this.actor(effect.cat).cheer();
          gameSound.catTapped(effect.cat);
          break;
        case 'cat-sleepy':
          this.actor(effect.cat).answer();
          gameSound.catSleepy(effect.cat);
          break;
        case 'cat-voice':
          gameSound.catTapped(effect.cat);
          break;
        case 'child-voice':
          this.actor(this.active).cheer();
          gameSound.catTapped(this.active);
          break;
        case 'tap-kept':
          for (const cat of this.cats) {
            if (effect.cats === 'both' || cat.name === this.active) {
              this.supersede(cat.name);
            }
          }
          break;
        case 'patch-glide':
          this.patch?.glideTo(effect.to, () => {
            this.apply(this.story.report({ kind: 'patch-settled' }, this.playClock.now()));
          });
          break;
        case 'chase':
          this.startChase(effect.lead);
          break;
        case 'bowl-take':
          this.holdBowl(() => helenka?.hand());
          break;
        case 'bowl-lower':
          this.lowerBowl();
          break;
        case 'bowl-set':
          this.bowl?.setDown();
          break;
        case 'gather':
          this.gather();
          break;
        case 'lick':
          this.lickSoon();
          break;
        case 'bowl-nudge':
          this.nudgeBowl();
          break;
        case 'bite':
          this.startBite();
          break;
        case 'share':
          this.startShare();
          break;
        case 'treat-drop':
          this.dropTreat();
          break;
        case 'push-basket':
          this.requestStep(STEP_TURN['push-basket'], () => {
            this.pushBasket();
          });
          break;
        case 'fetch-glasses':
          this.requestStep(STEP_TURN['fetch-glasses'], () => {
            this.fetchGlasses();
          });
          break;
        case 'helenka-take-glasses':
          this.handGlassesOver();
          break;
        case 'helenka-glasses-on':
          this.dresser?.putAway();
          helenka?.putOnGlasses();
          // The fetch's show is over: its turn may end now (STEP_TURN).
          this.turnPartOver('glasses-on');
          break;
        case 'hint': {
          // Counted only once it was shown; else asked for again later. The
          // last ask is answered at once either way, so the attempt is given
          // up before anything it set going can start.
          const line = this.hintLine(effect.hint);
          if (line) {
            const reply = narratorHintReply(
              effect,
              gameSound.narratorHints(line, effect.attempt, effect.final === true),
            );
            if (reply) {
              this.apply(this.story.report(reply, this.playClock.now()));
            }
            break;
          }
          if (this.hint(effect.hint, effect.attempt, effect.final === true)) {
            this.apply(
              this.story.report(
                { kind: 'hint-shown', hint: effect.hint, attempt: effect.attempt },
                this.playClock.now(),
              ),
            );
          } else if (effect.final === true) {
            this.apply(
              this.story.report(
                { kind: 'hint-given-up', attempt: effect.attempt },
                this.playClock.now(),
              ),
            );
          }
          break;
        }
        case 'voice-drop':
          gameSound.dropVoice(effect.voice);
          break;
        case 'hint-cancel':
          gameSound.narratorCancel();
          break;
        case 'glasses-heard': {
          // The cat at work answers with its voice; nothing is skipped.
          const [busy] = [...this.scripted];
          gameSound.catTapped(busy ?? this.active);
          break;
        }
        case 'cats-sleep':
          for (const cat of this.cats) {
            cat.sleep();
          }
          break;
        case 'cat-wake':
          this.actor(effect.cat).wake();
          this.game.events.emit('play-begun'); // PLAY_BEGUN in src/pwa/handover.ts
          if (effect.active) {
            this.active = effect.cat;
          }
          break;
        case 'cat-stir':
          this.actor(effect.cat).stir();
          break;
        case 'cat-answer':
          // Counted only once it really began (see WakeBeat).
          if (this.actor(effect.cat).answer()) {
            this.apply(
              this.story.report({ kind: 'cat-answered', cat: effect.cat }, this.playClock.now()),
            );
          }
          break;
        case 'narrator-line': {
          // The last ask only confirms a line that has started (confirmOnly).
          const answer = gameSound.narratorHints(
            effect.line,
            effect.attempt,
            effect.final === true,
            effect.within,
          );
          this.apply(
            this.story.report(
              { kind: 'line-answer', attempt: effect.attempt, answer },
              this.playClock.now(),
            ),
          );
          break;
        }
        case 'helenka-appear':
          helenka?.appear(effect.at, effect.facing);
          break;
        case 'helenka-walk': {
          const arrived = (): void => {
            this.apply(this.story.report({ kind: 'helenka-arrived' }, this.playClock.now()));
          };
          // Out of the room: past the edge of the view as it is now (should
          // it have grown, on), but never further than just past the room
          // art; a view reaching further sees her fade as she walks on.
          const out = (): void => {
            const exit = helenkaExit(ROOM_LAYOUT, this.viewRect);
            if (helenka && helenka.getPosition().x < exit.at.x - 1) {
              helenka.walkTo(exit.at, out, effect.behindCats === true);
            } else if (helenka && exit.fade) {
              helenka.fadeOut(arrived);
            } else {
              arrived();
            }
          };
          helenka?.walkTo(effect.to, effect.exit ? out : arrived, effect.behindCats === true);
          break;
        }
        case 'helenka-face':
          helenka?.face(effect.facing);
          break;
        case 'helenka-pose':
          helenka?.act(effect.pose);
          break;
        case 'helenka-nod':
          helenka?.nod();
          break;
      }
    }
  }

  /** Mrs Helenka for the tap rules, while she is in the room. */
  private helenkaArt(): ArtSpot[] {
    const helenka = this.helenka;
    if (!helenka?.isShown()) {
      return [];
    }
    const depth = drawDepth('helenka', helenka.depth());
    return [
      {
        result: { kind: 'helenka' },
        parts: this.drawnHelenka.get().map(({ id, toArt }) => ({ id, toArt, depth })),
        masks: this.helenkaMasks,
      },
    ];
  }

  /** A button of a pointer went up: the comforting press ends if it was its own (HeldPress). */
  private readonly onRelease = (pointer: Phaser.Input.Pointer): void => {
    // Phaser has just set `button` to the button this release is of; a
    // cancelled touch comes here too. Ended now: the purr settles at once.
    if (this.comfortFinger?.press.released({ id: pointer.id, button: pointer.button })) {
      this.comfortCalm?.();
    }
  };

  private readonly reenter = (_scene: Phaser.Scenes.Systems, arrival?: DoorArrival): void => {
    if (!arrival || arrival.from !== SceneKey.Kitchen) {
      return;
    }
    this.active = arrival.active;
    this.doorCatSelected = true;
    this.crossingDoor = true;
    const cats = { naval: this.actor('naval'), misia: this.actor('misia') };
    arriveThroughDoor(cats, TO_KITCHEN, arrival.active, () => {
      this.drawn.frameDrawn();
      this.crossingDoor = false;
      this.apply(this.story.report({ kind: 'active-cat', cat: this.active }, this.playClock.now()));
    });
  };

  private tryDoor(now: number): void {
    const beat = this.story.current().id;
    if (beat !== this.doorAskedBeat && (beat !== 'one-bowl' || this.seated !== undefined)) {
      this.doorAskedBeat = beat;
      this.apply(this.story.report({ kind: 'door-request', cat: this.active }, now));
    }
    if (
      beat === 'wake-up' ||
      this.walksWait() ||
      this.scripted.size > 0 ||
      this.hiding ||
      this.seated ||
      this.cats.some((cat) => cat.isJumping() || cat.isLying())
    ) {
      return;
    }

    this.crossingDoor = true;
    this.endDoorRequest(now);
    this.comfortFinger = undefined;
    this.comfortCalm?.();
    this.waiting.clear();
    this.climbing.clear();
    this.walkTaps.clear();
    const cats = { naval: this.actor('naval'), misia: this.actor('misia') };
    const landing = (cat: CatActor, other?: Point): Point => {
      const perch = cat.getPerch();
      const from = cat.getPosition();
      const area = AREAS[cat.name];
      if (perch === 'box' || perch === 'box-top') {
        return boxLanding(from, BOX_LAUNCH[cat.name].at, other, area) ?? TO_KITCHEN.floor[cat.name];
      }
      return (
        walkTarget(perch === 'sill' ? SILL.floor : SHELF_FLOOR, from, other, area) ??
        TO_KITCHEN.floor[cat.name]
      );
    };
    leaveThroughDoor(
      cats,
      TO_KITCHEN,
      this.active,
      (cat) => AREAS[cat],
      landing,
      () => {
        gameSound.roomPaused('kitchen');
        this.sys.sleep();
        this.scene.run(SceneKey.Kitchen, {
          from: SceneKey.Room,
          active: this.active,
          selected: this.doorCatSelected,
          masks: this.masks,
        } satisfies DoorArrival);
      },
    );
  }

  private endDoorRequest(now: number): void {
    if (!this.doorRequested) {
      return;
    }
    this.doorRequested = false;
    this.doorAskedBeat = undefined;
    this.apply(this.story.report({ kind: 'door-request-ended' }, now));
  }

  private readonly onTap = (pointer: Phaser.Input.Pointer): void => {
    // Only a tap or its primary-click equivalent plays; touch reports button 0.
    if (pointer.button !== 0 || (KITCHEN_ENABLED && (!this.sys.isActive() || this.crossingDoor))) {
      return;
    }
    const now = this.playClock.now();
    if (this.story.current().id === 'free-play') {
      this.apply(this.story.report({ kind: 'free-play-touch' }, now));
    }
    // Every touch-down is a tap of its own, judged against the frame on
    // screen: a resting palm costs at most one stray tap when it lands and
    // never blocks later taps; of two fingers landing together the later one
    // wins, which is harmless in a game without failure.
    const point = { x: pointer.worldX, y: pointer.worldY };
    const drawn = this.drawn.get();
    // The furniture by the dresser where it is drawn now (the basket also
    // while it slides aside).
    if (this.dresser) {
      this.updateFurniture(this.dresser.staging());
    }
    const cats = this.cats.map((cat) => ({
      name: cat.name,
      position: cat.getPosition(),
      rig: cat.rig,
      depth: cat.depth(),
      // As drawn in the frame on screen, squash of a hop included.
      parts: drawn[cat.name],
      lying: cat.isLying(),
      masks: this.masks[cat.name],
    }));
    const props = this.props?.spots() ?? [];
    const others = [...this.helenkaArt(), ...this.furniture, ...(this.keepsake?.spots() ?? [])];
    // What is painted under the finger, if anything is.
    const painted = drawnHit(point, cats, props, others);
    if (
      this.kitchenDoorReady &&
      doorHit(point, KITCHEN_LAYOUT.livingRoomDoor) &&
      (!painted || painted.depth < KITCHEN_DOOR_DEPTH)
    ) {
      if (!this.doorRequested) {
        this.cancelYarnPlay();
        this.doorRequested = true;
        gameSound.doorOpened();
        this.tryDoor(now);
      }
      return;
    }
    const tapped = resolveTap(point, cats, props, others);
    if (tapped.kind === 'cat') {
      this.doorCatSelected = true;
    }
    const result = this.inView(tapped, this.active);
    // Near the dresser, the box, the sun patch or the bowl the story may own the tap.
    const { masks } = this.furnitureSource;
    const boxShift = this.props?.boxShift() ?? 0;
    const told =
      this.sceneTap(result, point, painted) ??
      boxTap(storyTap(result, point, DRESSER_ZONE), point, {
        ...BOX_ZONE,
        x: BOX_ZONE.x + boxShift,
      });
    const storyTapOwnsPoint = this.story.handlesTap(told);
    if (
      this.windupMouse &&
      !painted &&
      tapped.kind !== 'cat' &&
      !storyTapOwnsPoint &&
      !paintedAt(this.bowl?.parts(masks) ?? [], masks, [point.x, point.y]) &&
      this.windupMouse.tap(point)
    ) {
      return;
    }
    let motions = this.motions();
    const box = this.boxRequest(result, point);
    let plan = this.plan(result, box?.cat ?? this.active, motions, box?.kind);
    if (
      this.yarnPlay &&
      (tapped.kind === 'cat' || tapped.kind === 'floor' || movesCat(plan.action))
    ) {
      // The child's movement wins now, before the chase could make the plan wait.
      this.cancelYarnPlay();
      motions = this.motions();
      plan = this.plan(result, box?.cat ?? this.active, motions, box?.kind);
    }
    const { active, action } = plan;
    const thing = tappedThing(result, this.active, motions, action, AREAS);
    // A floor tap predicted to end in a head bump is not noticed now: its
    // walk records it when, and only if, it starts (BumpWalks).
    const predictsBump = thing === 'headbump' && result.kind === 'floor';
    // The one value the tap's time lives in, carried to every notice of the
    // play it starts (see Tap in src/game/play.ts).
    this.tapSeq += 1;
    // Kept as it was made: where its walk may end is worked out when that starts.
    const tap: Tap = {
      result: tapped,
      ...(box && { box: box.kind }),
      at: now,
      predictsBump,
      seq: this.tapSeq,
    };
    // Every other tap keeps the run of the thing it went to going, whatever
    // it then does; only the end of a real interaction counts (tappedThing).
    if (thing && !predictsBump) {
      this.notice(thing, true, tap.at);
    }
    if (storyTapOwnsPoint) {
      this.tapping = pointer;
      try {
        const effects = this.story.tap(told, tap.at, point);
        if (
          this.doorRequested &&
          effects.some(
            ({ kind }) =>
              kind === 'tap-kept' || kind === 'chase' || kind === 'bite' || kind === 'share',
          )
        ) {
          this.endDoorRequest(tap.at);
        }
        this.apply(effects);
      } finally {
        this.tapping = undefined;
      }
      return;
    }
    // The toy box: on its drawing, or near it on the bare wall, where the
    // story takes nothing (the dresser's zone, scene 2, stays as it is).
    if (this.keepsake?.takes(tapped, point, painted !== undefined) === true) {
      this.tapToy();
      return;
    }
    if (active !== this.active) {
      this.active = active;
      // The story hears of it (a pick line naming the other cat is dropped).
      this.apply(this.story.report({ kind: 'active-cat', cat: active }, tap.at));
    }
    const busy = actionCat(action);
    const moves = movesCat(action);
    if ((moves || result.kind === 'floor') && !this.waiting.isTaken(busy ?? active)) {
      this.endDoorRequest(tap.at);
    }
    if (
      busy &&
      ((this.walksWait() && moves) ||
        this.scripted.has(busy) ||
        this.claimed.has(busy) ||
        this.waiting.isTaken(busy))
    ) {
      // During the story's turn a movement tap for either cat is answered at
      // once (voice, happy look) and becomes its movement intent, carried out
      // when the turn is over; a cat at work (or claimed for a step) answers
      // a tap on itself the same way and leaves its intent alone. A cat the
      // story has taken over keeps none (TapQueue rule 5).
      this.actor(busy).cheer();
      gameSound.catTapped(busy);
      if (moves) {
        this.waiting.intend(busy, tap);
      }
      return;
    }
    // A newer movement tap for the cat: an older intent is done with, even if
    // this one comes to nothing.
    if (busy && moves) {
      this.waiting.started(busy, tap);
      // Nor does an older walk still under way resume after a step any more.
      const walking = this.walkTaps.get(busy);
      if (walking && walking.seq < tap.seq) {
        this.walkTaps.delete(busy);
      }
    }
    this.execute(action, tap);
  };

  /**
   * A tap on the sun patch (scene 5), the bowl (scene 6) or the rug (scene 7),
   * if the story now takes such taps and this is one; `painted`: the frontmost drawing under
   * the finger.
   */
  private sceneTap(
    result: TapResult,
    point: Point,
    painted: { readonly result: TapResult; readonly depth: number } | undefined,
  ): StoryTap | undefined {
    const { masks } = this.furnitureSource;
    const bowl = this.bowl?.drawn();
    if (bowl && this.story.handlesTap({ kind: 'bowl' })) {
      const eater = this.eaterAt(point, bowl);
      const covered = coversBowl(painted, this.bowl?.drawnDepth() ?? 0, eater);
      const drawn = paintedAt(this.bowl?.parts(masks) ?? [], masks, [point.x, point.y]);
      const tap = bowlTap(result, point, bowl, { drawn, painted: painted !== undefined, covered });
      if (tap) {
        return tap;
      }
    }
    if (this.patch?.shown() && this.story.handlesTap({ kind: 'sun-patch' })) {
      const drawn = paintedAt(this.patch.parts(masks), masks, [point.x, point.y]);
      return patchTap(result, point, this.patch.rect(), { drawn, painted: painted !== undefined });
    }
    if (this.story.handlesTap({ kind: 'rug' })) {
      // The empty bowl answers no taps, but it is no rug either.
      const onBowl = paintedAt(this.bowl?.parts(masks) ?? [], masks, [point.x, point.y]);
      return rugTap(ROOM_LAYOUT, result, point, painted !== undefined || onBowl);
    }
    return undefined;
  }

  /** The child's cat if it eats from the bowl now and its lowered head is under the finger. */
  private eaterAt(point: Point, bowl: Rect): CatName | undefined {
    const child = this.bowlCats()?.child;
    const eats = child?.holds('eat') && mouthAtBowl(child.mouth(), bowl);
    if (!child || !eats) {
      return undefined;
    }
    const { name, rig } = child;
    return headAt(rig, this.drawn.get()[name], this.masks[name], point) ? name : undefined;
  }

  /**
   * What no walk of free play may end in front of, while the story has the
   * companion seated (scene 6): the bowl (its place, before it stands there)
   * and the companion's seat, whatever the companion does there. After the
   * scene the empty bowl is in nobody's way.
   */
  private view(): InView {
    return this.seated === undefined
      ? {}
      : { bowl: this.bowl?.rect() ?? bowlRect(BOWL_X), seat: SEAT };
  }

  /** A floor tap of `cat` as its walk may end (view). */
  private inView(result: TapResult, cat: CatName): TapResult {
    return result.kind === 'floor'
      ? { kind: 'floor', point: besideView(result.point, this.view(), AREAS[cat]) }
      : result;
  }

  /** One cat has the cardboard box, roof included, until its jump away lands. */
  private boxOccupant(): CatActor | undefined {
    return this.cats.find((cat) => cat.reservesBox());
  }

  /** The roof, opening and side walls have their own replies. */
  private boxRequest(
    result: TapResult,
    point: Point,
  ): { readonly kind: NonNullable<Tap['box']>; readonly cat: CatName } | undefined {
    const onBox = result.kind === 'prop' && result.prop === 'box';
    const available = this.cats.some((cat) => !this.waiting.isTaken(cat.name));
    const occupant = this.boxOccupant();
    if (onBox && this.props?.boxTopAt(point)) {
      const roofFree = !occupant || occupant.getPerch() === 'box-top';
      return this.hiding === undefined && available && roofFree
        ? { kind: 'top', cat: this.active }
        : undefined;
    }
    if (occupant) {
      if (occupant.getPerch() === 'box-top') {
        return onBox ? { kind: 'top', cat: occupant.name } : undefined;
      }
      if (!this.boxPlayOpen || occupant.getPerch() !== 'box') {
        return undefined;
      }
      const onCat = result.kind === 'cat' && result.cat === occupant.name;
      return onBox || onCat ? { kind: 'leave', cat: occupant.name } : undefined;
    }
    if (!onBox || !available) {
      return undefined;
    }
    return this.boxPlayOpen && this.props?.boxOpeningAt(point)
      ? { kind: 'enter', cat: this.active }
      : undefined;
  }

  /** planTap, with every end it plans kept clear of what must stay in view (clearEnd). */
  private plan(
    result: TapResult,
    active: CatName,
    motions: Readonly<Record<CatName, CatMotion>>,
    boxRequest?: Tap['box'],
  ): TapPlan {
    const me = motions[active];
    const them = motions[otherName(active)];
    const other = offFloor(them) ? undefined : them.destination;
    const launch = BOX_LAUNCH[active].at;
    const fromBox = (this.boxPlayOpen && me.onBox === true) || me.elevated === 'box-top';
    const request = boxRequest === 'top' && this.hiding !== undefined ? undefined : boxRequest;
    const box = {
      request,
      launch,
      landing: fromBox ? boxLanding(me.position, launch, other, AREAS[active]) : undefined,
    };
    const plan = planTap(result, active, motions, AREAS, SILL, box, SHELF_FLOOR);
    const { action } = plan;
    const clear = (end: Point): Point | undefined =>
      clearEnd(end, this.view(), other, AREAS[active]);
    const none: TapPlan = { active: plan.active, action: { kind: 'none' } };
    if (action.kind === 'walk' || action.kind === 'climb') {
      const target = clear(action.target);
      return target ? { ...plan, action: { ...action, target } } : none;
    }
    if (action.kind === 'descend') {
      const landing = clear(action.landing);
      return landing ? { ...plan, action: { ...action, landing } } : none;
    }
    return plan;
  }

  private motions(): Record<CatName, CatMotion> {
    return { naval: motion(this.actor('naval')), misia: motion(this.actor('misia')) };
  }

  /**
   * Carries out a planned tap. Returns whether the cat it concerns now does
   * something (walks, jumps or reacts), so a landing does not also settle it.
   * `tap`: the tap the action comes from, with the time it was made at.
   */
  private execute(action: TapAction, tap: Tap): boolean {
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
        return this.walk(this.actor(action.cat), action.target, tap);
      case 'box-enter': {
        const cat = this.actor(action.cat);
        this.climbing.delete(cat.name);
        return this.walk(cat, BOX_LAUNCH[cat.name].at, tap, action.top ? 'box-top' : 'box');
      }
      case 'perch-jump': {
        this.waiting.started(action.cat, tap);
        return this.jumpToPerch(this.actor(action.cat), action.perch, tap);
      }
      case 'climb': {
        const cat = this.actor(action.cat);
        const here = cat.getPosition();
        if (
          Math.hypot(action.target.x - here.x, action.target.y - here.y) < 1 &&
          !cat.isWalking()
        ) {
          // Already below the window: straight up.
          const earlier = this.climbing.get(action.cat) ?? [];
          this.climbing.delete(action.cat);
          this.waiting.started(action.cat, tap);
          this.jumpUp(cat, [...earlier, tap]);
          return true;
        }
        if (this.walk(cat, action.target, tap)) {
          this.climbing.set(action.cat, [...(this.climbing.get(action.cat) ?? []), tap]);
          return true;
        }
        return false;
      }
      case 'descend': {
        const cat = this.actor(action.cat);
        // A floor or prop tap can carry on from the landing; an explicit
        // request to leave the box ends with the hop out.
        this.waiting.started(action.cat, tap);
        const after = action.after.kind === 'none' ? undefined : tap;
        cat.jumpTo(action.landing, 'floor', () => this.landed(cat, after));
        return true;
      }
      case 'prop': {
        // The prop's answer counts once it is over (rolled, landed, wobbled),
        // for the run of this tap.
        const prop = action.prop;
        if (prop === 'box' && this.boxOccupant()) {
          return false;
        }
        this.props?.tap(prop, action.point, () => {
          this.notice(prop, false, tap.at);
        });
        if (prop === 'yarn' && this.story.current().id === 'free-play') {
          const cat = this.actor(this.active);
          if (KITCHEN_ENABLED && this.props && tap.seq === this.tapSeq) {
            this.startYarnPlay(cat, this.props);
          } else if (cat.isIdle()) {
            cat.cheer();
          }
        }
        return false;
      }
      case 'wait': {
        // Heard: the waiting cat answers with its voice, as a tapped cat
        // does, and (on the ground) turns towards where the tap sends it; it
        // moves only when its turn comes.
        const cat = this.actor(action.cat);
        gameSound.catTapped(action.cat);
        // Kept with the time it was made at, for whatever it starts later.
        this.waiting.intend(action.cat, tap);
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

  /** One approach to the child's roll. Never keep it as a waiting movement. */
  private startYarnPlay(cat: CatActor, props: RoomProps): void {
    const previous = this.yarnPlay;
    const other = this.actor(otherName(cat.name));
    if (
      (!cat.isReadyForToy() && previous?.cat !== cat) ||
      cat.getPerch() !== 'floor' ||
      cat.isLying() ||
      other.isWalking() ||
      other.isJumping() ||
      this.doorRequested ||
      this.walksWait() ||
      this.scripted.size > 0 ||
      this.claimed.size > 0 ||
      this.cats.some(({ name }) => this.waiting.has(name) || this.waiting.isTaken(name))
    ) {
      this.cancelYarnPlay();
      if (cat.isIdle()) {
        cat.cheer();
      }
      return;
    }
    const obstacle = other.getPerch() === 'floor' ? other.getPosition() : undefined;
    const plan = yarnCatch(cat.name, cat.getPosition(), obstacle, props.yarnTarget());
    if (!plan) {
      this.cancelYarnPlay();
      cat.cheer();
      return;
    }
    if (previous?.phase === 'batting') {
      cat.endStep();
    }
    const play: YarnPlay = { cat, plan, phase: 'approaching' };
    this.yarnPlay = play;
    this.yarnApproach(play, plan.route);
  }

  private yarnApproach(play: YarnPlay, [next, ...rest]: readonly Point[]): boolean {
    if (this.yarnPlay !== play) {
      return false;
    }
    const { cat, plan } = play;
    if (next) {
      const { x, y } = cat.getPosition();
      if (Math.hypot(next.x - x, next.y - y) < 1) {
        return this.yarnApproach(play, rest);
      }
      cat.walkTo(
        next,
        () => this.yarnApproach(play, rest),
        undefined,
        () => {
          if (this.yarnPlay === play) {
            this.yarnPlay = undefined;
          }
        },
      );
      return true;
    }
    cat.stopWalk();
    cat.face(plan.facing);
    play.phase = 'ready';
    return this.updateYarnPlay();
  }

  private updateYarnPlay(): boolean {
    const play = this.yarnPlay;
    const props = this.props;
    if (play?.phase === 'settling' && play.cat.isIdle()) {
      this.yarnPlay = undefined;
    }
    if (!props || play?.phase !== 'ready' || props.isYarnMoving()) {
      return false;
    }
    const { cat, plan } = play;
    play.phase = 'batting';
    cat.hold(
      YARN_PAW_POSE,
      90,
      () => {
        play.phase = 'settling';
        cat.endStep();
      },
      () => {
        props.batYarn(plan.end);
      },
    );
    return true;
  }

  private cancelYarnPlay(): void {
    const play = this.yarnPlay;
    this.yarnPlay = undefined;
    if (play?.phase === 'approaching') {
      play.cat.stopWalk();
    } else if (play?.phase === 'batting') {
      play.cat.endStep();
    }
  }

  /** Plans a remembered tap of `cat` again, now that its turn has come. */
  private replay(cat: CatActor, tap: Tap): { action: TapAction; started: boolean } {
    // Worked out again: the bowl or the companion may have come since the tap.
    const result = this.inView(tap.result, cat.name);
    const { action } = this.plan(result, cat.name, this.motions(), tap.box);
    return { action, started: this.execute(action, tap) };
  }

  /**
   * Hands the turn to the cat's remembered tap, if it has one. During the
   * story's turn nothing is handed out (TapQueue keeps it until the turn is
   * over). Returns whether the cat now does something.
   */
  private release(cat: CatActor): boolean {
    const tap = this.waiting.turn(cat.name, this.walksWait());
    return tap ? this.replay(cat, tap).started : false;
  }

  /**
   * A scripted movement (a step of the story, making room for one) takes a
   * cat that was on its way to the windowsill: the latest tap that sent it
   * there is remembered again, unless a newer tap already waits, so it is
   * taken up once the cat's turn comes back instead of vanishing.
   */
  private suspendClimb(cat: CatActor): void {
    const climb = this.climbing.get(cat.name);
    this.climbing.delete(cat.name);
    const latest = climb?.[climb.length - 1];
    if (latest) {
      this.waiting.intend(cat.name, latest);
    }
  }

  /**
   * Jumps a cat standing below the window onto the windowsill; `taps`: the
   * sill taps that sent it, oldest first, each counted for its own time once
   * it has landed.
   */
  private jumpUp(cat: CatActor, taps: readonly Tap[]): void {
    cat.jumpTo(SILL.seat, 'sill', () => {
      for (const tap of taps) {
        this.notice('sill', false, tap.at);
      }
      return this.landed(cat);
    });
  }

  /**
   * A jump has ended. A tap the cat got while in the air comes first (it
   * replaces `after`, the floor tap a jump down was for); if the cat does not
   * go on with anything, the other cat's remembered tap gets its turn.
   * Returns whether the cat goes on with something.
   */
  private landed(cat: CatActor, after?: Tap): boolean {
    if (this.doorRequested) {
      return false;
    }
    // During the story's turn both are kept for when it is over.
    const tap = this.waiting.turn(cat.name, this.walksWait(), after);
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
  private walk(walker: CatActor, target: Point, tap: Tap, box?: 'box' | 'box-top'): boolean {
    const other = this.other(walker);
    if (!other) {
      return false;
    }
    // Off the floor (on the windowsill, in the box) the other cat is out of the way.
    const obstacle = other.getPerch() === 'floor' ? other.getPosition() : undefined;
    const from = walker.getPosition();
    const area = AREAS[walker.name];
    const route = box
      ? boxApproach(from, target, obstacle, area, box === 'box-top' ? BOX_TOP : undefined)
      : walkRoute(from, target, obstacle ? [obstacle] : [], area);
    if (!route) {
      walker.cheer();
      gameSound.catTapped(walker.name);
      return false;
    }
    const end = route.points[route.points.length - 1];
    // A walk cut short hides nothing either.
    if (!end || (!route.reached && hides(end, this.view()))) {
      // Nowhere to go without coming too close: no walk at all (not even a
      // march on the spot). A resting cat turns towards the tap; a walking cat
      // keeps the walk it has, whose end releases a waiting cat as usual.
      if (!walker.isWalking() && target.x !== walker.getPosition().x) {
        walker.face(target.x < walker.getPosition().x ? -1 : 1);
      }
      return false;
    }
    // It moves for this tap now: an intent no newer than it is done with.
    this.waiting.started(walker.name, tap);
    if (box && Math.hypot(from.x - end.x, from.y - end.y) < 1) {
      return this.jumpToPerch(walker, box, tap);
    }
    this.walkTaps.set(walker.name, tap);
    this.walkLegs(walker, other, route.points, route.reached, tap, box);
    // The walk has started (any earlier one of this cat was cut short just
    // now): it owns its tap's head-bump prediction from here on.
    this.bumpWalks.started(walker.name, tap.at, tap.predictsBump === true);
    return true;
  }

  private walkLegs(
    walker: CatActor,
    other: CatActor,
    [next, ...rest]: readonly Point[],
    reached: boolean,
    tap: Tap,
    box?: 'box' | 'box-top',
  ): void {
    if (!next) {
      return;
    }
    walker.walkTo(
      next,
      () => {
        if (rest.length > 0) {
          this.walkLegs(walker, other, rest, reached, tap, box);
          return true;
        }
        return this.arrived(walker, other, reached, tap, box);
      },
      undefined,
      // Cut short by another motion: no head bump from this walk.
      () => {
        this.forgetWalkTap(walker.name, tap);
        this.bumpWalks.ended(walker.name, false, tap.at);
      },
    );
  }

  /**
   * A walk has ended. A cat on its way to the windowsill that got there
   * jumps up (its turn goes on until it lands). Otherwise (see afterWalk in
   * src/game/play.ts): a tap the other cat was waiting with is carried out
   * now; else, if the walk reached its target, the walker may go on to a head
   * bump; a walk cut short just stops. Returns whether the walker goes on
   * with something. `tap`: the tap the walk came from.
   */
  /** A walk for `tap` is over or cut short: it is no longer the tap the cat walks for. */
  private forgetWalkTap(cat: CatName, tap: Tap): void {
    if (this.walkTaps.get(cat) === tap) {
      this.walkTaps.delete(cat);
    }
  }

  private arrived(
    walker: CatActor,
    other: CatActor,
    reached: boolean,
    tap: Tap,
    box?: 'box' | 'box-top',
  ): boolean {
    if (box && this.jumpToPerch(walker, box, tap)) {
      this.forgetWalkTap(walker.name, tap);
      this.bumpWalks.ended(walker.name, false, tap.at);
      return true;
    }
    const climb = this.climbing.get(walker.name);
    this.climbing.delete(walker.name);
    if (climb !== undefined && reached) {
      // Up onto the sill: a jump is never cut short, so the tap is done with.
      this.forgetWalkTap(walker.name, tap);
      this.jumpUp(walker, climb);
      return true;
    }
    const next = afterWalk(reached, this.waiting.has(other.name));
    if (next === 'greet' && this.approachForHeadbump(walker, other, tap)) {
      // Stepping to the head bump; it settles the prediction itself. The tap
      // stays the walk's until the approach and the bump are over, so a
      // story turn beginning on the approach puts it back (beginTurn).
      return true;
    }
    // The walk ends here without a head bump.
    this.forgetWalkTap(walker.name, tap);
    this.bumpWalks.ended(walker.name, false, tap.at);
    if (next === 'release') {
      this.release(other);
    }
    return false;
  }

  /** Lands on a free perch and hands the turn on just like the hop onto the sill. */
  private jumpToPerch(cat: CatActor, perch: Exclude<Perch, 'floor'>, tap: Tap): boolean {
    if (perch === 'sill') {
      this.jumpUp(cat, [tap]);
      return true;
    }
    if (perch !== 'shelf' && this.boxOccupant()) {
      return false;
    }
    if (perch !== 'shelf') {
      this.props?.steadyBox();
    }
    const at =
      perch === 'shelf' ? SHELF : perch === 'box-top' ? BOX_TOP : boxSeat(ROOM_LAYOUT, cat.name);
    cat.jumpTo(at, perch, () => {
      if (perch === 'shelf') {
        gameSound.jumpEnded(cat.name);
        this.notice('shelf', false, tap.at);
      } else {
        gameSound.boxEntered(cat.name);
        if (perch === 'box-top') {
          this.notice('box', false, tap.at);
        }
      }
      cat.face(perch === 'box-top' ? -1 : 1);
      return this.landed(cat);
    });
    return true;
  }

  /**
   * At the end of a walk next to an idle cat: steps to where the heads touch
   * and starts the head bump. Returns false when there is no head bump.
   * `tap`: the tap whose walk led here; the head bump counts for its time.
   */
  private approachForHeadbump(walker: CatActor, other: CatActor, tap: Tap): boolean {
    const here = walker.getPosition();
    const there = other.getPosition();
    // A cat the story has seated (scene 6) stays as it sits: no greeting.
    if (
      other.getPerch() !== 'floor' ||
      !other.isIdle() ||
      this.scripted.has(other.name) ||
      !canHeadbump(here, there)
    ) {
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
        if (!other.isIdle() || this.waiting.has(other.name)) {
          // No second greeting: only hand over a waiting turn.
          return this.arrived(walker, other, false, tap);
        }
        this.bumpWalks.ended(walker.name, true, tap.at);
        // The head bump counts once it is over, when both cats have come to
        // rest, for the run of the tap that walked the cat here; then the tap
        // is done with.
        let moving = 2;
        const settled = (): void => {
          moving -= 1;
          if (moving === 0) {
            this.forgetWalkTap(walker.name, tap);
            this.notice('headbump', false, tap.at);
          }
        };
        walker.headbump(towards, settled);
        other.headbump(towards === 1 ? -1 : 1, settled);
        gameSound.catsHeadbump(walker.name, other.name);
        return true;
      },
      towards,
      // Cut short on the step to the head bump: no head bump after all (a
      // story turn has put the tap back first; replayed, its walk predicts
      // the bump afresh).
      () => {
        this.forgetWalkTap(walker.name, tap);
        this.bumpWalks.ended(walker.name, false, tap.at);
      },
    );
    return true;
  }

  // -------------------------------------------------------------------------
  // Scene 2: the glasses. What happens comes from src/game/glasses.ts.

  /** Naval pushes the basket aside, whichever cat the child plays. */
  private pushBasket(): void {
    const naval = this.actor('naval');
    const stance = contactStance(
      'naval',
      pushStance(ROOM_LAYOUT, catReach('naval', naval.rig), AREAS.naval),
      PUSH_POSES,
    );
    this.sendOnStep(naval, stance, 'contact', () => {
      naval.hold('push', PUSH_LEAN, () => {
        gameSound.basketPushed();
        this.dresser?.pushBasket(() => {
          const dresser = this.dresser;
          if (dresser) {
            this.updateFurniture(dresser.staging());
          }
          this.apply(this.story.report({ kind: 'basket-pushed' }, this.playClock.now()));
          // He steps back out of Misia's way; then his step is over.
          this.sendOnStep(
            naval,
            watchStance(ROOM_LAYOUT, catReach('naval', naval.rig), AREAS.naval),
            'free',
            () => {
              this.endStep(naval);
            },
          );
        });
      });
    });
  }

  /**
   * Misia reaches under the dresser, comes out with the glasses and carries
   * them to Mrs Helenka, whichever cat the child plays.
   */
  private fetchGlasses(): void {
    const misia = this.actor('misia');
    const reach = catReach('misia', misia.rig);
    const fetch = contactStance('misia', fetchStance(ROOM_LAYOUT, reach, AREAS.misia), FETCH_POSES);
    this.sendOnStep(misia, fetch, 'contact', () => {
      gameSound.catCrawls('misia');
      misia.hold('reach-under', REACH_UNDER, () => {
        gameSound.glassesPicked();
        misia.setCarrying(true);
        this.carrier = misia;
        // In her mouth: the glasses' grip on her mouth anchor, in front of her lip.
        this.dresser?.pickUp(() => ({
          at: misia.mouth(),
          facing: misia.facing(),
          depth: misia.drawnDepth() + CARRIED_DEPTH,
        }));
        const dresser = this.dresser;
        if (dresser) {
          this.updateFurniture(dresser.staging());
        }
        // She comes up with them in `carry`, then walks over in the carry gait.
        misia.hold('carry', CARRY_LIFT, () => {
          this.offerGlasses(misia, reach);
        });
      });
    });
  }

  /**
   * Where Mrs Helenka's hand holds the glasses at the hand-over: from where
   * she stands and the way she faces when she takes them, worked out now.
   */
  private handOverHand(): Point | undefined {
    const helenka = this.helenka;
    return helenka && handAtHandOver(HELENKA_ART, helenka.getPosition(), HAND_OVER_FACING);
  }

  /**
   * Misia carries the glasses to Mrs Helenka's hand and holds them up; they
   * are delivered only once Mrs Helenka stands ready to take them (facing
   * the hand-over side, no turn or pose change under way) and Misia still
   * stands at the stance for the hand as it is then; until then she waits
   * and checks again every STEP_RETRY ms, walking over again if the hand
   * has moved.
   */
  private offerGlasses(misia: CatActor, reach: number): void {
    const stance = (): Stance =>
      contactStance(
        'misia',
        handOverStance(this.handOverHand() ?? misia.getPosition(), reach, AREAS.misia),
        HAND_OVER_POSES,
      );
    const deliver = (): void => {
      if (this.carrier !== misia) {
        return;
      }
      if (!atStance(misia.getPosition(), stance().at, 'contact')) {
        this.offerGlasses(misia, reach);
        return;
      }
      if (this.helenka && !this.helenka.readyToTake()) {
        this.time.delayedCall(STEP_RETRY, deliver);
        return;
      }
      this.apply(this.story.report({ kind: 'glasses-delivered' }, this.playClock.now()));
    };
    this.sendOnStep(misia, stance, 'contact', () => {
      // She stands holding them up to the hand, then they are delivered.
      misia.hold('carry', CARRY_OFFER, deliver);
    });
  }

  /** The glasses pass from Misia's mouth to Mrs Helenka's hand; Misia's step is over. */
  private handGlassesOver(): void {
    const carrier = this.carrier;
    this.carrier = undefined;
    carrier?.setCarrying(false);
    const helenka = this.helenka;
    const dresser = this.dresser;
    if (!helenka || !dresser) {
      if (carrier) {
        this.endStep(carrier);
      }
      return;
    }
    // Into her near hand (she eases into `take`): grip on her hold-near anchor.
    dresser.handTo(
      () => ({
        at: helenka.hand(),
        facing: helenka.facing(),
        depth: helenka.drawnDepth() - IN_HAND_DEPTH,
      }),
      () => {
        this.awaitingClear = true;
        if (!carrier) {
          return;
        }
        // The last part of Misia's step: she steps clear of the glasses in
        // the hand (as they hang once Mrs Helenka holds them in `take`), so
        // nothing covers them; then her step is over.
        // Worked out from how she holds them now, at every (re)plan.
        const away = (): Stance =>
          stepAwayStance(
            carrier.getPosition(),
            dresser.heldRectAt(
              handAtHandOver(HELENKA_ART, helenka.getPosition(), helenka.facing()),
              helenka.facing(),
            ),
            [asideRect(ROOM_LAYOUT, 'basket')],
            (at) => catBodyBox(at, 'misia', carrier.rig),
            AREAS.misia,
          );
        this.sendOnStep(carrier, away, 'free', () => {
          this.endStep(carrier);
        });
      },
    );
  }

  // -------------------------------------------------------------------------
  // Scenes 3 and 4: sun and gust, comforting. What happens comes from
  // src/game/sun.ts.

  /** Where Mrs Helenka's stroking (near) hand is along the floor, while she is in the room. */
  private strokingHandX(): number | undefined {
    const helenka = this.helenka;
    if (!helenka?.isShown()) {
      return undefined;
    }
    return helenka.getPosition().x + helenka.facing() * STROKE_HANDS.near.x;
  }

  /**
   * The cats her stroking hand reaches now, where she stands (scene 3): the
   * cats may have moved while she walked over, or be up on the windowsill
   * or in the air (strokedCats).
   */
  private strokedNow(): CatName[] {
    const helenka = this.helenka;
    if (!helenka?.isShown()) {
      return [];
    }
    return strokedCats(
      this.cats.map((cat) => ({
        name: cat.name,
        at: cat.getPosition(),
        facing: cat.facing(),
        onFloor: cat.getPerch() === 'floor' && !cat.isJumping(),
        drawn: { rig: cat.rig, pose: cat.shownPose() },
      })),
      helenka.getPosition(),
      helenka.facing(),
      STROKE_HANDS,
      this.active,
    );
  }

  /**
   * The gust startles the companion: the cat the child does not play at
   * this moment, fixed from now on (the story hears its name at once). From
   * this moment the story has it (TapQueue rule 5): whatever it was on its
   * way to do for the child (a walk, a kept tap, the floor tap a jump down
   * was for, landing later) is dropped and refused until the comforting is
   * over. It gets a step of its own: it starts (`scared`, `cat-startled`;
   * a cat in the air lands first, so the start is always seen), runs to the
   * front of the box and hops in, where it stays in `scared`, ears and eyes
   * showing over the box's front edge, until the comforting (scene 4). One
   * on the windowsill starts up there and jumps down on its way.
   */
  private startHide(): void {
    const cat = this.cats.find((candidate) => candidate.name !== this.active);
    if (!cat) {
      return;
    }
    this.hiding = cat.name;
    // The story has this cat now, before any turn begins or jump lands.
    this.waiting.takeOver(cat.name);
    this.apply(
      this.story.report({ kind: 'companion-hiding', cat: cat.name }, this.playClock.now()),
    );
    this.requestStep([cat.name], () => {
      this.walkTaps.delete(cat.name);
      this.climbing.delete(cat.name);
      this.scripted.add(cat.name);
      const run = (): void => {
        const roofCat = this.other(cat);
        if (roofCat?.getPerch() === 'box-top') {
          if (roofCat.isJumping()) {
            this.time.delayedCall(STEP_RETRY, run);
            return;
          }
          // Land beside the take-off point, around the companion's scared pose.
          // The companion cannot make room until the roof has cleared.
          const area = AREAS[roofCat.name];
          const beside = comfortStance(BOX_LAUNCH[cat.name].at, MIN_CAT_GAP, area);
          const blocker = cat.getPerch() === 'floor' ? cat.getPosition() : undefined;
          const landing = boxLanding(roofCat.getPosition(), beside.at, blocker, area);
          if (landing) {
            this.scripted.add(roofCat.name);
            roofCat.jumpTo(landing, 'floor', () => {
              this.scripted.delete(roofCat.name);
              run();
              return false;
            });
          }
          return;
        }
        this.sendOnStep(
          cat,
          () => boxLaunch(ROOM_LAYOUT, AREAS[cat.name]),
          'free',
          () => {
            cat.jumpTo(boxSeat(ROOM_LAYOUT, cat.name), 'box', () => {
              gameSound.boxEntered(cat.name);
              // In the box, facing the room, ears flat and eyes wide.
              cat.face(1);
              cat.stay('scared');
              this.claimed.clear();
              // Its step is over, but it stays the story's (scripted) until
              // the comforting is over.
              this.turnPartOver(cat.name);
              this.apply(this.story.report({ kind: 'companion-hidden' }, this.playClock.now()));
              return true;
            });
          },
        );
      };
      // A jump is never cut short: the start comes once it has landed.
      const startle = (): void => {
        if (cat.isJumping()) {
          this.time.delayedCall(STEP_RETRY, startle);
          return;
        }
        gameSound.catStartled(cat.name);
        cat.hold('scared', SunShow.startle, run);
      };
      startle();
    });
  }

  /**
   * Scene 4: the child's cat walks to the box (whichever cat the child
   * plays, from wherever it is) and lies down beside it, facing it
   * (`sleep` stands in for lying down), and purrs deep (`cat-purr-deep`,
   * louder while the finger that tapped the box stays down, and the purr
   * goes on up to ComfortTiming.holdLonger longer while it does; released
   * or cancelled, it settles to the softer level at once). Then the
   * companion hops out of the box in front of it, the child's cat gets up
   * and both bump heads, then both are happy; free play goes on (sunny).
   */
  private startComfort(): void {
    const name = this.hiding;
    if (!name) {
      this.apply(this.story.report({ kind: 'comforted' }, this.playClock.now()));
      return;
    }
    const hider = this.actor(name);
    const child = this.other(hider);
    if (!child) {
      return;
    }
    const landing = boxLaunch(ROOM_LAYOUT, AREAS[hider.name]).at;
    // The head bump: the companion on the left facing right, the child's
    // cat on the right facing left.
    const gap = headContact(bumping(hider), bumping(child), 0) ?? MIN_CAT_GAP;
    const stance = comfortStance(landing, gap, AREAS[child.name]);
    // The story has the child's cat now too (TapQueue rule 5): a tap it was
    // kept to do, or the floor tap a jump down was for, never sends it away
    // from the box once the head bump is over.
    this.waiting.takeOver(child.name);
    // Only the press that tapped the box extends the purr, while it lasts.
    const finger = this.comfortFinger;
    const held = (): boolean =>
      finger !== undefined &&
      this.comfortFinger === finger &&
      finger.press.held({
        id: finger.pointer.id,
        downTime: finger.pointer.downTime,
        isDown: finger.pointer.isDown,
        canceled: finger.pointer.wasCanceled,
        buttons: finger.pointer.buttons,
      });
    this.requestStep([child.name, hider.name], () => {
      this.sendOnStep(child, stance, 'contact', () => {
        const deep = held();
        gameSound.comfortPurr(deep);
        // The louder purr lasts only while that press does: its release or
        // cancellation settles it to its softer level at once (onRelease);
        // the check every STEP_RETRY ms catches a press that ends unseen.
        const calm = (): void => {
          if (this.comfortCalm !== calm) {
            return;
          }
          this.comfortCalm = undefined;
          gameSound.comfortPurrCalm();
        };
        const settle = (): void => {
          if (this.comfortCalm !== calm) {
            return;
          }
          if (held()) {
            this.time.delayedCall(STEP_RETRY, settle);
            return;
          }
          calm();
        };
        if (deep) {
          this.comfortCalm = calm;
          settle();
        }
        const lyingSince = this.playClock.now();
        const purrOn = (): void => {
          // The finger still down: the purr goes on a little longer.
          if (
            held() &&
            this.playClock.now() - lyingSince < ComfortTiming.lie + ComfortTiming.holdLonger
          ) {
            this.time.delayedCall(STEP_RETRY, purrOn);
            return;
          }
          // The companion's jump ends the purr: nothing left to settle.
          if (this.comfortCalm === calm) {
            this.comfortCalm = undefined;
          }
          gameSound.comfortPurrEnded();
          this.comeOut(child, hider, landing);
        };
        child.hold('sleep', ComfortTiming.lie, purrOn);
      });
    });
  }

  /** The companion hops out of the box; both cats bump heads, then are happy (scene 4). */
  private comeOut(child: CatActor, hider: CatActor, landing: Point): void {
    hider.jumpTo(landing, 'floor', () => {
      hider.hold('stand', ComfortTiming.getUp, () => {});
      child.hold('stand', ComfortTiming.getUp, () => {
        let moving = 2;
        const settled = (): void => {
          moving -= 1;
          if (moving === 0) {
            this.comfortHappy(child, hider);
          }
        };
        const towards = child.getPosition().x >= hider.getPosition().x ? 1 : -1;
        hider.headbump(towards, settled);
        child.headbump(towards === 1 ? -1 : 1, settled);
        gameSound.catsHeadbump(hider.name, child.name);
      });
      return true;
    });
  }

  /** Both cats are happy after the head bump; then the room is free play's again (scene 4). */
  private comfortHappy(child: CatActor, hider: CatActor): void {
    child.react();
    hider.react();
    this.time.delayedCall(ComfortTiming.happy, () => {
      this.hiding = undefined;
      this.boxPlayOpen = true;
      this.comfortFinger = undefined;
      // The story lets both cats go: they are the child's to play with again.
      this.waiting.giveBack(hider.name);
      this.waiting.giveBack(child.name);
      this.apply(this.story.report({ kind: 'comforted' }, this.playClock.now()));
      this.endStep(child);
      this.endStep(hider);
    });
  }

  // -------------------------------------------------------------------------
  // Scene 5: the sun patch. What happens comes from src/game/patch.ts.

  /**
   * The tap being handled asked the story to move the cat, now or later: it
   * is the cat's newest movement tap (TapQueue rule 6). A step the story
   * starts by itself, or for a tap it kept (`tap-kept`), leaves the child's
   * newer taps alone.
   */
  private supersede(cat: CatName): void {
    if (this.tapping) {
      this.waiting.supersede(cat, this.tapSeq);
    }
  }

  /** Both cats run to the patch and pounce on it, within one turn of the story. */
  private startChase(lead: 'child' | 'companion'): void {
    const child = this.actor(this.active);
    const companion = this.other(child);
    if (!companion) {
      return;
    }
    const first = lead === 'child' ? child : companion;
    const second = lead === 'child' ? companion : child;
    this.patch?.settle();
    this.supersede(first.name);
    this.supersede(second.name);
    this.requestStep([first.name, second.name], () => {
      this.chase(first, second);
    });
  }

  /**
   * The chase, planned from rest: both cats set off together when they stand
   * on the floor and their ways keep clear of each other (planChase); else
   * (one is up on the windowsill, their ways would cross) one after the
   * other, each as a step of its own. Taps on either meanwhile are answered
   * with its voice and a happy look, so it comes to rest (`claimed`).
   */
  private chase(first: CatActor, second: CatActor): void {
    for (const cat of [first, second]) {
      this.claimed.add(cat.name);
    }
    const resting = [first, second].every((cat) => cat.motion() === 'resting');
    if (!resting) {
      // A landing, a reaction, a walk just stopped: each ends by itself.
      this.time.delayedCall(STEP_RETRY, () => {
        this.chase(first, second);
      });
      return;
    }
    const target = this.patch?.middle() ?? SEAT;
    const plan =
      first.getPerch() === 'floor' && second.getPerch() === 'floor'
        ? planChase(
            {
              naval: this.actor('naval').getPosition(),
              misia: this.actor('misia').getPosition(),
            },
            target,
            AREAS,
          )
        : undefined;
    if (!plan) {
      this.chaseInTurn(first, second, target);
      return;
    }
    let running = 2;
    for (const cat of [first, second]) {
      this.scripted.add(cat.name);
    }
    for (const cat of [first, second]) {
      const spot = catchSpot(target, plan[cat.name], cat.getPosition());
      cat.runTo(spot.launch, () => {
        this.pounce(cat, spot.land, spot.facing, () => {
          running -= 1;
          if (running === 0) {
            this.chaseOver([first, second]);
          }
        });
        return true;
      });
    }
  }

  /** The cats chase one after the other: the first onto the patch, then the second beside it. */
  private chaseInTurn(first: CatActor, second: CatActor, target: Point): void {
    this.claimed.clear();
    const side = nearSide(first.getPosition().x, target);
    const other: Side = side === 'left' ? 'right' : 'left';
    const facing = (which: Side): 1 | -1 => catchSpot(target, which, target).facing;
    this.sendOnStep(first, chaseStance(target, side), 'contact', () => {
      this.pounce(first, first.getPosition(), facing(side), () => {
        // Its part is over: from now on it may be asked to make room.
        this.scripted.delete(first.name);
        first.endStep();
        // Its spot too is judged by where the first stands as it is planned.
        const beside = (): Stance => chaseStance(target, other, first.getPosition());
        this.sendOnStep(second, beside, 'free', () => {
          this.pounce(second, second.getPosition(), facing(other), () => {
            this.chaseOver([first, second]);
          });
        });
      });
    });
  }

  /**
   * The last hop of a chase, onto `to`: the catch counts (and is heard) the
   * moment the paws land, if they really land on the patch (the first to get
   * there; it slips away then); then the cat crouches for a moment.
   */
  private pounce(cat: CatActor, to: Point, facing: 1 | -1, over: () => void): void {
    cat.face(facing);
    cat.jumpTo(to, 'floor', () => {
      gameSound.jumpEnded(cat.name);
      cat.face(facing);
      const patch = this.patch;
      if (patch?.shown() && onPatch(cat.getPosition(), patch.rect())) {
        this.apply(this.story.report({ kind: 'patch-caught' }, this.playClock.now()));
      }
      cat.hold('reach-under', PatchShow.crouch, over);
      return true;
    });
  }

  private chaseOver(cats: readonly CatActor[]): void {
    this.apply(this.story.report({ kind: 'chase-over' }, this.playClock.now()));
    for (const cat of cats) {
      this.endStep(cat);
    }
  }

  // -------------------------------------------------------------------------
  // Scene 6: one bowl. What happens comes from src/game/bowl.ts.

  /** The bowl goes wherever `hand` is drawn, in front of Mrs Helenka. */
  private holdBowl(hand: () => Point | undefined): void {
    const helenka = this.helenka;
    if (!helenka) {
      return;
    }
    this.bowl?.hold(() => ({
      at: hand() ?? helenka.getPosition(),
      depth: helenka.drawnDepth() + BOWL_HELD_DEPTH,
    }));
  }

  /** As she bends down the bowl passes from her near hand to her far one, which reaches the floor. */
  private lowerBowl(): void {
    const helenka = this.helenka;
    if (!helenka) {
      return;
    }
    const since = this.playClock.now();
    this.holdBowl(() => {
      const t = Math.min(1, (this.playClock.now() - since) / HELENKA_POSE_CHANGE);
      const near = helenka.hand();
      const far = helenka.farHand();
      return { x: near.x + (far.x - near.x) * t, y: near.y + (far.y - near.y) * t };
    });
  }

  /** The companion and the child's cat of scene 6. */
  private bowlCats(): { readonly child: CatActor; readonly companion: CatActor } | undefined {
    const companion = this.seated === undefined ? undefined : this.actor(this.seated);
    const child = companion && this.other(companion);
    return companion && child ? { child, companion } : undefined;
  }

  /** Where the child's cat (left) and the companion (right) stand at the bowl as it stands now. */
  private bowlStances(child: CatActor, companion: CatActor): BowlStances {
    return bowlStances(
      this.bowl?.middle() ?? SEAT.x,
      { left: eatingReach(child), right: eatingReach(companion) },
      headContact(bumping(child), bumping(companion), 0) ?? MIN_CAT_GAP,
    );
  }

  /**
   * The cats come for the bowl: the companion (the cat the child does not
   * play at this moment, fixed from now on) to its seat, where it sits and
   * stays the story's until the scene is over (TapQueue rule 5), then the
   * child's cat to the bowl's place.
   */
  private gather(): void {
    const companion = this.cats.find((cat) => cat.name !== this.active);
    const child = companion && this.other(companion);
    if (!companion || !child) {
      return;
    }
    this.seated = companion.name;
    this.waiting.takeOver(companion.name);
    this.apply(
      this.story.report({ kind: 'companion-seated', cat: companion.name }, this.playClock.now()),
    );
    this.requestStep([companion.name, child.name], () => {
      this.walkTaps.delete(companion.name);
      this.climbing.delete(companion.name);
      const seat: Stance = { at: SEAT, facing: -1 };
      this.sendOnStep(companion, seat, 'contact', () => {
        companion.sitDown();
        this.sendOnStep(
          child,
          () => this.bowlStances(child, companion).left,
          'contact',
          () => {
            this.apply(this.story.report({ kind: 'gathered' }, this.playClock.now()));
            this.endStep(child);
            // Its part of the turn is over; it stays the story's (scripted).
            this.turnPartOver(companion.name);
          },
        );
      });
    });
  }

  /** The same as soon as it rests (an idle twitch in the way ends), within a second or so. */
  private lickSoon(tries = 8): void {
    if (!this.companionLicks() && tries > 1) {
      this.time.delayedCall(STEP_RETRY, () => {
        this.lickSoon(tries - 1);
      });
    }
  }

  /** The companion licks its lips where it sits, heard as it is seen; returns whether it did. */
  private companionLicks(): boolean {
    const cats = this.bowlCats();
    return (
      cats?.companion.lick(() => {
        gameSound.catLicks(cats.companion.name);
      }) ?? false
    );
  }

  /**
   * The child's cat nudges the bowl a little towards the companion: only
   * while it rests at the bowl (the child may have sent it elsewhere) and no
   * turn runs. Then it steps after the bowl. Returns whether it did.
   */
  private nudgeBowl(): boolean {
    const cats = this.bowlCats();
    const bowl = this.bowl;
    if (!cats || !bowl?.canNudge() || this.storyTurn) {
      return false;
    }
    const { child, companion } = cats;
    const stance = this.bowlStances(child, companion).left;
    const at = child.getPosition();
    const there = Math.hypot(at.x - stance.at.x, at.y - stance.at.y) <= AT_BOWL;
    if (!there || child.getPerch() !== 'floor' || child.motion() !== 'resting') {
      return false;
    }
    this.requestStep([child.name], () => {
      this.scripted.add(child.name);
      child.face(stance.facing);
      child.hold('push', BowlShow.lean, () => {
        gameSound.bowlNudged();
        bowl.nudge(() => {
          this.sendOnStep(
            child,
            () => this.bowlStances(child, companion).left,
            'contact',
            () => {
              this.endStep(child);
            },
          );
        });
      });
    });
    return true;
  }

  /**
   * A cat at the bowl (`side`) eats its next treat: its head goes down, and
   * the treat is gone the moment its mouth is at the bowl (`eaten`: the one
   * it ate, if any); it stays down for `ms`.
   */
  private eatFromBowl(
    cat: CatActor,
    side: Side,
    ms: number,
    eaten: () => void,
    over: () => void,
  ): void {
    cat.hold('eat', ms, over, () => {
      const rect = this.bowl?.rect();
      const treat = this.bowl && nextTreat(this.bowl.treats(), side);
      if (rect && treat !== undefined && mouthAtBowl(cat.mouth(), rect)) {
        this.bowl?.eat(treat);
        eaten();
      }
    });
  }

  /** Tells the story how many treats are left. */
  private treatEaten(): void {
    const left = this.bowl?.treats().length ?? 0;
    this.apply(this.story.report({ kind: 'treat-eaten', left }, this.playClock.now()));
  }

  /** How long a cat's head stays down for one bite: as long as it is heard. */
  private biteTime(cat: CatName): number {
    const heard = gameSound.heardLength({ type: 'eat', cat });
    return clipWait(BowlShow.bite, heard, BowlWaitMax.bite);
  }

  /** The child's cat walks to the bowl (wherever it is) and takes one bite. */
  private startBite(): void {
    const cats = this.bowlCats();
    if (!cats) {
      this.apply(this.story.report({ kind: 'bite-over' }, this.playClock.now()));
      return;
    }
    const { child, companion } = cats;
    this.supersede(child.name);
    this.requestStep([child.name], () => {
      this.sendOnStep(
        child,
        () => this.bowlStances(child, companion).left,
        'contact',
        () => {
          this.eatFromBowl(
            child,
            'left',
            this.biteTime(child.name),
            () => {
              gameSound.catEats(child.name);
              this.treatEaten();
            },
            () => {
              this.apply(this.story.report({ kind: 'bite-over' }, this.playClock.now()));
              this.endStep(child);
            },
          );
        },
      );
    });
  }

  /**
   * The cats share: the child's cat comes to the bowl, the companion to its
   * other side, they bump noses and eat what is left turn by turn (sharing in
   * src/game/bowl.ts; never two heads down at once), then both are happy and
   * the room is free play's again.
   */
  private startShare(): void {
    const cats = this.bowlCats();
    if (!cats) {
      this.apply(this.story.report({ kind: 'shared' }, this.playClock.now()));
      return;
    }
    const { child, companion } = cats;
    this.supersede(child.name);
    this.requestStep([child.name, companion.name], () => {
      const stances = (): BowlStances => this.bowlStances(child, companion);
      this.sendOnStep(
        child,
        () => stances().left,
        'contact',
        () => {
          // At rest there (still the story's), so the companion's way is planned round it.
          child.endStep();
          this.sendOnStep(
            companion,
            () => stances().right,
            'contact',
            () => {
              companion.endStep();
              this.bumpNoses(child, companion);
            },
          );
        },
      );
    });
  }

  /** Both bump noses over the bowl, from rest, then eat together. */
  private bumpNoses(child: CatActor, companion: CatActor): void {
    if (child.motion() !== 'resting' || companion.motion() !== 'resting') {
      this.time.delayedCall(STEP_RETRY, () => {
        this.bumpNoses(child, companion);
      });
      return;
    }
    let moving = 2;
    const settled = (): void => {
      moving -= 1;
      if (moving === 0) {
        this.eatTogether(child, companion);
      }
    };
    child.headbump(1, settled);
    companion.headbump(-1, settled);
    gameSound.catsHeadbump(child.name, companion.name);
  }

  private eatTogether(child: CatActor, companion: CatActor): void {
    const turns = sharing(this.bowl?.treats().length ?? 0, companion.name);
    this.apply(this.story.report({ kind: 'eating', treats: turns.length }, this.playClock.now()));
    const alone = turns.length === 1;
    let heard = false;
    let ended = false;
    /** The crunching of both ends as the last treat goes (at the latest with the last turn). */
    const eaten = (): void => {
      if (!ended) {
        ended = true;
        gameSound.catsEaten();
      }
    };
    const turn = (i: number): void => {
      const left = this.bowl?.treats() ?? [];
      // A bite that reached no treat has another turn after the others, once.
      const name = left.length === 0 ? undefined : (turns[i] ?? turns[i - turns.length]);
      if (name === undefined) {
        // However the turns went, the bowl ends empty.
        for (const treat of left) {
          this.bowl?.eat(treat);
        }
        eaten();
        this.beHappy([child, companion], () => {
          this.sceneSixOver();
          this.apply(this.story.report({ kind: 'shared' }, this.playClock.now()));
          this.endStep(child);
          this.endStep(companion);
        });
        return;
      }
      const cat = this.actor(name);
      const dip = alone ? this.biteTime(name) : BowlShow.dip;
      // The other's turn begins once this head is up again: not before, however
      // late the frames come.
      let bitten = false;
      this.whenDone(
        alone ? dip + BowlShow.turn : BowlShow.turn,
        () => bitten && cat.motion() === 'resting',
        () => {
          turn(i + 1);
        },
      );
      this.eatFromBowl(
        cat,
        cat === child ? 'left' : 'right',
        dip,
        () => {
          if (alone) {
            gameSound.catEats(name);
          } else if (!heard) {
            heard = true;
            gameSound.catsEat();
          }
          if (this.bowl?.treats().length === 0) {
            eaten();
          }
          this.treatEaten();
        },
        () => {
          bitten = true;
          cat.endStep();
        },
      );
    };
    turn(0);
  }

  /**
   * Runs `then` after `ms` and, however late the frames come, not before
   * `done` (an animation that took longer has ended).
   */
  private whenDone(ms: number, done: () => boolean, then: () => void): void {
    this.time.delayedCall(ms, () => {
      if (done()) {
        then();
      } else {
        this.whenDone(STEP_RETRY, done, then);
      }
    });
  }

  /** The cats are happy for a moment, then `then`, once their reactions have ended. */
  private beHappy(cats: readonly CatActor[], then: () => void): void {
    for (const cat of cats) {
      cat.react();
    }
    this.whenDone(BowlShow.happy, () => cats.every((cat) => cat.motion() === 'resting'), then);
  }

  /** The story lets the companion go: both cats are the child's to play with again. */
  private sceneSixOver(): void {
    if (this.seated !== undefined) {
      this.waiting.giveBack(this.seated);
    }
    this.seated = undefined;
  }

  /** Where the treat from Mrs Helenka's pocket lands: under the companion's bent head. */
  private pocketTreatSpot(): Point {
    const companion = this.bowlCats()?.companion;
    return companion
      ? droppedTreat(companion.getPosition(), companion.facing(), eatingReach(companion))
      : SEAT;
  }

  /** A treat falls from her hand; the companion eats it where it sits, and is happy. */
  private dropTreat(): void {
    const companion = this.bowlCats()?.companion;
    const helenka = this.helenka;
    const bowl = this.bowl;
    if (!companion || !helenka || !bowl) {
      this.apply(this.story.report({ kind: 'companion-fed' }, this.playClock.now()));
      return;
    }
    this.requestStep([companion.name], () => {
      const depth = companion.drawnDepth() + CARRIED_DEPTH;
      bowl.drop(helenka.hand(), this.pocketTreatSpot(), depth, () => {
        gameSound.treatDropped();
        const ms = this.biteTime(companion.name);
        companion.hold(
          'eat',
          ms,
          () => {
            this.beHappy([companion], () => {
              this.sceneSixOver();
              this.apply(this.story.report({ kind: 'companion-fed' }, this.playClock.now()));
              this.endStep(companion);
            });
          },
          () => {
            bowl.eatLoose();
            gameSound.catEats(companion.name);
          },
        );
      });
    });
  }

  // -------------------------------------------------------------------------
  // Scene 7: good night. What happens comes from src/game/night.ts.

  /**
   * Both cats go to the rug, the child's cat first, and lie down together.
   * The story has them until the child wakes them again (TapQueue rule 5).
   * They drop any earlier movement tap as they go to the rug.
   */
  private startRest(): void {
    const first = this.actor(this.active);
    const second = this.other(first);
    if (!second) {
      return;
    }
    const both = [first, second];
    for (const cat of both) {
      this.waiting.takeOver(cat.name);
    }
    this.requestStep([first.name, second.name], () => {
      for (const cat of both) {
        this.walkTaps.delete(cat.name);
        this.climbing.delete(cat.name);
      }
      this.sendOnStep(first, REST_STANCES[first.name], 'contact', () => {
        first.sitDown();
        this.sendOnStep(second, REST_STANCES[second.name], 'contact', () => {
          this.lieDownTogether(both);
        });
      });
    });
  }

  /** Both lie down against each other; asleep, Naval puts a paw on Misia. */
  private lieDownTogether(both: readonly CatActor[]): void {
    let lying = 0;
    for (const cat of both) {
      cat.lieDown(SLEEP_SPOTS[cat.name], () => {
        lying += 1;
        if (lying < both.length) {
          return;
        }
        this.actor('naval').layPaw();
        this.claimed.clear();
        this.props?.steadyBox();
        this.apply(this.story.report({ kind: 'cats-asleep' }, this.playClock.now()));
        // Their turn is over; the story keeps them while they sleep.
        for (const sleeper of both) {
          this.turnPartOver(sleeper.name);
        }
      });
    }
  }

  /** The selected cat and its companion get up with room to walk. */
  private wakeForEveningPlay(selected: CatName): void {
    this.active = selected;
    // The box becomes a toy on the dresser, freeing the windowsill perch.
    this.keepsake?.makeToy();
    this.requestStep(CAT_NAMES, () => {
      // The cats answer taps while their rise finishes. Movement waits until
      // both are up, so each cat has room to walk past the other.
      for (const cat of this.cats) {
        this.waiting.giveBack(cat.name);
        cat.wake(EVENING_PLAY_SPOTS[cat.name], () => {
          this.scripted.delete(cat.name);
          this.turnPartOver(cat.name);
        });
      }
    });
  }

  /** The box with two holes is in Mrs Helenka's hands, in front of her. */
  private takeKeepsake(): void {
    const helenka = this.helenka;
    if (!helenka) {
      return;
    }
    this.keepsake?.take(() => ({
      hand: helenka.hand(),
      depth: helenka.drawnDepth() + BOWL_HELD_DEPTH,
    }));
  }

  /**
   * A later day's toy box answers a tap: it rocks with the sound of a tail
   * swishing inside, and the child's cat, if it rests and the story does not
   * need it, looks at it.
   */
  private tapToy(): void {
    if (!this.keepsake?.wobble()) {
      return;
    }
    gameSound.toyTapped();
    const cat = this.actor(this.active);
    if (!this.storyTurn && !this.claimed.has(cat.name) && !this.waiting.isTaken(cat.name)) {
      cat.lookAt(TOY_MIDDLE, this.scripted.has(cat.name));
    }
  }

  /**
   * A hint while the child has not found the glasses (scene 2), not tapped
   * the box (scene 4), the sun patch (scene 5) or the bowl (scene 6). A cat
   * gives its look only at rest (on the floor or the windowsill).
   */
  private hint(hint: StoryHint, attempt: number, final: boolean): boolean {
    return answerHint(final, {
      begun: () => this.hintBegun?.hint === hint && this.hintBegun.attempt === attempt,
      start: () => {
        const shown = this.startHint(hint);
        if (shown) {
          this.hintBegun = { hint, attempt };
        }
        return shown;
      },
    });
  }

  /**
   * The narrator's line of a hint, if it is one: the glasses' (scene 2), or
   * the one about the cat scared in the box (scene 4, named by its suffix).
   */
  private hintLine(hint: StoryHint): 'glasses' | 'scared-naval' | 'scared-misia' | undefined {
    switch (hint) {
      case 'narrator':
        return 'glasses';
      case 'scared-line':
        return this.hiding === 'misia' ? 'scared-misia' : 'scared-naval';
      case 'wiggle':
      case 'look':
      case 'tremble':
      case 'box-look':
      case 'shimmer':
      case 'patch-look':
      case 'nudge':
      case 'lick':
        return undefined;
    }
    return undefined;
  }

  /** Starts a hint now if it can be shown; returns whether it was. */
  private startHint(hint: StoryHint): boolean {
    switch (hint) {
      case 'wiggle': {
        const shown = this.dresser?.wiggle() ?? false;
        if (shown) {
          gameSound.glassesWiggled();
        }
        return shown;
      }
      case 'look': {
        // The companion: the cat the child is not playing right now.
        const companion = this.cats.find((cat) => cat.name !== this.active);
        return companion?.lookAt(DRESSER_MIDDLE, this.scripted.has(companion.name)) ?? false;
      }
      case 'tremble': {
        // The box shivers as long as its rattle is heard.
        const shown =
          this.props?.tremble(
            clipWait(
              TREMBLE_TIME,
              gameSound.heardLength({ type: 'box-tremble' }),
              SunWaitMax.tremble,
            ),
          ) ?? false;
        if (shown) {
          gameSound.boxTrembled();
        }
        return shown;
      }
      case 'box-look': {
        // The child's cat looks at the box its friend hides in.
        const cat = this.actor(this.active);
        return cat.lookAt(BOX_MIDDLE, this.scripted.has(cat.name));
      }
      case 'shimmer':
        return this.patch?.shimmer() ?? false;
      case 'patch-look': {
        // The companion looks at the patch where it lies now.
        const companion = this.cats.find((cat) => cat.name !== this.active);
        const x = this.patch?.middle().x;
        return (
          (x !== undefined && companion?.lookAt(x, this.scripted.has(companion.name))) ?? false
        );
      }
      case 'nudge':
        return this.nudgeBowl();
      case 'lick':
        return this.companionLicks();
      case 'narrator':
      case 'scared-line':
        return false;
    }
    return false;
  }

  /**
   * Sends a cat on a step of the story: to `stance`, facing its way, then
   * `then`, within the story's turn (requestStep): movement taps for either
   * cat are only kept until the turn is over (turnPartOver). The way there keeps free play's
   * clearance from the other cat (planStep in src/game/step-walk.ts): round
   * it, or it is asked to make room first, or the cat stops right beside
   * the stance; the cats never overlap. A cat on the windowsill jumps down
   * first; while either cat lands, settles or walks to make room, it waits.
   */
  private sendOnStep(
    cat: CatActor,
    stanceNow: Stance | (() => Stance),
    kind: StanceKind,
    then: () => void,
    escalation = new StepEscalation(this.playClock.now()),
  ): void {
    this.scripted.add(cat.name);
    // Worked out afresh at every (re)plan when given as a function: a stance
    // that depends on how someone stands now is never taken from earlier.
    const stance = typeof stanceNow === 'function' ? stanceNow() : stanceNow;
    const retry = (): void => {
      // Scene time: it stands still while the page is hidden.
      this.time.delayedCall(STEP_RETRY, () => {
        this.sendOnStep(cat, stanceNow, kind, then, escalation);
      });
    };
    const other = this.other(cat);
    // A step is planned from rest (the turn stopped both cats' walks), one
    // cat moving at a time: a jump started before the turn lands first, a
    // walk made to make room ends first (stepStart). Motion is judged
    // whatever the other cat's perch: one jumping up onto the sill is moving
    // all the same.
    const start = stepStart(cat.motion(), other && this.status(other));
    if (start !== 'plan') {
      retry();
      return;
    }
    const onFloor = other && other.getPerch() === 'floor' ? other : undefined;
    const otherCat = onFloor && {
      at: onFloor.getPosition(),
      area: AREAS[onFloor.name],
      motion: onFloor.motion(),
      onStep: this.scripted.has(onFloor.name),
    };
    const perch = cat.getPerch();
    if (perch !== 'floor') {
      // Down from the perch onto a free spot of the floor.
      const floor =
        perch === 'sill' ? SILL.floor : perch === 'shelf' ? SHELF_FLOOR : BOX_LAUNCH[cat.name].at;
      const now = this.playClock.now();
      const landing = planStep(
        floor,
        floor,
        AREAS[cat.name],
        otherCat,
        'free',
        undefined,
        escalation.stage(now),
      );
      if (landing.kind === 'wait' && landing.blocked) {
        escalation.blocked(now);
      }
      escalation.used(landing);
      if (landing.kind === 'walk' && landing.reposition !== true) {
        // Landed, it comes to rest; then the step is planned from there.
        cat.jumpTo(landing.at, 'floor', () => {
          retry();
          return false;
        });
      } else if (landing.kind === 'make-room' && onFloor) {
        this.makeRoom(onFloor, landing.route);
        retry();
      } else {
        retry();
      }
      return;
    }
    // Escalating while nothing fits (StepEscalation in step-walk.ts), so the
    // step always starts within a bounded time.
    const now = this.playClock.now();
    const plan = planStep(
      cat.getPosition(),
      stance.at,
      AREAS[cat.name],
      otherCat,
      kind,
      stance.allowed,
      escalation.stage(now),
      stance.clearOf,
    );
    escalation.used(plan);
    if (onFloor && claimsOther(escalation.stage(now), otherCat)) {
      this.claimed.add(onFloor.name);
    }
    if (plan.kind === 'walk' && plan.reposition !== true) {
      // On its way to the stance: the other cat is free to play again.
      this.claimed.clear();
    }
    if (plan.kind === 'make-room' && onFloor) {
      this.makeRoom(onFloor, plan.route);
      retry();
      return;
    }
    if (plan.kind !== 'walk') {
      if (plan.kind === 'wait' && plan.blocked) {
        escalation.blocked(now);
      }
      retry();
      return;
    }
    const reposition = plan.reposition === true;
    const arrive = (): boolean => {
      // The one place a step's action starts: only at its stance (a move
      // to a better place to start from is planned on from there).
      const at = typeof stanceNow === 'function' ? stanceNow() : stance;
      // The other cat may have come nearer meanwhile (free play): where it
      // stands must still keep the full end-point rule (for a contact
      // stance, its own pose rule too), else plan again.
      const near = other && other.getPerch() === 'floor' ? other.getPosition() : undefined;
      const taken =
        near !== undefined &&
        (tooClose(near, cat.getPosition()) ||
          (kind === 'contact' && at.clearOf !== undefined && !at.clearOf(near)));
      if (reposition || taken || !atStance(cat.getPosition(), at.at, kind)) {
        retry();
        return false;
      }
      cat.face(at.facing);
      then();
      return true;
    };
    // Each leg's arrival says whether the cat goes on (next leg or its
    // action): when `arrive` declines (a move to a better place to start
    // from, or not at the stance), the cat comes to rest, so the retry finds
    // it resting and plans on.
    const walkOn = ([next, ...rest]: readonly Point[]): boolean => {
      if (!next) {
        return arrive();
      }
      cat.walkTo(next, () => walkOn(rest));
      return true;
    };
    walkOn(plan.route);
  }

  /** A cat as the other cat's step sees it: its motion, and whether it is on a step itself. */
  private status(cat: CatActor): CatStatus {
    return { motion: cat.motion(), onStep: this.scripted.has(cat.name), perch: cat.getPerch() };
  }

  /**
   * The other cat walks out of the way of a step of the story (see
   * sendOnStep), then rests: a tap it got stays its intent until the
   * story's turn is over.
   */
  private makeRoom(cat: CatActor, route: readonly Point[]): void {
    const walkOn = ([next, ...rest]: readonly Point[]): void => {
      if (next) {
        cat.walkTo(next, () => {
          if (rest.length > 0) {
            walkOn(rest);
            return true;
          }
          return false;
        });
      }
    };
    walkOn(route);
  }

  /**
   * Whether the child's movement taps are only kept for now: during the
   * story's turn, and while the story still owes a step for an earlier tap
   * (Story.owesStep), so no walk starts only to be cut short by that step.
   */
  private walksWait(): boolean {
    return this.storyTurn || this.story.owesStep();
  }

  /**
   * A step of the story is asked for: it starts at once with its own turn,
   * or, while another step's turn runs, when that turn is over.
   */
  private requestStep(parts: readonly TurnPart[], start: () => void): void {
    if (this.storyTurn) {
      this.pendingSteps.push({ parts, start });
      return;
    }
    this.beginTurn(parts);
    start();
  }

  /**
   * The story's turn begins: a walking cat stops where it is (the walk it
   * was on for a tap resumes after the turn, unless a newer movement tap
   * replaces it; a way to the windowsill likewise), a jumping cat lands.
   */
  private beginTurn(parts: readonly TurnPart[]): void {
    this.cancelYarnPlay();
    this.storyTurn = true;
    this.turnLeft = new Set(parts);
    for (const cat of this.cats) {
      this.suspendClimb(cat);
      if (cat.isWalking()) {
        const walking = this.walkTaps.get(cat.name);
        if (walking) {
          this.waiting.intend(cat.name, walking);
        }
        cat.stopWalk();
      }
    }
  }

  /** A cat's step of the story is over: one part of the story's turn (turnPartOver). */
  private endStep(cat: CatActor): void {
    this.scripted.delete(cat.name);
    this.claimed.clear();
    cat.endStep();
    this.turnPartOver(cat.name);
  }

  /**
   * A part of the story's turn is over (STEP_TURN). The one place a turn
   * ends: once nothing of it is left, the next step asked for meanwhile
   * gets its turn now; else each cat's intent is carried out once under
   * free play's rules, the child's cat first.
   */
  private turnPartOver(part: TurnPart): void {
    this.turnLeft.delete(part);
    if (!this.storyTurn || this.turnLeft.size > 0) {
      return;
    }
    this.storyTurn = false;
    const next = this.pendingSteps.shift();
    if (next) {
      this.beginTurn(next.parts);
      next.start();
      return;
    }
    const first = this.actor(this.active);
    const second = this.other(first);
    this.release(first);
    if (second) {
      this.release(second);
    }
  }
}
