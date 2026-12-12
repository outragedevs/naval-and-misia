/**
 * Scene 7, good night (docs/scenario-preview-1.md, section 7): pure rules as
 * the story's last beat (src/game/story.ts). No Phaser imports; RoomScene and
 * KeepsakeView only play out what these ask for.
 *
 * After a stretch of free play the evening comes by itself. Mrs Helenka
 * closes the window; the cats go to the rug (sooner at a tap on the rug or a
 * cat), lie down against each other, Naval puts a paw on Misia and both purr.
 * Mrs Helenka puts a cardboard box with two holes on the windowsill, hums two
 * bars, the narrator says good night, and she goes. Then the room stays
 * quiet until the child taps a sleeping cat to play again.
 */
import type { CatName, RoomLayout } from './art';
import type { Stance } from './glasses';
import { helenkaAnchor, HELENKA_POSE_CHANGE, helenkaRow, type HelenkaArt } from './helenka';
import type { Rect } from './layout';
import { LINE_RETRY, LineAsker } from './lines';
import type { Point, TapResult } from './play';
import { frontProps, insideRect, padded, PROP_SIZE, propRect } from './props';
import {
  addPoseDelta,
  blendPoses,
  resolvePose,
  transformPoint,
  worldMatrices,
  type PoseState,
} from './rig';
import {
  PlayStretch,
  QuietBeat,
  type Interaction,
  type StoryEffect,
  type StoryReport,
  type StoryTap,
} from './story';
import { GOODNIGHT_HUM_WAIT } from '../sound/narrator-wait';
import { EARLIEST_DUSK, NO_TAP_REST } from './session';
import { clipWait } from './sun';

// ---------------------------------------------------------------------------
// Timing

/** All timing of scene 7, in milliseconds of game time. */
export const NightTiming = {
  /**
   * Free play after scene 6 until the evening comes, and this long after the
   * child's last real interaction while it plays (PlayStretch).
   */
  free: 20_000,
  /** In the evening light: the cats go to the rug by themselves this long after it began. */
  restAlone: 10_000,
  /** From the evening's beginning until Mrs Helenka sets off to the window. */
  toWindow: 1_500,
  /** Reaching up to the window before it closes. */
  reach: 800,
  /** Her hand on the closing window (as long as it is heard, see NightWaitMax). */
  closing: 1_700,
  /** Lowering her arms (as in scene 3). */
  lower: 900,
  /** Both cats asleep and purring, until she fetches the box. */
  purring: 2_000,
  /** Reaching to the dresser for the box. */
  fetch: 1_000,
  /** The box in her hands, before she lifts it. */
  hold: 900,
  /** Holding it above the windowsill. */
  lift: 700,
  /** She lets go of the box this long after it stands (as long as it is heard). */
  setting: 1_000,
  /** Straightening up (as in her search). */
  straighten: 900,
  /** Her good night hum (as long as it is heard). */
  hum: 3_000,
  /** The narrator's line may start this late (its file's wait), else it is dropped. */
  lineGiveUp: 8_000,
  /** The narrator's good night, once started (as long as it is heard). */
  line: 4_200,
  /** After it (or without it) until she goes. */
  leave: 900,
} as const;

/** The longest a stage waits for its sound to end, in milliseconds (clipWait). */
export const NightWaitMax = {
  closing: 4_000,
  setting: 2_400,
  hum: 10_500,
  line: 6_000,
  /**
   * How long a step that would cut her voice or talk over it waits for a hum
   * still on its way, or one stuck, beyond its own time; then that hum is
   * dropped (stopped). One heard playing is waited for to its end.
   */
  voice: GOODNIGHT_HUM_WAIT,
  /**
   * How long she waits at her place for the cats to fall asleep, from when
   * they were sent to the rug, before she fetches the box all the same.
   */
  asleep: 10_000,
} as const;

/** How the scene plays scene 7, in milliseconds of game time. */
export const NightShow = {
  /** The dim light cross-fades into the evening's. */
  light: 6_000,
  /** The cats lying down, sliding against each other. */
  lie: 900,
  /** Naval's paw reaching over onto Misia. */
  paw: 700,
  /** The box appearing in her hands. */
  appear: 220,
  /** The toy box wobbling at a tap. */
  wobble: 640,
} as const;

/** How long scene 7's sounds are heard (gameSound.heardLength); undefined without audio. */
export interface NightClips {
  readonly window: number | undefined;
  readonly boxSill: number | undefined;
  readonly tender: number | undefined;
  readonly hum: number | undefined;
  readonly line: number | undefined;
  /**
   * Her voice now (gameSound.helenkaVoice): a hum `playing`, one still on its
   * way (`waiting`: its file loading, or queued until audio starts), one
   * `stuck` (the audio clock stands still, or it has outlived its file), or
   * `idle`. Always `idle` without sound.
   */
  readonly voice: VoiceNow;
  /** The narrator's voice now (gameSound.narratorVoice), the same way. */
  readonly narration: VoiceNow;
}

/** A voice as the sound engine tells it (SoundEngine.voiceState); always `idle` without sound. */
export type VoiceNow = 'idle' | 'waiting' | 'playing' | 'stuck';

export const NO_NIGHT_CLIPS = (): NightClips => ({
  window: undefined,
  boxSill: undefined,
  tender: undefined,
  hum: undefined,
  line: undefined,
  voice: 'idle',
  narration: 'idle',
});

// ---------------------------------------------------------------------------
// Where things are

/**
 * Where the cats sit down on the rug, side by side under the spacing rule:
 * steps of the story, each a place of its own.
 */
export const REST_STANCES: Readonly<Record<CatName, Stance>> = {
  naval: { at: { x: 804, y: 808 }, facing: 1 },
  misia: { at: { x: 1_018, y: 806 }, facing: -1 },
};

/** Where they sleep: nearer than any walk may end, Naval against Misia's side, his row in front. */
export const SLEEP_SPOTS: Readonly<Record<CatName, Point>> = {
  naval: { x: 832, y: 808 },
  misia: { x: 990, y: 806 },
};

/** Where they stand after waking, with a clear lane behind both cats. */
export const EVENING_PLAY_SPOTS: Readonly<Record<CatName, Point>> = {
  naval: { x: REST_STANCES.naval.at.x, y: 812 },
  misia: { x: REST_STANCES.misia.at.x, y: 812 },
};

/** Whether a floor point is on the rug (its drawing is an ellipse). */
export function onRug(layout: RoomLayout, point: Point): boolean {
  const rug = propRect(layout, 'rug');
  const x = (point.x - (rug.x + rug.width / 2)) / (rug.width / 2);
  const y = (point.y - (rug.y + rug.height / 2)) / (rug.height / 2);
  return x * x + y * y <= 1;
}

/** A floor tap on the rug, with nothing painted under the finger (the bowl included). */
export function rugTap(
  layout: RoomLayout,
  told: TapResult,
  point: Point,
  painted: boolean,
): { readonly kind: 'rug' } | undefined {
  return told.kind === 'floor' && !painted && onRug(layout, point) ? { kind: 'rug' } : undefined;
}

/** The sleeping cat nearest a point. */
export function nearestSleeper(point: Point): CatName {
  const far = (cat: CatName): number =>
    Math.hypot(point.x - SLEEP_SPOTS[cat].x, point.y - SLEEP_SPOTS[cat].y);
  return far('naval') <= far('misia') ? 'naval' : 'misia';
}

/** The poses {@link pawPose} is made of, resolved on Naval's rig. */
export interface PawPoses {
  readonly sleep: PoseState;
  readonly stand: PoseState;
  readonly push: PoseState;
  readonly reach: PoseState;
}

/** How far the paw is pulled back, out of sight behind his head, before it reaches over. */
const PAW_BACK = 46;

/**
 * Naval asleep with a paw on Misia: no exported pose shows it, so this stands
 * in: `sleep` with his near foreleg as `push` stretches it and its paw half
 * as `reach-under` bends it. `t` 0: the leg still drawn back behind his head;
 * 1: the paw on her side.
 */
export function pawPose({ sleep, stand, push, reach }: PawPoses, t: number): PoseState {
  const leg = addPoseDelta(sleep, stand, push, 1.5, ['leg-fl']);
  const { parts, ...rest } = addPoseDelta(leg, stand, reach, 0.5, ['paw-fl']);
  const near = parts['leg-fl'];
  if (!near) {
    throw new Error('no near foreleg');
  }
  return {
    ...rest,
    parts: { ...parts, 'leg-fl': { ...near, x: near.x - PAW_BACK * (1 - t), visible: true } },
  };
}

function boxSize(): { readonly width: number; readonly height: number } {
  const found = PROP_SIZE['box-two-holes'];
  if (!found) {
    throw new Error('no size for the box with two holes');
  }
  return found;
}

/** The box's drawing on the windowsill (layout.json `box-two-holes`). */
export function sillBox(layout: RoomLayout): Rect {
  return propRect(layout, 'box-two-holes');
}

/**
 * The box's drawing as a toy on a later day: on top of the dresser, right of
 * the geranium. Not on the windowsill, where it would stand on the cats'
 * perch, and not on the floor, where cats and toys need the room.
 */
export function toyBox(layout: RoomLayout): Rect {
  const dresser = propRect(layout, 'dresser');
  const { width, height } = boxSize();
  return {
    x: dresser.x + dresser.width - width - 22,
    y: dresser.y + TOY_STANDS - height,
    width,
    height,
  };
}

/** How far below the dresser's top edge the toy box stands. */
const TOY_STANDS = 9;

/** How far around the toy box, over bare wall, a tap still counts as a tap on it. */
export const TOY_TAP_MARGIN = 24;

/**
 * Whether a tap that hit nothing is meant for the toy box: in the margin over
 * the bare wall above and beside it (below it is the dresser, scene 2's, and
 * beside and above it the geranium and the pear print, which are nobody's).
 */
export function nearToy(layout: RoomLayout, point: Point): boolean {
  const toy = toyBox(layout);
  return (
    point.y < propRect(layout, 'dresser').y &&
    !insideRect(propRect(layout, 'geranium'), point) &&
    !insideRect(propRect(layout, 'pear-print'), point) &&
    insideRect(padded(toy, TOY_TAP_MARGIN), point)
  );
}

/** What a tap on the box's drawing hits: the toy itself, her who holds it, nobody on the sill. */
export const KEEPSAKE_HIT = {
  toy: { kind: 'toy' },
  held: { kind: 'helenka' },
  sill: { kind: 'none' },
} as const satisfies Record<string, TapResult>;

/** Whether a tap is the toy's: on its drawing, or near it on bare wall ({@link nearToy}). */
export function isToyTap(
  layout: RoomLayout,
  tapped: TapResult,
  point: Point,
  painted: boolean,
): boolean {
  return tapped.kind === 'toy' || (tapped.kind === 'none' && !painted && nearToy(layout, point));
}

/** Where Mrs Helenka's near hand holds the box, facing left: from its drawing's top left corner. */
export const BOX_GRIP: Point = { x: 160, y: 42 };

/** The box's top left corner while her near hand, facing left, is at `hand`. */
export function heldBox(hand: Point): Point {
  return { x: hand.x - BOX_GRIP.x, y: hand.y - BOX_GRIP.y };
}

/** Her near hand on its way from `place-high` down to `carry` (t 0 to 1), relative to her anchor, facing right. */
function loweringHand({ rig, poses }: HelenkaArt, t: number): Point {
  const { carry, 'place-high': high } = poses;
  const hold = rig.anchors?.['hold-near'];
  if (!carry || !high || !hold) {
    throw new Error('Mrs Helenka cannot place the box');
  }
  const pose = blendPoses(resolvePose(rig, high), resolvePose(rig, carry), t);
  const matrix = worldMatrices(rig, pose)[hold.part];
  if (!matrix) {
    throw new Error(`no part ${hold.part}`);
  }
  const [x, y] = transformPoint(matrix, hold.offset);
  const [anchorX, ground] = helenkaAnchor(rig);
  return { x: x - anchorX, y: y - ground };
}

/**
 * Where she stands, on her row facing left, to put the box on the windowsill:
 * as she lowers it (from `place-high` to `carry`) its bottom meets the sill
 * exactly at its place there.
 */
export function placeSpot(layout: RoomLayout, art: HelenkaArt): Point {
  const row = helenkaRow(frontProps(layout));
  const box = sillBox(layout);
  let high = 0;
  let low = 1;
  for (let i = 0; i < 40; i++) {
    const t = (high + low) / 2;
    if (heldBox({ x: 0, y: row + loweringHand(art, t).y }).y < box.y) {
      high = t;
    } else {
      low = t;
    }
  }
  return { x: box.x + BOX_GRIP.x + loweringHand(art, low).x, y: row };
}

// ---------------------------------------------------------------------------
// The beat

/** Where Mrs Helenka goes in scene 7. */
export interface NightPlaces {
  /** Below the window, to close it (windowSpot in sun.ts). */
  readonly window: Point;
  /** Where she puts the box on the windowsill ({@link placeSpot}). */
  readonly place: Point;
  /** Off screen, worked out as she sets off (helenkaExit). */
  readonly out: () => Point;
  /**
   * The longest her exit takes from her place, whatever the view, in ms
   * (helenkaExitLongest); none: 0 (tests of the scene alone).
   */
  readonly exitLongest?: number;
}

/** What the cats do. */
type NightStage = 'free' | 'dusk' | 'resting' | 'asleep';

/** What Mrs Helenka does, beside the cats. */
type Errand =
  | 'home'
  | 'to-window'
  | 'reaching'
  | 'closing'
  | 'lowering'
  | 'to-place'
  | 'ready'
  | 'fetching'
  | 'holding'
  | 'lifting'
  | 'placing'
  | 'setting'
  | 'straighten'
  | 'humming'
  | 'saying'
  | 'leaving'
  | 'gone';

/** How often her voice is looked at while a step waits for it to end. */
const VOICE_LOOK = 100;

/**
 * The steps that would cut a voice or talk over it, and whose: her good night
 * hum (cutting a tender hum), the narrator's line (over her hum), and her
 * leaving (before the narrator's line is over).
 */
const AFTER_VOICE: Readonly<Partial<Record<Errand, 'helenka' | 'narrator'>>> = {
  straighten: 'helenka',
  humming: 'helenka',
  saying: 'narrator',
};

/** From here on she answers a tap with a nod only: nothing may cut her good night hum short. */
const NODS_ONLY: ReadonlySet<Errand> = new Set([
  'setting',
  'straighten',
  'humming',
  'saying',
  'leaving',
]);

/**
 * Scene 7 as the last beat. Every stage ends by game time or by a report the
 * scene always gives; nothing waits for a sound or a tap, and nothing can be
 * missed: a tap on the rug or a cat in the evening light only brings the
 * cats' rest on sooner. Once they sleep every tap belongs to the beat: a cat
 * gives a sleepy answer until Mrs Helenka leaves, then wakes the cats for
 * evening play. Anything else makes the nearest one twitch an ear.
 */
export class GoodNightBeat extends QuietBeat {
  readonly id = 'good-night';
  private stage: NightStage = 'free';
  private errand: Errand = 'home';
  private wokeForPlay = false;
  private doorWake: CatName | undefined;
  /** When the cats' stage, and her errand, go on (Infinity: on a report). */
  private nextStage = Infinity;
  private next = Infinity;
  /** Her tender hum (a tap on her) is heard until then. */
  private humUntil = -Infinity;
  /** Since when the step due now has waited for her voice; Infinity while it does not. */
  private voiceSince = Infinity;
  /**
   * How long each voice, since it was last started, has stood still
   * (`stuck`: the audio clock stopped while the page is shown, or past its
   * file), in total: `since` is when the current stall began. However often
   * it stalls and resumes, once the stalls add up to NightWaitMax.voice a
   * voice that stands still is dropped; one that plays on is never cut.
   */
  private readonly stalls = {
    helenka: { total: 0, since: Infinity, live: false },
    narrator: { total: 0, since: Infinity, live: false },
  };
  /** A voice the step due now waited for was heard playing (its end is then observed). */
  private heardVoice = false;
  /** When the evening came (Infinity: not yet). */
  private duskAt = Infinity;
  /** By when she fetches the box, the cats asleep or not (NightWaitMax.asleep). */
  private asleepBy = Infinity;
  /** The free play before the evening, held while the child plays. */
  private readonly stretch: PlayStretch;
  private readonly lines = new LineAsker((_line, outcome, now) => {
    const line = clipWait(NightTiming.line, this.clips().line, NightWaitMax.line);
    const left = Math.max(0, this.voicesEndBy(now) - now);
    this.next = (outcome === 'heard' ? now + Math.min(line, left) : now) + NightTiming.leave;
  });

  constructor(
    private readonly places: NightPlaces,
    private readonly clips: () => NightClips = NO_NIGHT_CLIPS,
    /**
     * Whether what she did last has been seen through (her change of pose,
     * the closing window, the box appearing), however late the frames come:
     * game time then runs ahead of the animations. Never held up by a tap.
     */
    private readonly settled: () => boolean = () => true,
    /**
     * The earliest the evening comes, in play time since the room started:
     * so that no session ends before five minutes (session.ts). Tests of the
     * scene alone, which start it at 0, pass 0.
     */
    earliestDusk: number = EARLIEST_DUSK,
  ) {
    super();
    this.stretch = new PlayStretch({
      quiet: NightTiming.free,
      rest: NO_TAP_REST.evening,
      earliest: earliestDusk,
    });
  }

  /** A real interaction of free play: until the evening, it holds the stretch. */
  override notice(_thing: Interaction, now: number): void {
    if (this.stage === 'free') {
      this.stretch.notice(now);
    }
  }

  override enter(now: number): StoryEffect[] {
    this.stage = 'free';
    this.errand = 'home';
    this.wokeForPlay = false;
    this.doorWake = undefined;
    this.nextStage = Infinity;
    this.stretch.begin(now);
    this.next = Infinity;
    this.humUntil = -Infinity;
    this.voiceSince = Infinity;
    this.duskAt = Infinity;
    this.asleepBy = Infinity;
    this.heardVoice = false;
    this.stalls.helenka.live = this.stalls.narrator.live = false;
    return [];
  }

  /** A voice of hers or the narrator's starts: its stalls count afresh. */
  private voiceStarts(whose: 'helenka' | 'narrator'): void {
    this.stalls[whose] = { total: 0, since: Infinity, live: true };
  }

  /**
   * Adds up how long each live voice stands still, and drops one whose
   * stalls have used up their allowance while it stands still again.
   */
  private watchStalls(now: number): StoryEffect[] {
    const clips = this.clips();
    const effects: StoryEffect[] = [];
    for (const whose of ['helenka', 'narrator'] as const) {
      const stall = this.stalls[whose];
      if (!stall.live) {
        continue;
      }
      const state = whose === 'helenka' ? clips.voice : clips.narration;
      if (state === 'stuck') {
        stall.since = Math.min(stall.since, now);
        if (stall.total + (now - stall.since) >= NightWaitMax.voice) {
          stall.live = false;
          effects.push({ kind: 'voice-drop', voice: whose });
        }
      } else if (Number.isFinite(stall.since)) {
        stall.total += now - stall.since;
        stall.since = Infinity;
      }
    }
    return effects;
  }

  /**
   * When a voice of the finale (a hum, the narrator's line) must have ended
   * at the latest, in play time: so much before the end of the budget's
   * scene 7 ({@link NO_TAP_REST}.evening from the evening on) that what
   * follows a voice in any case still fits: a voice still on its way
   * waited for, her pause before she goes and her exit on any screen. A
   * voice that would end later is never started (PlayAction.longest), so
   * the finale never runs over, whatever the clips' lengths.
   */
  private voicesEndBy(now: number): number {
    const dusk = Number.isFinite(this.duskAt) ? this.duskAt : now;
    const tail = NightWaitMax.voice + NightTiming.leave + (this.places.exitLongest ?? 0);
    return dusk + NO_TAP_REST.evening - tail;
  }

  /** Optional humming leaves room for the spoken goodbye, including its file if still on the way. */
  private humsEndBy(now: number, line: number | undefined): number {
    const narration = line ?? NightTiming.line + NightTiming.lineGiveUp;
    return (
      this.voicesEndBy(now) -
      Math.min(narration, NightWaitMax.line + NightTiming.lineGiveUp) -
      LINE_RETRY
    );
  }

  override update(now: number): StoryEffect[] {
    const effects = [...this.lines.update(now), ...this.watchStalls(now)];
    if (this.stage === 'free' ? this.stretch.over(now) : now >= this.nextStage) {
      if (this.stage === 'free') {
        this.stage = 'dusk';
        this.duskAt = now;
        this.nextStage = now + NightTiming.restAlone;
        this.next = now + NightTiming.toWindow;
        effects.push({ kind: 'light', light: 'evening' });
      } else if (this.stage === 'dusk') {
        // Nobody has tapped: the cats are tired by themselves.
        effects.push(...this.rest(now));
      }
    }
    if (this.errand === 'ready' && this.next === Infinity && now >= this.asleepBy) {
      // The cats have not settled in time: she fetches the box all the same.
      this.next = now + NightTiming.purring;
    }
    if (now >= this.next && this.settled()) {
      effects.push(...this.goOn(now));
    }
    if (this.doorWake && this.stage === 'asleep' && this.errand === 'gone') {
      effects.push(...this.tap({ kind: 'cat', cat: this.doorWake }, now));
      this.doorWake = undefined;
    }
    return effects;
  }

  /** The cats go to the rug. */
  private rest(now: number): StoryEffect[] {
    this.stage = 'resting';
    this.asleepBy = now + NightWaitMax.asleep;
    this.nextStage = Infinity;
    return [{ kind: 'night-rest' }];
  }

  /** Mrs Helenka's next step, on game time. */
  private goOn(now: number): StoryEffect[] {
    const effects: StoryEffect[] = [];
    const whose = AFTER_VOICE[this.errand];
    if (whose) {
      // Nothing cuts a voice or talks over it, also one that started late.
      const clips = this.clips();
      const voice = whose === 'helenka' ? clips.voice : clips.narration;
      const mayWait = whose === 'narrator' || now < this.humsEndBy(now, clips.line);
      if (voice === 'playing') {
        // Heard, and going on: waited for to its end.
        this.voiceSince = Infinity;
        this.heardVoice = true;
        this.next = now + VOICE_LOOK;
        return [];
      }
      if (this.heardVoice && this.errand === 'saying') {
        // The line has just been heard to its end, later than its estimate:
        // her pause before she goes counts from this observed end.
        this.heardVoice = false;
        this.next = now + NightTiming.leave;
        return [];
      }
      if (voice === 'stuck' && this.stalls[whose].live && mayWait) {
        // Standing still: waited for while its stalls stay within their
        // allowance (watchStalls drops it then, never one that plays on).
        this.next = now + VOICE_LOOK;
        return [];
      }
      if (voice === 'stuck') {
        // Its stalls used up their allowance (or it is none of this scene's):
        // dropped, and she goes on at once.
        effects.push({ kind: 'voice-drop', voice: whose });
        this.voiceSince = Infinity;
        this.heardVoice = false;
        return [...effects, ...this.step(now)];
      }
      if (voice !== 'idle') {
        // On its way (or stuck, not started by this scene): waited for
        // within the bound, then dropped, so it can never be heard late or
        // resume over what comes next.
        this.voiceSince = Math.min(this.voiceSince, now);
        if (mayWait && now - this.voiceSince < NightWaitMax.voice) {
          this.next = now + VOICE_LOOK;
          return [];
        }
        effects.push({ kind: 'voice-drop', voice: whose });
      }
    }
    this.voiceSince = Infinity;
    this.heardVoice = false;
    return [...effects, ...this.step(now)];
  }

  /** Her next step itself. */
  private step(now: number): StoryEffect[] {
    this.next = Infinity;
    switch (this.errand) {
      case 'home':
        this.errand = 'to-window';
        return [{ kind: 'helenka-walk', to: this.places.window }];
      case 'reaching':
        this.errand = 'closing';
        this.next = now + clipWait(NightTiming.closing, this.clips().window, NightWaitMax.closing);
        return [{ kind: 'window-close' }, { kind: 'sound', sound: 'window' }];
      case 'closing':
        this.errand = 'lowering';
        this.next = now + NightTiming.lower;
        return [{ kind: 'helenka-pose', pose: 'stand' }];
      case 'lowering':
        this.errand = 'to-place';
        return [{ kind: 'helenka-walk', to: this.places.place }];
      case 'ready':
        this.errand = 'fetching';
        this.next = now + NightTiming.fetch;
        return [
          { kind: 'helenka-face', facing: 1 },
          { kind: 'helenka-pose', pose: 'pat-spot' },
        ];
      case 'fetching':
        this.errand = 'holding';
        this.next = now + NightTiming.hold;
        return [
          { kind: 'helenka-face', facing: -1 },
          { kind: 'helenka-pose', pose: 'carry' },
          { kind: 'keepsake-take' },
        ];
      case 'holding':
        this.errand = 'lifting';
        this.next = now + NightTiming.lift;
        return [{ kind: 'helenka-pose', pose: 'place-high' }];
      case 'lifting':
        // Down with it: the scene tells the moment it stands (`keepsake-stands`).
        this.errand = 'placing';
        this.next = now + HELENKA_POSE_CHANGE + 400;
        return [{ kind: 'helenka-pose', pose: 'carry' }, { kind: 'keepsake-lower' }];
      case 'placing':
        // Never told: it is put there all the same.
        return [{ kind: 'keepsake-set' }, ...this.stands(now)];
      case 'setting':
        this.errand = 'straighten';
        // A tender hum still heard (a tap on her) plays out first.
        this.next = Math.max(now + NightTiming.straighten, this.humUntil);
        return [{ kind: 'helenka-pose', pose: 'stand' }];
      case 'straighten': {
        this.errand = 'humming';
        const clips = this.clips();
        // The spoken line gets its time first. A hum that cannot fit leaves the nod.
        const within = this.humsEndBy(now, clips.line) - now;
        if (within <= 0) {
          this.next = now;
          return [{ kind: 'helenka-nod' }];
        }
        const hum = clipWait(NightTiming.hum, clips.hum, NightWaitMax.hum);
        this.next =
          now + (clips.hum !== undefined && clips.hum > within ? 0 : Math.min(hum, within));
        this.voiceStarts('helenka');
        return [{ kind: 'sound', sound: 'helenka-goodnight', within }, { kind: 'helenka-nod' }];
      }
      case 'humming': {
        this.errand = 'saying';
        // The narrator's line only if it can end in time, and never later.
        const endBy = this.voicesEndBy(now);
        if (endBy <= now) {
          this.next = now;
          return [];
        }
        const giveUp = Math.min(NightTiming.lineGiveUp, endBy - now);
        this.voiceStarts('narrator');
        return this.lines.ask({ line: 'goodnight', giveUp, waitsForAudio: false, endBy }, now);
      }
      case 'saying':
        this.errand = 'leaving';
        return [{ kind: 'helenka-walk', to: this.places.out(), exit: true }];
      case 'to-window':
      case 'to-place':
      case 'leaving':
      case 'gone':
        return [];
    }
    return [];
  }

  /** The box stands on the windowsill, this very moment: it is heard, and remembered. */
  private stands(now: number): StoryEffect[] {
    this.errand = 'setting';
    this.next = now + clipWait(NightTiming.setting, this.clips().boxSill, NightWaitMax.setting);
    return [{ kind: 'sound', sound: 'box-sill' }, { kind: 'keepsake-remember' }];
  }

  /** She waits at her place and the cats sleep: the box comes next. */
  private fetchSoon(now: number): StoryEffect[] {
    if (this.errand === 'ready' && this.stage === 'asleep' && this.next === Infinity) {
      this.next = now + NightTiming.purring;
    }
    return [];
  }

  override report(event: StoryReport, now: number): StoryEffect[] {
    if (event.kind === 'door-request') {
      this.doorWake = event.cat;
      return this.stage === 'asleep' ? this.tap({ kind: 'cat', cat: event.cat }, now) : [];
    }
    if (event.kind === 'door-request-ended') {
      this.doorWake = undefined;
      return [];
    }
    if (event.kind === 'helenka-arrived') {
      return this.arrived(now);
    }
    if (event.kind === 'cats-asleep' && this.stage === 'resting') {
      this.stage = 'asleep';
      // Their purr lasts until she has left (`sound-end`): asleep only after
      // that, they sleep quietly, so no purr starts after its own end.
      const purr: StoryEffect[] =
        this.errand === 'gone' ? [] : [{ kind: 'sound', sound: 'night-purr' }];
      return [...purr, ...this.fetchSoon(now)];
    }
    if (event.kind === 'keepsake-stands' && this.errand === 'placing') {
      return this.stands(now);
    }
    return event.kind === 'line-answer' ? this.lines.report(event, now) : [];
  }

  /** She has arrived where she was sent. */
  private arrived(now: number): StoryEffect[] {
    if (this.errand === 'to-window') {
      this.errand = 'reaching';
      this.next = now + NightTiming.reach;
      return [
        { kind: 'helenka-face', facing: 1 },
        { kind: 'helenka-pose', pose: 'reach-up' },
      ];
    }
    if (this.errand === 'to-place') {
      this.errand = 'ready';
      return [
        { kind: 'helenka-face', facing: -1 },
        { kind: 'helenka-pose', pose: 'stand' },
        ...this.fetchSoon(now),
      ];
    }
    if (this.errand === 'leaving') {
      this.errand = 'gone';
      // She is out of sight; the purring fades, the room is quiet.
      return [{ kind: 'helenka-leave' }, { kind: 'sound-end', sound: 'night-purr' }];
    }
    return [];
  }

  override handlesTap(tap: StoryTap): boolean {
    if (this.wokeForPlay) {
      return false;
    }
    switch (this.stage) {
      case 'free':
      case 'resting':
        return tap.kind === 'helenka';
      case 'dusk':
        return tap.kind === 'helenka' || tap.kind === 'cat' || tap.kind === 'rug';
      case 'asleep':
        // The bowl and the patch take no taps from the cats in front of them.
        return tap.kind !== 'bowl' && tap.kind !== 'sun-patch';
    }
    return false;
  }

  override tap(tap: StoryTap, now: number, at?: Point): StoryEffect[] {
    if (tap.kind === 'helenka') {
      // Never a new hum over one still heard or on its way.
      const clips = this.clips();
      if (NODS_ONLY.has(this.errand) || clips.voice !== 'idle') {
        return [{ kind: 'helenka-nod' }];
      }
      const within = this.humsEndBy(now, clips.line) - now;
      if (within <= 0) {
        return [{ kind: 'helenka-nod' }];
      }
      this.humUntil =
        now + (clips.tender !== undefined && clips.tender <= within ? clips.tender : 0);
      this.voiceStarts('helenka');
      return [{ kind: 'sound', sound: 'helenka-tender', within }, { kind: 'helenka-nod' }];
    }
    if (this.stage === 'dusk') {
      if (tap.kind === 'cat') {
        return [{ kind: 'cat-heard', cat: tap.cat }, ...this.rest(now)];
      }
      return tap.kind === 'rug' ? [{ kind: 'child-voice' }, ...this.rest(now)] : [];
    }
    if (this.stage !== 'asleep' || this.wokeForPlay) {
      return [];
    }
    if (tap.kind === 'cat') {
      if (this.errand === 'gone') {
        this.wokeForPlay = true;
        return [{ kind: 'night-wake', cat: tap.cat }];
      }
      return [{ kind: 'cat-sleepy', cat: tap.cat }];
    }
    const near = at ?? ('point' in tap ? tap.point : undefined);
    return [{ kind: 'cat-stir', cat: near ? nearestSleeper(near) : 'naval' }];
  }

  /** What has happened so far, for tests. */
  progress(): { readonly stage: NightStage; readonly errand: Errand } {
    return { stage: this.stage, errand: this.errand };
  }

  done(_now: number): boolean {
    return this.wokeForPlay;
  }
}

/** Evening free play has no further story steps. */
export class EveningPlayBeat extends QuietBeat {
  readonly id = 'evening-play';

  done(): boolean {
    return false;
  }
}
