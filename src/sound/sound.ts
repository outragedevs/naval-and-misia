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
import type { CatName } from '../game/art';
import { cueUrls, parseSoundIndex } from './catalog';
import { SoundEngine } from './engine';
import { actionsFor, USED_CUES, walkLegEvents, type RestPose, type SoundEvent } from './events';

/** Folder of the exported audio under the app's base path. */
const AUDIO_BASE = `${import.meta.env.BASE_URL}audio/`;

const engine = new SoundEngine();
let started = false;

function dispatch(event: SoundEvent): void {
  if (started) {
    engine.run(actionsFor(event, Math.random));
  }
}

async function loadIndex(): Promise<void> {
  try {
    const response = await fetch(`${AUDIO_BASE}index.json`);
    if (!response.ok) {
      return;
    }
    const catalog = parseSoundIndex(await response.json(), AUDIO_BASE);
    // Actions asked for before this point wait in the engine and play now if
    // audio has started (see pending.ts); otherwise at the first tap.
    engine.setCatalog(catalog, cueUrls(catalog, USED_CUES));
  } catch {
    // No index or an unreadable one: the game stays silent.
  }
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

  helenkaHums(mood: 'enter' | 'puzzled' | 'tender'): void {
    dispatch({ type: 'helenka-hum', mood });
  },

  /** The room scene shuts down: the cats' reactions end with it. */
  roomLeft(): void {
    dispatch({ type: 'room-leave' });
  },
};
