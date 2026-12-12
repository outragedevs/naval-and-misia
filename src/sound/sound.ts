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
import type { GardenChime } from '../game/garden';
import { cueUrls, parseSoundIndex } from './catalog';
import { RoomAmbience } from './ambience';
import { SoundEngine, type VoiceState } from './engine';
import { INVITATIONS, type Invitation } from './cues';
import { ToyInvitations } from './invitations';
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
  STROKING,
  USED_CUES,
  walkLegEvents,
  type Ambience,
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
/** The room's ambience: it starts with audio, and changes with the room's light. */
const roomAmbience = new RoomAmbience();

const invitations = new ToyInvitations({
  availability: (line) => narratorStatus(INVITATIONS[line], Channel.invitation).availability,
  play: (line) => dispatch({ type: 'narrator-invite', line }),
  dropWaiting: (line) => engine.dropWaiting(Channel.invitation, line),
});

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
function narratorStatus(
  cue: string,
  channel: typeof Channel.narrator | typeof Channel.invitation = Channel.narrator,
): {
  readonly availability: LineAvailability;
  readonly status: ReturnType<SoundEngine['lineStatus']>;
} {
  const status = engine.lineStatus(channel, [cue]);
  const other = channel === Channel.narrator ? Channel.invitation : Channel.narrator;
  const availability = lineAvailability({
    exported: import.meta.env.SOUND_EXPORTED,
    audio: status.audio,
    index: import.meta.env.SOUND_EXPORTED ? index : 'failed',
    waited: index === 'loading' ? performance.now() - indexAskedAt : 0,
    unlocked: status.unlocked,
    known: status.known,
    running: started && status.running,
    busy: status.busy || engine.lineStatus(other, []).busy,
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
      dispatch(roomAmbience.unlock());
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

  /** The cardboard toy's wobble is over. */
  boxTailEnded(): void {
    dispatch({ type: 'box-tail-end' });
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

  /** Her hum; `within` (ms): it must have ended by then, else it is not started. */
  helenkaHums(
    mood: 'enter' | 'puzzled' | 'tender' | 'delighted' | 'goodnight',
    within?: number,
  ): void {
    dispatch({ type: 'helenka-hum', mood, ...(within === undefined ? {} : { within }) });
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
   * The room's ambience: the morning while the window is closed, the day
   * once scene 3 has opened it, the evening in scene 7. Changes only when it is another one; before
   * audio is ready it is only remembered, and starts with audio, once
   * (RoomAmbience).
   */
  setAmbience(next: Ambience): void {
    for (const event of roomAmbience.set(next)) {
      dispatch(event);
    }
  },

  /** Scene 3: Mrs Helenka strokes the cats. */
  catsStroked(): void {
    dispatch({ type: 'stroke' });
  },

  curtainsOpened(): void {
    dispatch({ type: 'curtains' });
  },

  windowOpened(): void {
    dispatch({ type: 'window' });
  },

  gustBlew(): void {
    dispatch({ type: 'gust' });
  },

  /** Scene 3: the gust startles the companion. */
  catStartled(cat: CatName): void {
    dispatch({ type: 'startled', cat });
  },

  /** Scene 3: the companion hops into the box. */
  boxEntered(cat: CatName): void {
    dispatch({ type: 'box-in', cat });
  },

  /** The cat landed out of the box or after a pounce, so its jump cue ends. */
  jumpEnded(cat: CatName): void {
    dispatch({ type: 'jump-end', cat });
  },

  /** Scene 3: her tender hum as she bends to the cats, which ends with the stroking (hum-end). */
  strokeHum(): void {
    dispatch({ type: 'helenka-hum', mood: 'tender', tag: STROKING });
  },

  /** Scene 3: Mrs Helenka straightens up from stroking; her strokes fade. */
  strokeEnded(): void {
    dispatch({ type: 'stroke-end' });
  },

  /** Scene 3: she sets off from the cats; her tender hum fades. */
  humEnded(): void {
    dispatch({ type: 'hum-end' });
  },

  /**
   * How long the sound of `event` is heard, in milliseconds: its decoded
   * clip as the event plays it (from its offset, up to its hold and fade).
   * Undefined while audio does not run or its file is not decoded yet (no
   * exported audio, no tap yet, a slow download): the scene then keeps its
   * fixed timing, so nothing ever waits on audio.
   */
  heardLength(event: SoundEvent): number | undefined {
    if (!started) {
      return undefined;
    }
    const play = actionsFor(event, Math.random).find((action) => action.op === 'play');
    const seconds = play?.op === 'play' ? engine.heardLength(play) : undefined;
    return seconds === undefined ? undefined : seconds * 1000;
  },

  /** Scene 4: the box trembles (a hint). */
  boxTrembled(): void {
    dispatch({ type: 'box-tremble' });
  },

  /** Scene 4: the child's cat lies beside the box and purrs; `deep` while the finger stays down. */
  comfortPurr(deep: boolean): void {
    dispatch({ type: 'comfort-purr', deep });
  },

  /** Scene 4: the finger that kept the purr deep has let go; the purr goes on, softer. */
  comfortPurrCalm(): void {
    dispatch({ type: 'comfort-purr-calm' });
  },

  /** The companion jumps out of the box. */
  comfortPurrEnded(): void {
    dispatch({ type: 'comfort-purr-end' });
  },

  /** Scene 5: a paw pats the sun patch. */
  sunCaught(): void {
    dispatch({ type: 'sun-catch' });
  },

  gardenChime(note: GardenChime): void {
    dispatch({ type: 'garden-chime', note });
  },

  /** Scene 6: the bowl is set down; nudged a little along the floor. */
  bowlSetDown(): void {
    dispatch({ type: 'bowl-down' });
  },

  bowlNudged(): void {
    dispatch({ type: 'bowl-nudge' });
  },

  /** Scene 6: a cat licks its lips; a cat eats one treat. */
  catLicks(cat: CatName): void {
    dispatch({ type: 'lick', cat });
  },

  catEats(cat: CatName): void {
    dispatch({ type: 'eat', cat });
  },

  /** Scene 6: both cats eat from the bowl, until they have finished. */
  catsEat(): void {
    dispatch({ type: 'eat-two' });
  },

  catsEaten(): void {
    dispatch({ type: 'eat-two-end' });
  },

  /** Scene 6: her hand in her pocket; a treat drops on the floor. */
  pocketRustled(): void {
    dispatch({ type: 'pocket' });
  },

  treatDropped(): void {
    dispatch({ type: 'treat-drop' });
  },

  /**
   * Scene 7: whether Mrs Helenka's voice (a hum) is heard now, still on its
   * way (its file loading, or waiting for audio to start and still in time)
   * or quiet: nothing of the story cuts it or talks over it.
   */
  helenkaVoice(): VoiceState {
    return started ? engine.voiceState(Channel.helenkaVoice) : 'idle';
  },

  /** Scene 7: the narrator's voice the same way (her leaving waits for the line's end). */
  narratorVoice(): VoiceState {
    return started ? engine.voiceState(Channel.narrator) : 'idle';
  },

  /**
   * Scene 7: what Mrs Helenka's voice or the narrator's was asked to play and
   * is not heard progressing is dropped (stopped); one heard playing plays on.
   */
  dropVoice(voice: 'helenka' | 'narrator'): void {
    engine.dropUnheard(voice === 'helenka' ? Channel.helenkaVoice : Channel.narrator);
  },

  /** Scene 7: both cats purr as they fall asleep, until Mrs Helenka has gone. */
  nightPurr(): void {
    dispatch({ type: 'night-purr' });
  },

  nightPurrEnded(): void {
    dispatch({ type: 'night-purr-end' });
  },

  /** Scene 7: the box with two holes stands on the windowsill; on a later day it is a toy. */
  boxOnSill(): void {
    dispatch({ type: 'box-sill' });
  },

  toyTapped(): void {
    dispatch({ type: 'toy-tap' });
  },

  /** Scene 7: a sleeping cat answers a tap. */
  catSleepy(cat: CatName): void {
    dispatch({ type: 'sleepy', cat });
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
  narratorHints(
    line: keyof typeof NARRATOR,
    attempt: number,
    confirmOnly = false,
    within?: number,
  ): NarratorAnswer {
    const cue = NARRATOR[line];
    let { availability, status } = narratorStatus(cue);
    if (!confirmOnly && availability !== 'never' && invitations.storyTakesPriority()) {
      ({ availability, status } = narratorStatus(cue));
    }
    const result = narrator.attempt(status, availability, attempt, confirmOnly);
    invitations.storyWaiting(
      !confirmOnly && result.answer !== 'played' && result.answer !== 'unavailable',
    );
    if (result.play) {
      dispatch({ type: 'narrator', line, ...(within === undefined ? {} : { within }) });
    }
    return result.answer;
  },

  /** Offer each toy line once per session, while the scene says it is still relevant. */
  narratorInvites(line: Invitation): void {
    if (started) {
      invitations.offer(line);
    }
  },

  /** The invitation was acted on or left behind; audible speech finishes normally. */
  narratorInvitationEnded(line: Invitation): void {
    invitations.end(line);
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
      availability: narratorStatus(NARRATOR[line]).availability,
      startedByTouch: engine.startedByLastGesture(),
    };
  },

  /**
   * The story's hint attempt ended unshown: a line asked for and not started
   * yet is dropped, so it never plays late, in another wait.
   */
  narratorCancel(): void {
    invitations.storyWaiting(false);
    const status = engine.lineStatus(Channel.narrator, []);
    if (narrator.cancel(status)) {
      dispatch({ type: 'narrator-cancel' });
    }
  },

  /** Doorway: let audible narration finish. Unheard lines retry when their story resumes. */
  roomPaused(destination: 'living' | 'kitchen'): void {
    const status = engine.lineStatus(Channel.narrator, []);
    const storyWaiting = narrator.waitingToStart(status);
    invitations.changeRoom(destination === 'kitchen' && storyWaiting);
    if (storyWaiting) {
      dispatch({ type: 'narrator-cancel' });
    }
    engine.dropWaiting(Channel.helenkaVoice);
    engine.setLivingRoomAudible(destination === 'living');
    dispatch({ type: 'room-pause' });
  },

  /**
   * The room scene shuts down: the cats' reactions end with it, and so does
   * a narrator's line asked for there (its playback never counts for the
   * next room's story).
   */
  roomLeft(): void {
    invitations.reset();
    dispatch({ type: 'room-leave' });
    engine.setLivingRoomAudible(true);
    narrator.leave();
  },
};
