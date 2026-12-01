/**
 * What the game sounds like: the mapping from things that happen in free play
 * to the cues that play. Pure rules, no Phaser and no Web Audio; the engine in
 * `engine.ts` carries the actions out. Times are in seconds.
 */
import { CAT_NAMES, type CatName } from '../game/art';
import { CAT_VOICE, Cue, HELENKA_HUM, NARRATOR, USED_CUES } from './cues';
import { NARRATOR_FILE_WAIT } from './narrator-wait';

/** The pose a cat settles into after a walk. */
export type RestPose = 'sit' | 'stand';

export type SoundEvent =
  /** The first tap: audio may start. */
  | { readonly type: 'unlock' }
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
   * The cardboard box answers a tap. Its cue is the tail swishing inside the
   * box; until there is art for the tail, the box itself wobbles to it.
   */
  | { readonly type: 'box-tap' }
  /** The room door opens: Mrs Helenka is coming. */
  | { readonly type: 'door' }
  /** Mrs Helenka sets off walking; her steps run until she stops. */
  | { readonly type: 'helenka-walk-start' }
  | { readonly type: 'helenka-walk-stop' }
  /** Mrs Helenka hums: greeting as she comes in, puzzled while searching, tender when tapped. */
  | { readonly type: 'helenka-hum'; readonly mood: keyof typeof HELENKA_HUM }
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
  /** The narrator speaks a line. */
  | { readonly type: 'narrator'; readonly line: keyof typeof NARRATOR }
  /** A narrator's line asked for and not started yet is dropped. */
  | { readonly type: 'narrator-cancel' }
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
   * Milliseconds the sound may wait for its file before it is dropped and
   * its channel freed; null waits as long as it takes. Only the narrator's
   * one-shot line gives up (a hung download must not hold its channel);
   * the ambience and every ongoing sound start whenever their file arrives.
   */
  readonly fileWait: number | null;
}

// How long the narrator's line waits for its file (see PlayAction.fileWait);
// in a module of its own so the story can use it without the sound tables.
export { NARRATOR_FILE_WAIT };

/** Fades the channel out and stops it, including a sound that has not started yet. */
export interface StopAction {
  readonly op: 'stop';
  readonly channel: string;
  readonly fadeOut: number;
}

export type SoundAction = PlayAction | StopAction;

export { CAT_VOICE, Cue, HELENKA_HUM, NARRATOR, USED_CUES };

/** Chance that a cat sitting down after a walk yawns. */
export const YAWN_CHANCE = 0.15;

/**
 * The room ambience plays at half the level of everything else, so it stays
 * a background behind the cats (the owner's call after hearing the game).
 */
export const AMBIENCE_LEVEL = 0.5;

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
} as const;

export const Channel = {
  ambience: 'ambience',
  headbump: 'headbump',
  purr: 'purr',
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
} as const;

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
    fileWait: null,
    ...options,
  };
}

function stop(channel: string, fadeOut: number): StopAction {
  return { op: 'stop', channel, fadeOut };
}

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
        play(Channel.ambience, [Cue.ambience], {
          fadeIn: Timing.ambienceFadeIn,
          level: AMBIENCE_LEVEL,
          restart: false,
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
      return [play(Channel.box, [Cue.boxTail])];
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
      return [play(Channel.helenkaVoice, [HELENKA_HUM[event.mood]], { fadeOut: Timing.voiceCut })];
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
    case 'narrator':
      // A line is never cut short by the next: it plays to its end.
      return [
        play(Channel.narrator, [NARRATOR[event.line]], {
          restart: false,
          fileWait: NARRATOR_FILE_WAIT,
        }),
      ];
    case 'narrator-cancel':
      return [stop(Channel.narrator, Timing.edge)];
    case 'room-leave':
      // Every reaction channel: what waits or is scheduled is dropped, what
      // plays fades. The ambience belongs to the room, which comes back, and
      // goes on.
      return [
        stop(Channel.headbump, Timing.leave),
        stop(Channel.purr, Timing.leave),
        stop(Channel.yarn, Timing.leave),
        stop(Channel.cup, Timing.leave),
        stop(Channel.box, Timing.leave),
        stop(Channel.door, Timing.leave),
        stop(Channel.helenkaSteps, Timing.leave),
        stop(Channel.helenkaVoice, Timing.leave),
        stop(Channel.basket, Timing.leave),
        stop(Channel.glasses, Timing.leave),
        stop(Channel.narrator, Timing.leave),
        ...CAT_NAMES.flatMap((cat) => [
          stop(Channel.voice(cat), Timing.leave),
          stop(Channel.yawn(cat), Timing.leave),
          stop(Channel.steps(cat), Timing.leave),
          stop(Channel.jump(cat), Timing.leave),
          stop(Channel.crawl(cat), Timing.leave),
        ]),
      ];
  }
  return [];
}
