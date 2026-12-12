/**
 * What the game sounds like: the mapping from things that happen in free play
 * to the cues that play. Pure rules, no Phaser and no Web Audio; the engine in
 * `engine.ts` carries the actions out. Times are in seconds.
 */
import { CAT_NAMES, type CatName } from '../game/art';
import type { GardenChime } from '../game/garden';
import {
  CAT_VOICE,
  Cue,
  HELENKA_HUM,
  INVITATIONS,
  NARRATOR,
  USED_CUES,
  type Invitation,
} from './cues';
import { GOODNIGHT_HUM_WAIT, NARRATOR_FILE_WAIT } from './narrator-wait';

/** The pose a cat settles into after a walk. */
export type RestPose = 'sit' | 'stand';

/**
 * The room's ambience: the quiet morning until scene 3 opens the window, then
 * the sunny day, and from scene 7 on the evening.
 */
export type Ambience = 'morning' | 'day' | 'evening';

export type SoundEvent =
  /** The first tap: audio may start (with the room's ambience as it is now). */
  | { readonly type: 'unlock'; readonly ambience: Ambience }
  /** The room's ambience changes (scene 3 opens the window; a restart brings the morning back). */
  | { readonly type: 'ambience'; readonly ambience: Ambience }
  | { readonly type: 'cat-tap'; readonly cat: CatName }
  | { readonly type: 'walk-start'; readonly cat: CatName }
  /** A cat stopped whatever it was doing, possibly in the middle of a walk. */
  | { readonly type: 'walk-stop'; readonly cat: CatName }
  | { readonly type: 'arrive'; readonly cat: CatName; readonly rest: RestPose }
  | { readonly type: 'headbump'; readonly cats: readonly CatName[] }
  /** A cat jumps onto the windowsill or down from it. */
  | { readonly type: 'jump'; readonly cat: CatName }
  /** The yarn ball rolls after a tap. */
  | { readonly type: 'yarn-roll' }
  /** The cup tips off the shelf (its cue holds the clink and the roll that follow). */
  | { readonly type: 'cup-fall' }
  /**
   * The cardboard box answers a tap with a wobble and the sound of the toy
   * tail swishing.
   */
  | { readonly type: 'box-tap' }
  /** The box finished wobbling or came to rest early. */
  | { readonly type: 'box-tail-end' }
  /** The room door opens: Mrs Helenka is coming. */
  | { readonly type: 'door' }
  /** Mrs Helenka sets off walking; her steps run until she stops. */
  | { readonly type: 'helenka-walk-start' }
  | { readonly type: 'helenka-walk-stop' }
  /** Mrs Helenka hums: greeting as she comes in, puzzled while searching, tender when tapped. */
  | {
      readonly type: 'helenka-hum';
      readonly mood: keyof typeof HELENKA_HUM;
      /** The action the hum belongs to, if it ends with it (her stroking: `STROKING`). */
      readonly tag?: string;
      /** Milliseconds by which it must have ended, else it is not started (PlayAction.longest). */
      readonly within?: number;
    }
  /** Scene 2: Naval pushes the heavy basket aside. */
  | { readonly type: 'basket-push' }
  /** Scene 2: the glasses' temple arm wiggles (a hint). */
  | { readonly type: 'glasses-wiggle' }
  /** Scene 2: a cat wriggles under the dresser for the glasses. */
  | { readonly type: 'crawl'; readonly cat: CatName }
  /** Scene 2: the glasses are picked up, and later put on. */
  | { readonly type: 'glasses-pick' }
  | { readonly type: 'glasses-on' }
  /** Scene 0: a sleeping cat wakes up with a yawn. */
  | { readonly type: 'wake'; readonly cat: CatName }
  /** Scene 3: Mrs Helenka strokes the cats. */
  | { readonly type: 'stroke' }
  /** Scene 3: she stops stroking (straightens up): the strokes fade with her hand. */
  | { readonly type: 'stroke-end' }
  /** Scene 3: she sets off from the cats: her tender hum fades as she goes. */
  | { readonly type: 'hum-end' }
  /** Scene 3: the curtains are drawn open, the window opens, a gust tugs the curtain. */
  | { readonly type: 'curtains' }
  | { readonly type: 'window' }
  | { readonly type: 'gust' }
  /** Scene 3: the gust startles a cat (a small surprised mew). */
  | { readonly type: 'startled'; readonly cat: CatName }
  /** Scene 3: a cat lands in the cardboard box (its jump's own landing is not heard). */
  | { readonly type: 'box-in'; readonly cat: CatName }
  /**
   * Scene 4: the companion has landed out of the box, on the floor right
   * before the head bump: its jump's cue ends there (its wooden landing
   * would come long after, over the head bump).
   */
  | { readonly type: 'jump-end'; readonly cat: CatName }
  /** Scene 4: the box trembles slightly (a hint). */
  | { readonly type: 'box-tremble' }
  /**
   * Scene 4: the child's cat lies beside the box and purrs deep and calm;
   * `deep`: the finger that tapped the box is still down (louder, longer).
   */
  | { readonly type: 'comfort-purr'; readonly deep: boolean }
  /** The finger that kept the comforting purr deep has let go: the purr goes on, softer. */
  | { readonly type: 'comfort-purr-calm' }
  /** Scene 4: the companion jumps out of the box and the comforting purr ends. */
  | { readonly type: 'comfort-purr-end' }
  /** Scene 5: a paw pats the sun patch. */
  | { readonly type: 'sun-catch' }
  | { readonly type: 'garden-chime'; readonly note: GardenChime }
  /** Scene 6: the bowl is set down on the floor, later nudged a little along it. */
  | { readonly type: 'bowl-down' }
  | { readonly type: 'bowl-nudge' }
  /** Scene 6: a cat licks its lips. */
  | { readonly type: 'lick'; readonly cat: CatName }
  /** Scene 6: a cat eats one treat. */
  | { readonly type: 'eat'; readonly cat: CatName }
  /** Scene 6: both cats eat from the bowl, until `eat-two-end` (the last treat is gone). */
  | { readonly type: 'eat-two' }
  | { readonly type: 'eat-two-end' }
  /** Scene 6: Mrs Helenka's hand rustles in her apron pocket. */
  | { readonly type: 'pocket' }
  /** Scene 6: a treat drops on the floor. */
  | { readonly type: 'treat-drop' }
  /** Scene 7: both cats purr as they fall asleep, until `night-purr-end` (Mrs Helenka has gone). */
  | { readonly type: 'night-purr' }
  | { readonly type: 'night-purr-end' }
  /** Scene 7: the box with two holes is set down on the windowsill. */
  | { readonly type: 'box-sill' }
  /** A later day: the box with two holes, a toy now, answers a tap. */
  | { readonly type: 'toy-tap' }
  /** Scene 7: a tapped cat answers in its sleep. */
  | { readonly type: 'sleepy'; readonly cat: CatName }
  /** The narrator speaks a line. */
  | {
      readonly type: 'narrator';
      readonly line: keyof typeof NARRATOR;
      /** Milliseconds by which it must have ended, else it is not started (PlayAction.longest). */
      readonly within?: number;
    }
  /** A narrator's line asked for and not started yet is dropped. */
  | { readonly type: 'narrator-cancel' }
  /** The narrator occasionally invites the child to try a toy. */
  | { readonly type: 'narrator-invite'; readonly line: Invitation }
  /** A door temporarily pauses the active room. */
  | { readonly type: 'room-pause' }
  /** The room scene shuts down (a restart): its cats' reactions end with it. */
  | { readonly type: 'room-leave' };

/**
 * Plays one file picked from the cues in `pool` on `channel`. A loop cue
 * loops; any other cue plays once, or back to back while `repeat` is set.
 */
export interface PlayAction {
  readonly op: 'play';
  readonly channel: string;
  readonly pool: readonly string[];
  /** Seconds before the sound starts. */
  readonly delay: number;
  readonly fadeIn: number;
  /** Level of this sound against the others: 1 is the master's own level. */
  readonly level: number;
  /** Seconds at full level before fading out; null plays until stopped (or the file ends). */
  readonly hold: number | null;
  readonly fadeOut: number;
  /** Chain files from the pool back to back until the channel is stopped. */
  readonly repeat: boolean;
  /**
   * Whether a sound already on the channel is replaced. When false, a playing
   * channel is left alone.
   */
  readonly restart: boolean;
  /**
   * Whether the sound already on the channel plays on until this one is
   * ready to start (its file downloaded and decoded), and fades out only as
   * this one starts, over `fadeOut`: no gap however slow the file is. If
   * this one never becomes ready (its file fails), the old one stays. When
   * false, the old sound fades out at once (the usual replacement).
   */
  readonly handover: boolean;
  /**
   * Milliseconds the sound may wait for its file before it is dropped and
   * its channel freed; null waits as long as it takes. Only the narrator's
   * one-shot line gives up (a hung download must not hold its channel);
   * the ambience and every ongoing sound start whenever their file arrives.
   */
  readonly fileWait: number | null;
  /**
   * Seconds into the file where the sound starts: a clip whose sound comes
   * after a quiet lead-in starts at it, in step with what it belongs to.
   * Ignored by loops.
   */
  readonly offset: number;
  /** Multiplier for the sample's normal speed and pitch. */
  readonly playbackRate?: number;
  /** Approved take names without file hashes or extensions, when only some fit this action. */
  readonly variantNames?: readonly string[];
  /**
   * Seconds after it was due by which the sound must have ended, or null.
   * When its file is there to start, a sound that would end later (its late
   * start plus its heard length) is not started at all: never cut once
   * audible, never heard past its time (scene 7's finale, src/game/night.ts).
   */
  readonly longest: number | null;
  /**
   * The action the sound belongs to, if it ends with that action (a
   * StopAction with the same tag ends only this request, never a later
   * sound on the same channel).
   */
  readonly tag?: string;
}

// How long the narrator's line waits for its file (see PlayAction.fileWait);
// in a module of its own so the story can use it without the sound tables.
export { NARRATOR_FILE_WAIT };

/** Fades the channel out and stops it, including a sound that has not started yet. */
export interface StopAction {
  readonly op: 'stop';
  readonly channel: string;
  readonly fadeOut: number;
  /**
   * Only when the channel's current sound (playing or still loading) carries
   * this tag: an action ends its own sound, not one that came after it.
   */
  readonly tag?: string;
}

/**
 * Changes the level of what plays on a channel, over `ramp` seconds, keeping
 * its timing (a hold and its fade-out stay where they were); a sound on the
 * channel still waiting for its file starts at the new level.
 */
export interface LevelAction {
  readonly op: 'level';
  readonly channel: string;
  readonly level: number;
  readonly ramp: number;
}

export type SoundAction = PlayAction | StopAction | LevelAction;

export { CAT_VOICE, Cue, HELENKA_HUM, NARRATOR, USED_CUES };

/** Chance that a cat sitting down after a walk yawns. */
export const YAWN_CHANCE = 0.15;

/**
 * The room ambience plays at half the level of everything else, so it stays
 * a background behind the cats (the owner's call after hearing the game).
 */
export const AMBIENCE_LEVEL = 0.5;

/** The ambience cue of each room ambience. */
export const AMBIENCE_CUE: Readonly<Record<Ambience, string>> = {
  morning: Cue.ambienceMorning,
  day: Cue.ambienceDay,
  evening: Cue.ambienceEvening,
};

/**
 * The comforting purr's level against the others: full while the finger
 * that tapped the box stays down (`deep`), a little softer otherwise.
 */
export const COMFORT_PURR_LEVEL = { deep: 1, calm: 0.7 } as const;

/**
 * The purr of both falling asleep (scene 7) against the others: under the
 * good night hum and the narrator's line.
 */
export const NIGHT_PURR_LEVEL = 0.6;

/** A sleeping cat's answer to a tap (scene 7) against the others: half asleep. */
export const SLEEPY_LEVEL = 0.4;

export const Timing = {
  ambienceFadeIn: 2,
  /** Short fades that keep starts and stops free of clicks. */
  edge: 0.03,
  /** A tapped cat cuts its previous sound short this quickly. */
  voiceCut: 0.06,
  stepsFadeOut: 0.12,
  yawnDelay: 0.7,
  /** The purr sets in while the head bump's own sound ends. */
  purrDelay: 0.8,
  purrFadeIn: 0.6,
  purrHold: 3,
  purrFadeOut: 2,
  /** A purr fades this quickly when a cat walks off, so it ends with the head bump. */
  purrPart: 0.4,
  /** Reactions still playing fade this quickly when the room shuts down. */
  leave: 0.2,
  /** One ambience fades into the next (scene 3 opens the window) over this long. */
  ambienceChange: 2.5,
  /** The comforting purr settles to its softer level this quickly when the finger lets go. */
  comfortPurrSettle: 0.4,
  /** Her strokes fade this quickly when she straightens up (hum-stroke runs 4 s). */
  strokeEnd: 0.3,
  /** Her tender hum fades over this long as she sets off from the cats. */
  humEnd: 0.6,
  /**
   * `cat-startled` starts with a quiet second; its mew lies at about 1.0 to
   * 1.75 s and its quick steps at about 2.9 to 3.7 s (measured on the
   * exported file). The cue starts at the mew, so it sounds while the cat
   * holds its startled pose, and fades out before the steps: the run to the
   * box has its own footsteps.
   */
  startledOffset: 0.95,
  startledHold: 0.8,
  startledFade: 0.15,
  /**
   * `obj-window` is near silent for its first 2 s; its latch click comes at
   * about 2.1 s and its creak ends at about 3.2 s. The cue starts just before
   * the click, so it sounds as the sash opens.
   */
  windowOffset: 1.95,
  /**
   * A jump's cue fades this quickly where a scene ends it at the landing:
   * `cat-jump` takes off at about 0.3 s but lands only at about 2.0 s, long
   * after a 0.5 s jump has landed.
   */
  jumpEnd: 0.1,
  /** `obj-bowl-down` starts with a near silent 0.09 s before its clunk. */
  bowlDownOffset: 0.08,
  /** The crunching of both cats fades out over this long once the bowl is empty. */
  eatTwoEnd: 0.5,
  /** The purr of both cats falling asleep sets in and fades out softly (scene 7). */
  nightPurrIn: 1.5,
  nightPurrEnd: 5,
} as const;

export const Channel = {
  ambience: 'ambience',
  headbump: 'headbump',
  purr: 'purr',
  comfortPurr: 'purr:comfort',
  nightPurr: 'purr:night',
  voice: (cat: CatName) => `voice:${cat}`,
  steps: (cat: CatName) => `steps:${cat}`,
  yawn: (cat: CatName) => `yawn:${cat}`,
  jump: (cat: CatName) => `jump:${cat}`,
  yarn: 'yarn',
  cup: 'cup',
  box: 'box',
  door: 'door',
  helenkaSteps: 'helenka:steps',
  helenkaVoice: 'helenka:voice',
  basket: 'basket',
  glasses: 'glasses',
  crawl: (cat: CatName) => `crawl:${cat}`,
  narrator: 'narrator',
  invitation: 'narrator:invitation',
  helenkaHands: 'helenka:hands',
  window: 'window',
  gust: 'gust',
  patch: 'patch',
  chime: (note: GardenChime) => `chime:${note}`,
  bowl: 'bowl',
  eatTwo: 'eat-two',
  treat: 'treat',
  eat: (cat: CatName) => `eat:${cat}`,
  lick: (cat: CatName) => `lick:${cat}`,
  keepsake: 'keepsake',
} as const;

// Takes 1 and 2 ring around 1047 Hz. The other sun catches use different pitches.
const CHIME_TAKES = [`${Cue.sunCatch}-1`, `${Cue.sunCatch}-2`];
// Transpose both compatible takes to the same three notes.
const CHIME_RATES = { low: 2 ** (-4 / 12), mid: 1, high: 2 ** (3 / 12) };

function play(
  channel: string,
  pool: readonly string[],
  options: Partial<Omit<PlayAction, 'op' | 'channel' | 'pool'>> = {},
): PlayAction {
  return {
    op: 'play',
    channel,
    pool,
    delay: 0,
    fadeIn: 0,
    level: 1,
    hold: null,
    fadeOut: Timing.edge,
    repeat: false,
    restart: true,
    handover: false,
    fileWait: null,
    offset: 0,
    longest: null,
    ...options,
  };
}

/** A sound's `longest` from an event's `within` (ms), if it has one. */
function longestOf(within: number | undefined): { readonly longest?: number } {
  return within === undefined ? {} : { longest: Math.max(0, within) / 1000 };
}

function stop(channel: string, fadeOut: number, tag?: string): StopAction {
  return tag === undefined
    ? { op: 'stop', channel, fadeOut }
    : { op: 'stop', channel, fadeOut, tag };
}

/** The tag of the sounds that belong to her stroking (scene 3): her strokes and tender hum. */
export const STROKING = 'stroking';

/** The tag of the sound of both cats eating (scene 6): it ends with their eating, nothing else does. */
export const SHARING = 'sharing';

/** The tag of the purr of both cats falling asleep (scene 7): only its own end stops it. */
export const GOOD_NIGHT = 'good-night';

/**
 * The events of a cat setting off on one leg of a walk. A fresh walk stops
 * what the cat was doing and starts its footsteps. The next leg of the same
 * walk (a detour around the other cat, the last step to a head bump) or a new
 * target for a cat that is already walking (`continuing`) sends nothing, so
 * one footstep run goes on without a restart or a gap; it ends on arrival
 * (`arrive`, or the stop of whatever comes next).
 */
export function walkLegEvents(cat: CatName, continuing: boolean): SoundEvent[] {
  return continuing
    ? []
    : [
        { type: 'walk-stop', cat },
        { type: 'walk-start', cat },
      ];
}

/**
 * The sound actions for an event. `random` returns a number in [0, 1) and
 * decides the rare yawn.
 */
export function actionsFor(event: SoundEvent, random: () => number): SoundAction[] {
  switch (event.type) {
    case 'unlock':
      return [
        play(Channel.ambience, [AMBIENCE_CUE[event.ambience]], {
          fadeIn: Timing.ambienceFadeIn,
          level: AMBIENCE_LEVEL,
          restart: false,
        }),
      ];
    case 'ambience':
      // The new ambience replaces the old one on its channel, at the same
      // half level: the old one plays on until the new one is ready, then
      // fades as the new one fades in; if the new file fails, the old stays.
      return [
        play(Channel.ambience, [AMBIENCE_CUE[event.ambience]], {
          fadeIn: Timing.ambienceChange,
          level: AMBIENCE_LEVEL,
          fadeOut: Timing.ambienceChange,
          handover: true,
        }),
      ];
    case 'cat-tap':
      return [
        stop(Channel.yawn(event.cat), Timing.edge),
        play(Channel.voice(event.cat), CAT_VOICE[event.cat], { fadeOut: Timing.voiceCut }),
      ];
    case 'walk-start':
      return [
        stop(Channel.yawn(event.cat), Timing.edge),
        // A head bump is between both cats, so whichever walks off parts
        // them: a purr not started yet is cancelled, one already playing fades.
        stop(Channel.purr, Timing.purrPart),
        play(Channel.steps(event.cat), [Cue.steps], {
          fadeIn: Timing.edge,
          fadeOut: Timing.stepsFadeOut,
          repeat: true,
        }),
      ];
    case 'walk-stop':
      return [stop(Channel.steps(event.cat), Timing.stepsFadeOut)];
    case 'arrive':
      return [
        stop(Channel.steps(event.cat), Timing.stepsFadeOut),
        ...(event.rest === 'sit' && random() < YAWN_CHANCE
          ? [play(Channel.yawn(event.cat), [Cue.yawn], { delay: Timing.yawnDelay })]
          : []),
      ];
    case 'headbump':
      return [
        ...event.cats.map((cat) => stop(Channel.yawn(cat), Timing.edge)),
        play(Channel.headbump, [Cue.headbump]),
        play(Channel.purr, [Cue.purr, Cue.purrTwo], {
          delay: Timing.purrDelay,
          fadeIn: Timing.purrFadeIn,
          hold: Timing.purrHold,
          fadeOut: Timing.purrFadeOut,
        }),
      ];
    case 'jump':
      return [
        stop(Channel.yawn(event.cat), Timing.edge),
        // A jump parts a head bump like walking off does (see walk-start).
        stop(Channel.purr, Timing.purrPart),
        play(Channel.jump(event.cat), [Cue.jump]),
      ];
    case 'yarn-roll':
      // A new swat restarts the roll, and its sound with it.
      return [play(Channel.yarn, [Cue.yarn])];
    case 'cup-fall':
      return [play(Channel.cup, [Cue.cupFall])];
    case 'box-tap':
      return [play(Channel.box, [Cue.boxTail], { tag: Cue.boxTail })];
    case 'box-tail-end':
      return [stop(Channel.box, Timing.edge, Cue.boxTail)];
    case 'door':
      return [play(Channel.door, [Cue.door])];
    case 'helenka-walk-start':
      // One run of steps for the whole walk, like the cats' footsteps.
      return [
        play(Channel.helenkaSteps, [Cue.helenkaSteps], {
          fadeIn: Timing.edge,
          fadeOut: Timing.stepsFadeOut,
          repeat: true,
        }),
      ];
    case 'helenka-walk-stop':
      return [stop(Channel.helenkaSteps, Timing.stepsFadeOut)];
    case 'helenka-hum':
      // A new hum cuts the last one short: she mumbles one thing at a time.
      // The good night hum may start as late as scene 7 waits for it.
      return [
        play(Channel.helenkaVoice, [HELENKA_HUM[event.mood]], {
          fadeOut: Timing.voiceCut,
          ...(event.tag === undefined ? {} : { tag: event.tag }),
          ...(event.mood === 'goodnight' ? { fileWait: GOODNIGHT_HUM_WAIT } : {}),
          ...longestOf(event.within),
        }),
      ];
    case 'basket-push':
      return [play(Channel.basket, [Cue.basketPush])];
    case 'glasses-wiggle':
      return [play(Channel.glasses, [Cue.glassesWiggle])];
    case 'glasses-pick':
      return [play(Channel.glasses, [Cue.glassesPick])];
    case 'glasses-on':
      return [play(Channel.glasses, [Cue.glassesOn])];
    case 'crawl':
      return [play(Channel.crawl(event.cat), [Cue.crawl])];
    case 'wake':
      return [play(Channel.yawn(event.cat), [Cue.yawn])];
    case 'stroke':
      return [play(Channel.helenkaHands, [Cue.stroke], { tag: STROKING })];
    // Each ends only the sound her stroking started: a tap answer that has
    // taken the channel since goes on.
    case 'stroke-end':
      return [stop(Channel.helenkaHands, Timing.strokeEnd, STROKING)];
    case 'hum-end':
      return [stop(Channel.helenkaVoice, Timing.humEnd, STROKING)];
    case 'curtains':
      return [play(Channel.window, [Cue.curtains])];
    case 'window':
      return [play(Channel.window, [Cue.window], { offset: Timing.windowOffset })];
    case 'gust':
      return [play(Channel.gust, [Cue.gust])];
    case 'startled':
      return [
        stop(Channel.yawn(event.cat), Timing.edge),
        play(Channel.voice(event.cat), [Cue.startled], {
          offset: Timing.startledOffset,
          hold: Timing.startledHold,
          fadeOut: Timing.startledFade,
        }),
      ];
    case 'box-in':
      return [
        // A jump's cue ends with a landing on wood: in the box, the
        // cardboard is heard instead.
        stop(Channel.jump(event.cat), Timing.edge),
        play(Channel.box, [Cue.boxIn]),
      ];
    case 'box-tremble':
      return [play(Channel.box, [Cue.boxTremble])];
    case 'jump-end':
      return [stop(Channel.jump(event.cat), Timing.jumpEnd)];
    case 'comfort-purr': {
      const mood = event.deep ? 'deep' : 'calm';
      return [
        stop(Channel.purr, Timing.purrFadeOut),
        play(Channel.comfortPurr, [Cue.purrDeep], {
          fadeIn: Timing.purrFadeIn,
          level: COMFORT_PURR_LEVEL[mood],
          repeat: true,
        }),
      ];
    }
    case 'comfort-purr-calm':
      return [
        {
          op: 'level',
          channel: Channel.comfortPurr,
          level: COMFORT_PURR_LEVEL.calm,
          ramp: Timing.comfortPurrSettle,
        },
      ];
    case 'comfort-purr-end':
      return [stop(Channel.comfortPurr, Timing.purrPart)];
    case 'sun-catch':
      return [play(Channel.patch, [Cue.sunCatch])];
    case 'garden-chime':
      return [
        play(Channel.chime(event.note), [Cue.sunCatch], {
          playbackRate: CHIME_RATES[event.note],
          variantNames: CHIME_TAKES,
          level: 0.35,
          // Use the opening strike and its decay before the later paw sounds.
          hold: 0.56,
          fadeOut: 0.17,
        }),
      ];
    case 'bowl-down':
      return [play(Channel.bowl, [Cue.bowlDown], { offset: Timing.bowlDownOffset })];
    case 'bowl-nudge':
      return [play(Channel.bowl, [Cue.bowlNudge])];
    case 'lick':
      return [play(Channel.lick(event.cat), [Cue.lick])];
    case 'eat':
      return [stop(Channel.yawn(event.cat), Timing.edge), play(Channel.eat(event.cat), [Cue.eat])];
    case 'eat-two':
      return [
        ...CAT_NAMES.map((cat) => stop(Channel.yawn(cat), Timing.edge)),
        play(Channel.eatTwo, [Cue.eatTwo], { tag: SHARING }),
      ];
    case 'eat-two-end':
      return [stop(Channel.eatTwo, Timing.eatTwoEnd, SHARING)];
    case 'pocket':
      return [play(Channel.helenkaHands, [Cue.pocket])];
    case 'treat-drop':
      return [play(Channel.treat, [Cue.treatDrop])];
    case 'night-purr':
      return [
        ...CAT_NAMES.map((cat) => stop(Channel.yawn(cat), Timing.edge)),
        stop(Channel.purr, Timing.edge),
        play(Channel.nightPurr, [Cue.purrTwo], {
          // It lasts until `night-purr-end`: a late start of audio still starts it.
          repeat: true,
          fadeIn: Timing.nightPurrIn,
          level: NIGHT_PURR_LEVEL,
          tag: GOOD_NIGHT,
        }),
      ];
    case 'night-purr-end':
      return [stop(Channel.nightPurr, Timing.nightPurrEnd, GOOD_NIGHT)];
    case 'box-sill':
      return [play(Channel.keepsake, [Cue.boxSill])];
    case 'toy-tap':
      return [play(Channel.keepsake, [Cue.boxTail])];
    case 'sleepy':
      // Its trill only, the first of its voices, far softer than awake.
      return [
        play(Channel.voice(event.cat), CAT_VOICE[event.cat].slice(0, 1), {
          level: SLEEPY_LEVEL,
          fadeOut: Timing.voiceCut,
        }),
      ];
    case 'narrator':
      // A line is never cut short by the next: it plays to its end.
      return [
        play(Channel.narrator, [NARRATOR[event.line]], {
          restart: false,
          fileWait: NARRATOR_FILE_WAIT,
          ...longestOf(event.within),
        }),
      ];
    case 'narrator-cancel':
      return [stop(Channel.narrator, Timing.edge)];
    case 'narrator-invite':
      return [
        play(Channel.invitation, [INVITATIONS[event.line]], {
          restart: false,
          fileWait: 1_500,
          tag: event.line,
        }),
      ];
    case 'room-pause':
    case 'room-leave':
      // Every reaction channel: what waits or is scheduled is dropped, what
      // plays fades. The ambience continues through a door, as does a line
      // the narrator has already started.
      return [
        stop(Channel.headbump, Timing.leave),
        stop(Channel.purr, Timing.leave),
        stop(Channel.yarn, Timing.leave),
        stop(Channel.cup, Timing.leave),
        stop(Channel.box, Timing.leave),
        stop(Channel.door, Timing.leave),
        stop(Channel.basket, Timing.leave),
        stop(Channel.glasses, Timing.leave),
        ...(event.type === 'room-leave'
          ? [
              stop(Channel.narrator, Timing.leave),
              stop(Channel.invitation, Timing.leave),
              stop(Channel.helenkaVoice, Timing.leave),
              stop(Channel.helenkaSteps, Timing.leave),
              stop(Channel.comfortPurr, Timing.leave),
              stop(Channel.nightPurr, Timing.leave),
              stop(Channel.eatTwo, Timing.leave),
            ]
          : []),
        stop(Channel.helenkaHands, Timing.leave),
        stop(Channel.window, Timing.leave),
        stop(Channel.gust, Timing.leave),
        stop(Channel.patch, Timing.leave),
        stop(Channel.chime('low'), Timing.leave),
        stop(Channel.chime('mid'), Timing.leave),
        stop(Channel.chime('high'), Timing.leave),
        stop(Channel.bowl, Timing.leave),
        stop(Channel.treat, Timing.leave),
        stop(Channel.keepsake, Timing.leave),
        ...CAT_NAMES.flatMap((cat) => [
          stop(Channel.voice(cat), Timing.leave),
          stop(Channel.yawn(cat), Timing.leave),
          stop(Channel.steps(cat), Timing.leave),
          stop(Channel.jump(cat), Timing.leave),
          stop(Channel.crawl(cat), Timing.leave),
          stop(Channel.eat(cat), Timing.leave),
          stop(Channel.lick(cat), Timing.leave),
        ]),
      ];
  }
  return [];
}
