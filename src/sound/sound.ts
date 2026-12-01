/**
 * The game's sound facade: scenes and actors report what happens, this module
 * turns it into sound. It is safe to call at any time; without exported audio
 * (any clone without the private audio checkout, CI) every call does nothing.
 *
 * At boot the game fetches `audio/index.json` (written by
 * `npm run sound:export`) and downloads the files of the cues free play uses.
 * Audio starts with the first tap; the room ambience starts then, or when the
 * index arrives if the tap came first. What the child does before both are
 * ready waits (see `pending.ts`), so the first tap is not silent.
 */
import { SOUND_INDEX } from 'virtual:sound-index';
import type { CatName } from '../game/art';
import { cueUrls, parseSoundIndex } from './catalog';
import { SoundEngine } from './engine';
import {
  lineAvailability,
  NarratorRequests,
  type LineAvailability,
  type NarratorAnswer,
} from './availability';
import {
  actionsFor,
  Channel,
  NARRATOR,
  USED_CUES,
  walkLegEvents,
  type RestPose,
  type SoundEvent,
} from './events';

/** Folder of the exported audio under the app's base path. */
const AUDIO_BASE = `${import.meta.env.BASE_URL}audio/`;

const engine = new SoundEngine();
let started = false;
/** The audio index: on its way, arrived, or missing (no request made counts as missing). */
let index: 'loading' | 'loaded' | 'failed' = 'loading';
/** The narrator's line asked for and not yet heard (see availability.ts). */
const narrator = new NarratorRequests();
/** When the index was asked for (performance.now()). */
let indexAskedAt = 0;

/** Listeners to every sound event (the e2e test hook, src/test-hook.ts). */
const listeners = new Set<(event: SoundEvent) => void>();

/** Calls `listener` with every sound event from now on; returns how to stop. */
export function listenToSoundEvents(listener: (event: SoundEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function dispatch(event: SoundEvent): void {
  for (const listener of listeners) {
    listener(event);
  }
  if (started) {
    engine.run(actionsFor(event, Math.random));
  }
}

async function loadIndex(): Promise<void> {
  try {
    const response = await fetch(`${AUDIO_BASE}${SOUND_INDEX}`);
    if (!response.ok) {
      index = 'failed';
      return;
    }
    const catalog = parseSoundIndex(await response.json(), AUDIO_BASE);
    // Actions asked for before this point wait in the engine and play now if
    // audio has started (see pending.ts); otherwise at the first tap.
    engine.setCatalog(catalog, cueUrls(catalog, USED_CUES));
    index = 'loaded';
  } catch {
    // No index or an unreadable one: the game stays silent.
    index = 'failed';
  }
}

/** Whether a narrator's line can be heard now (availability.ts), and the channel. */
function narratorStatus(line: keyof typeof NARRATOR): {
  readonly availability: LineAvailability;
  readonly status: ReturnType<SoundEngine['lineStatus']>;
} {
  const status = engine.lineStatus(Channel.narrator, [NARRATOR[line]]);
  const availability = lineAvailability({
    exported: import.meta.env.SOUND_EXPORTED,
    audio: status.audio,
    index: import.meta.env.SOUND_EXPORTED ? index : 'failed',
    waited: index === 'loading' ? performance.now() - indexAskedAt : 0,
    unlocked: status.unlocked,
    known: status.known,
    running: started && status.running,
    busy: status.busy,
  });
  return { availability, status };
}

export const gameSound = {
  /** Call once at boot. */
  init(): void {
    // Set at build time (vite.config.ts): only a build or dev server that
    // found exported audio asks for the index, so a game without audio makes
    // no failing request at all.
    if (started || !import.meta.env.SOUND_EXPORTED) {
      return;
    }
    started = true;
    indexAskedAt = performance.now();
    // Runs once audio has started and the index has arrived, in either order.
    engine.install(() => {
      dispatch({ type: 'unlock' });
    });
    void loadIndex();
  },

  catTapped(cat: CatName): void {
    dispatch({ type: 'cat-tap', cat });
  },

  /** A cat sets off on a leg of a walk (see `walkLegEvents`). */
  catWalking(cat: CatName, continuing = false): void {
    for (const event of walkLegEvents(cat, continuing)) {
      dispatch(event);
    }
  },

  /** The cat stopped what it was doing (also in the middle of a walk). */
  catStopped(cat: CatName): void {
    dispatch({ type: 'walk-stop', cat });
  },

  catArrived(cat: CatName, rest: RestPose): void {
    dispatch({ type: 'arrive', cat, rest });
  },

  catsHeadbump(...cats: CatName[]): void {
    dispatch({ type: 'headbump', cats });
  },

  /** A cat jumps onto the windowsill or down from it. */
  catJumped(cat: CatName): void {
    dispatch({ type: 'jump', cat });
  },

  yarnRolled(): void {
    dispatch({ type: 'yarn-roll' });
  },

  cupFell(): void {
    dispatch({ type: 'cup-fall' });
  },

  boxTapped(): void {
    dispatch({ type: 'box-tap' });
  },

  doorOpened(): void {
    dispatch({ type: 'door' });
  },

  helenkaWalking(): void {
    dispatch({ type: 'helenka-walk-start' });
  },

  helenkaStopped(): void {
    dispatch({ type: 'helenka-walk-stop' });
  },

  helenkaHums(mood: 'enter' | 'puzzled' | 'tender' | 'delighted'): void {
    dispatch({ type: 'helenka-hum', mood });
  },

  basketPushed(): void {
    dispatch({ type: 'basket-push' });
  },

  glassesWiggled(): void {
    dispatch({ type: 'glasses-wiggle' });
  },

  catCrawls(cat: CatName): void {
    dispatch({ type: 'crawl', cat });
  },

  glassesPicked(): void {
    dispatch({ type: 'glasses-pick' });
  },

  glassesOn(): void {
    dispatch({ type: 'glasses-on' });
  },

  /** Scene 0: a sleeping cat wakes up (it yawns). */
  catWakes(cat: CatName): void {
    dispatch({ type: 'wake', cat });
  },

  /**
   * One attempt of a narrator's line (the story asks again until it
   * gets an answer other than `later`): `played` once the line has really
   * started; `later` while it is requested and its file is on its way, or
   * while the page is hidden, another line plays or the index is briefly on
   * its way; `locked` while audio waits for the first tap; `unavailable`
   * when it cannot be heard in this game at all (no exported audio, no Web
   * Audio, no index or no such cue). `confirmOnly`: the attempt's last ask
   * before it is given up, which asks for nothing new. See availability.ts.
   */
  narratorHints(line: keyof typeof NARRATOR, attempt: number, confirmOnly = false): NarratorAnswer {
    const { availability, status } = narratorStatus(line);
    const result = narrator.attempt(status, availability, attempt, confirmOnly);
    if (result.play) {
      dispatch({ type: 'narrator', line });
    }
    return result.answer;
  },

  /**
   * Sound as it stands at a touch, asking for nothing: whether a narrator's
   * line could be heard at this very moment (availability.ts), and whether
   * the press now being handled is the one that set audio starting (a mouse
   * press unlocks audio before the game hears its tap). The wake-up reads it
   * at a touch, between its asks (src/game/wake.ts holdsTouch).
   */
  soundAtTouch(line: keyof typeof NARRATOR): {
    readonly availability: LineAvailability;
    readonly startedByTouch: boolean;
  } {
    return {
      availability: narratorStatus(line).availability,
      startedByTouch: engine.startedByLastGesture(),
    };
  },

  /**
   * The story's hint attempt ended unshown: a line asked for and not started
   * yet is dropped, so it never plays late, in another wait.
   */
  narratorCancel(): void {
    const status = engine.lineStatus(Channel.narrator, []);
    if (narrator.cancel(status)) {
      dispatch({ type: 'narrator-cancel' });
    }
  },

  /**
   * The room scene shuts down: the cats' reactions end with it, and so does
   * a narrator's line asked for there (its playback never counts for the
   * next room's story).
   */
  roomLeft(): void {
    dispatch({ type: 'room-leave' });
    narrator.leave();
  },
};
