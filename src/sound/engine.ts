/**
 * Plays sound actions with the Web Audio API. Everything that can fail
 * (no Web Audio, a missing file, a file the browser cannot decode) ends in
 * silence for that sound, never in an error. No Phaser imports: Phaser's own
 * audio is switched off (see `game/config.ts`) and this engine owns the only
 * audio context.
 *
 * Seamless loops: a looping cue is exported with a copy of the loop's end in
 * front of it and of its start behind it (`tools/sound/export.mjs`), and the
 * index records the loop's own span. The engine loops exactly that span of the
 * decoded buffer (`loopStart`/`loopEnd` of an AudioBufferSourceNode), sample
 * accurate and without restarting anything, so encoder delay and padding
 * never reach the seam.
 *
 * All timing (delays, fades, holds) is scheduled on the audio clock, so
 * suspending the context while the page is hidden pauses every sound exactly
 * where it is, and resuming continues it.
 */
import {
  coversLoop,
  poolEntries,
  type PoolEntry,
  type SoundCatalog,
  EMPTY_CATALOG,
} from './catalog';
import {
  Channel,
  type LevelAction,
  type PlayAction,
  type SoundAction,
  type StopAction,
} from './events';
import { GESTURE_EVENTS, startsAudio } from './gesture';
import {
  audioStarted,
  gestureSeen,
  hasAudio,
  NO_UNLOCK,
  resumeSettled,
  startedByLastGesture,
  tapTried,
  type UnlockTrack,
} from './unlock';
import {
  chainedStart,
  arrivedFileStarts,
  dropsLateFile,
  endsInTime,
  levelPlan,
  ongoing,
  shortenedFade,
  startLimit,
  startPlan,
  type StartTraits,
  waitsWhilePaused,
} from './late';
import { ChannelRequests } from './handover';
import { duePending, enqueuePending, type PendingPlay } from './pending';
import { VariantRotation } from './rotation';

/**
 * One gain for everything. The masters are levelled against each other, so
 * the engine keeps their relative levels and only stays a little below them,
 * leaving headroom for sounds that overlap.
 */
const MASTER_GAIN = 0.8;

/** Keep action feedback audible below spoken words, on its own gain. */
const EFFECTS_UNDER_NARRATION = 0.25;
const NARRATION_ATTACK = 0.025;
const NARRATION_RELEASE = 0.18;

/** Sounds that belong to an ongoing salon action while its scene sleeps. */
const LIVING_ROOM_EFFECTS = new Set<string>([
  Channel.comfortPurr,
  Channel.nightPurr,
  Channel.eatTwo,
  Channel.helenkaSteps,
]);

/** Seconds on the monotonic clock, which keeps running while the audio clock stands still. */
function wallNow(): number {
  return performance.now() / 1000;
}

/** When a play was originally due and how late it may start (`late.ts`). */
interface Due {
  /** Seconds on the monotonic clock. */
  readonly at: number;
  readonly limit: number;
}

/** Which variant of which pool a voice plays. */
interface VariantRef {
  readonly key: string;
  readonly index: number;
}

/** Everything that decides when and how a voice starts. */
interface VoiceTiming {
  readonly traits: StartTraits;
  readonly due: Due;
  /** The request the sound belongs to (ChannelRequests): once it is not live, it is cancelled. */
  readonly token: number;
  readonly options: VoiceOptions;
  readonly variant: VariantRef;
}

interface VoiceOptions {
  readonly fadeIn: boolean;
  readonly onEnded: () => void;
}

interface Voice {
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  /**
   * When the voice starts on the audio clock. Only read to tell whether it
   * has started; never used to schedule anything (`schedule` does that).
   */
  readonly start: number;
  readonly traits: StartTraits;
  /** Its pool and variant, so a cancel before it starts is not counted (`VariantRotation`). */
  readonly variant: VariantRef;
  /** What is needed to schedule it again (`retimeScheduled`). */
  readonly due: Due;
  /** The request it belongs to (ChannelRequests). */
  readonly token: number;
  readonly entry: PoolEntry;
  readonly buffer: AudioBuffer;
  readonly action: PlayAction;
  readonly options: VoiceOptions;
}

interface ChannelState {
  /** Which requests may still start a voice; stale callbacks ask it (handover.ts). */
  readonly requests: ChannelRequests;
  busy: boolean;
  /** How many voices have been started on the channel so far (never reset). */
  starts: number;
  readonly voices: Set<Voice>;
  /**
   * Voices fading out after a stop, with the time each fade ends, kept until
   * they have ended so a later, shorter stop can end them sooner. They no
   * longer count as playing: every other rule looks at `voices` only.
   */
  readonly fading: Map<Voice, number>;
  /** A level a LevelAction set for the channel's current sound; undefined: its own. */
  level: number | undefined;
}

type AudioContextConstructor = new (options?: AudioContextOptions) => AudioContext;

function audioContextConstructor(): AudioContextConstructor | null {
  const scope = globalThis as typeof globalThis & {
    webkitAudioContext?: AudioContextConstructor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

function stopSource(source: AudioBufferSourceNode, when: number): void {
  try {
    source.stop(when);
  } catch {
    // Already stopped; nothing to do.
  }
}

/** What a channel does now (SoundEngine.voiceState). */
export type VoiceState = 'idle' | 'waiting' | 'playing' | 'stuck';

/** How long past its file's end, in seconds, a voice still counts as playing (its end event on its way). */
export const STUCK_MARGIN = 0.5;

export class SoundEngine {
  private catalog: SoundCatalog = EMPTY_CATALOG;
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private effects: GainNode | null = null;
  private livingRoomEffects: GainNode | null = null;
  private livingRoomAudible = true;
  private unlocked = false;
  /** Which input started audio, and whether it could start (unlock.ts). */
  private unlock: UnlockTrack = NO_UNLOCK;
  private hasCatalog = false;
  /** Audio runs and the catalog is known: actions play instead of waiting. */
  private ready = false;
  private onReady: (() => void) | null = null;
  private readonly rotation = new VariantRotation();
  private readonly channels = new Map<string, ChannelState>();
  private readonly bytes = new Map<string, Promise<ArrayBuffer | null>>();
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  /** The length in seconds of every file decoded so far (heardLength). */
  private readonly lengths = new Map<string, number>();
  /** Files that failed to download or decode; a pool plays its other variants. */
  private readonly broken = new Set<string>();
  private pending: PendingPlay[] = [];
  /**
   * One-shots whose file arrived while audio was paused (page hidden or the
   * context not running). They are not scheduled on the stopped clock; each
   * is asked again when audio runs (`flushDeferred`).
   */
  private deferred: (() => void)[] = [];

  /**
   * Starts listening for the first gesture and for page visibility.
   * `onReady` runs once audio has started and the catalog has arrived,
   * before the actions that waited for both are played.
   */
  install(onReady: () => void): void {
    if (!audioContextConstructor()) {
      return;
    }
    this.onReady = onReady;
    for (const type of GESTURE_EVENTS) {
      window.addEventListener(type, this.onGesture, { capture: true, passive: true });
    }
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('pagehide', this.onVisibility);
    window.addEventListener('pageshow', this.onVisibility);
  }

  /** Sets the available sounds and starts downloading the files of `cues`. */
  setCatalog(catalog: SoundCatalog, urls: readonly string[]): void {
    this.catalog = catalog;
    for (const url of urls) {
      if (!this.bytes.has(url)) {
        const request = fetchBytes(url);
        this.bytes.set(url, request);
        // A file that failed to download is never asked for again: broken.
        void request.then((data) => {
          if (!data) {
            this.broken.add(url);
          }
        });
      }
    }
    if (this.context) {
      for (const url of urls) {
        void this.buffer(url);
      }
    }
    this.hasCatalog = true;
    this.startWhenReady();
  }

  /**
   * Whether a cue on `channel` could start right now: audio exists in this
   * browser, a first gesture has unlocked it, it runs (page shown) with the
   * catalog known, the cue is in it with a file not known to be broken
   * (failed to download or decode), and nothing plays on the channel.
   */
  /**
   * Whether the input event handled last set audio starting: a mouse press
   * unlocks audio (in a listener that runs first) before the game hears its
   * tap, so the tap can tell it was the touch that started sound. A touch
   * starts audio only as the finger lifts, after its tap.
   */
  startedByLastGesture(): boolean {
    return startedByLastGesture(this.unlock);
  }

  lineStatus(
    channel: string,
    pool: readonly string[],
  ): {
    audio: boolean;
    unlocked: boolean;
    running: boolean;
    known: boolean;
    busy: boolean;
    starts: number;
  } {
    return {
      // No audio either when its context could not be made.
      audio: hasAudio(audioContextConstructor() !== null, this.unlock),
      // Set starting by a tap, also while its resume is still under way.
      unlocked: audioStarted(this.unlocked, this.unlock),
      running: this.ready && this.context?.state === 'running',
      known: poolEntries(this.catalog, pool).some((entry) => !this.broken.has(entry.variant.url)),
      busy: this.channels.get(channel)?.busy ?? false,
      starts: this.channels.get(channel)?.starts ?? 0,
    };
  }

  /**
   * How long `action` is heard, in seconds, when it plays now: its longest
   * file from its offset on, cut by its hold and fade if it has one.
   * Undefined unless audio runs and every file of its pool is decoded: a
   * caller then keeps its own fixed timing (nothing waits on audio).
   */
  heardLength(action: PlayAction): number | undefined {
    const context = this.context;
    if (!context || !this.ready || this.paused(context)) {
      return undefined;
    }
    const entries = poolEntries(this.catalog, action.pool, action.variantNames);
    if (entries.length === 0) {
      return undefined;
    }
    let longest = 0;
    for (const entry of entries) {
      const length = this.lengths.get(entry.variant.url);
      if (length === undefined || this.broken.has(entry.variant.url)) {
        return undefined;
      }
      longest = Math.max(longest, length);
    }
    const heard = heardSample(longest, action);
    return action.hold === null
      ? heard
      : Math.min(heard, action.fadeIn + action.hold + action.fadeOut);
  }

  /**
   * What a channel does now, for a story that follows a sound as it is
   * really heard: `playing` (a voice of it is scheduled or heard, and the
   * audio clock runs), `stuck` (a voice of it, but the audio clock stands
   * still, or the voice has outlived its file by {@link STUCK_MARGIN}),
   * `waiting` (its file loading, or queued until audio starts and still in
   * time to start) or `idle`.
   */
  voiceState(channel: string): VoiceState {
    const state = this.channels.get(channel);
    const context = this.context;
    if (state && state.voices.size > 0) {
      const now = context?.currentTime ?? 0;
      const over = (voice: Voice): boolean =>
        !voice.source.loop &&
        now > voice.start + heardSample(voice.buffer.duration, voice.action) + STUCK_MARGIN;
      const voices = [...state.voices];
      return context?.state === 'running' && !voices.every(over) ? 'playing' : 'stuck';
    }
    const queued = duePending(this.pending, performance.now()).some(
      ({ action }) => action.channel === channel,
    );
    return (state?.busy ?? false) || queued ? 'waiting' : 'idle';
  }

  /**
   * Drops what a channel was asked to play and is not heard progressing: a
   * file still loading, a play still queued, a voice stuck (stopped, so it
   * cannot resume later over something else). One heard playing plays on.
   */
  dropUnheard(channel: string): void {
    if (this.voiceState(channel) === 'playing') {
      return;
    }
    this.pending = this.pending.filter(({ action }) => action.channel !== channel);
    const state = this.channels.get(channel);
    if (state && this.context) {
      this.silence(this.context, state, 0);
    }
  }

  /** Keep a started voice and discard a request still on its way, optionally by tag. */
  dropWaiting(channel: string, tag?: string): void {
    this.pending = this.pending.filter(
      ({ action }) => action.channel !== channel || (tag !== undefined && action.tag !== tag),
    );
    const state = this.channels.get(channel);
    const context = this.context;
    if (
      state &&
      context &&
      (tag === undefined || state.requests.now()?.tag === tag) &&
      ![...state.voices].some((voice) => voice.start <= context.currentTime)
    ) {
      this.silence(context, state, 0);
    }
  }

  /** Silence the salon mix during a visit without losing its ongoing sounds. */
  setLivingRoomAudible(audible: boolean): void {
    this.livingRoomAudible = audible;
    if (this.livingRoomEffects && this.context) {
      const { gain } = this.livingRoomEffects;
      const now = this.context.currentTime;
      const level = gain.value;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(level, now);
      gain.linearRampToValueAtTime(audible ? 1 : 0, now + 0.2);
      // Unlike the loops, the single shared crunch would run out during a
      // long visit. Freeze its playhead, then continue the same source.
      for (const { source } of this.channels.get(Channel.eatTwo)?.voices ?? []) {
        source.playbackRate.setValueAtTime(audible ? 1 : 0, now);
      }
    }
  }

  run(actions: readonly SoundAction[]): void {
    if (!this.context || !this.ready) {
      this.pending = enqueuePending(this.pending, actions, performance.now());
      return;
    }
    for (const action of actions) {
      if (action.op === 'play') {
        this.play(this.context, action, wallNow() + action.delay, false);
      } else if (action.op === 'level') {
        this.setLevel(this.context, action);
      } else {
        this.stop(this.context, action);
      }
    }
  }

  private readonly onGesture = (event: Event): void => {
    // Counted before any check: a later event (the next touch's press) is
    // never taken for the one that started audio.
    this.unlock = gestureSeen(this.unlock);
    if (document.visibilityState === 'hidden') {
      return;
    }
    // Creating or resuming a context without user activation only makes
    // browsers log a warning, so wait for a gesture that carries it.
    const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } })
      .userActivation;
    if (activation && !activation.isActive) {
      return;
    }
    // Only a tap starts audio: a touch, or a primary-button press (`gesture.ts`).
    if (!startsAudio(event)) {
      return;
    }
    this.resume();
  };

  private readonly onVisibility = (): void => {
    const context = this.context;
    if (!context || !this.unlocked) {
      return;
    }
    if (document.visibilityState === 'hidden') {
      void context.suspend().catch(() => undefined);
    } else {
      // Before the clock runs again, so a sound that waited on it never starts.
      this.retimeScheduled(context);
      void context
        .resume()
        .then(this.flushDeferred)
        .catch(() => undefined);
    }
  };

  /** Audio is not running: the page is hidden or the context is suspended. */
  private paused(context: AudioContext): boolean {
    return document.visibilityState === 'hidden' || context.state !== 'running';
  }

  /**
   * Plans every one-shot that was scheduled but had not started when audio
   * paused again with `schedule`: the stopped audio clock held it, so its
   * audio-clock start no longer matches its moment. It is replaced by a voice
   * scheduled from its original due time, or dropped. Sounds that had
   * started, footsteps and endless loops resume as they were.
   */
  private retimeScheduled(context: AudioContext): void {
    for (const state of this.channels.values()) {
      // A snapshot: the replacements added below must not be visited again.
      const voices = Array.from(state.voices);
      for (const voice of voices) {
        if (ongoing(voice.traits) || context.currentTime >= voice.start) {
          continue;
        }
        state.voices.delete(voice);
        stopSource(voice.source, 0);
        // Its recorded start is void; the replacement records its own.
        this.forgetIfUnheard(context, voice);
        const end = this.schedule(context, state, voice.entry, voice.buffer, voice.action, {
          traits: voice.traits,
          // A voice still on its channel: its own request.
          token: voice.token,
          due: voice.due,
          options: voice.options,
          variant: voice.variant,
        });
        if (end === null) {
          this.silence(context, state, 0);
          break;
        }
      }
    }
  }

  /** Once audio runs: plans scheduled one-shots again and asks every deferred one-shot again. */
  private readonly flushDeferred = (): void => {
    const context = this.context;
    if (!context || this.paused(context)) {
      return;
    }
    this.retimeScheduled(context);
    if (this.deferred.length === 0) {
      return;
    }
    const waiting = this.deferred;
    this.deferred = [];
    for (const attempt of waiting) {
      attempt();
    }
  };

  private createContext(): AudioContext | null {
    const Constructor = audioContextConstructor();
    if (!Constructor) {
      return null;
    }
    let context: AudioContext;
    try {
      // The files are 48 kHz; a matching context avoids resampling them.
      context = new Constructor({ sampleRate: 48000 });
    } catch {
      try {
        context = new Constructor();
      } catch {
        return null;
      }
    }
    const master = context.createGain();
    master.gain.value = MASTER_GAIN;
    master.connect(context.destination);
    const effects = context.createGain();
    effects.gain.value = 1;
    effects.connect(master);
    const livingRoomEffects = context.createGain();
    livingRoomEffects.gain.value = this.livingRoomAudible ? 1 : 0;
    livingRoomEffects.connect(effects);
    this.master = master;
    this.effects = effects;
    this.livingRoomEffects = livingRoomEffects;
    this.context = context;
    context.addEventListener('statechange', this.flushDeferred);
    for (const url of this.bytes.keys()) {
      void this.buffer(url);
    }
    return context;
  }

  /** Starts or resumes audio inside a user gesture. */
  private resume(): void {
    const context = this.context ?? this.createContext();
    if (!context) {
      // The browser has Web Audio but could not make a context: no audio.
      this.unlock = tapTried(this.unlock, this.unlocked, 'failed');
      return;
    }
    if (context.state === 'running') {
      this.unlock = tapTried(this.unlock, this.unlocked, 'running');
      if (!this.unlocked) {
        this.markUnlocked();
      }
      return;
    }
    this.unlock = tapTried(this.unlock, this.unlocked, 'resuming');
    // Older iOS versions only start output once a sound plays inside the gesture.
    const silence = context.createBufferSource();
    silence.buffer = context.createBuffer(1, 1, context.sampleRate);
    silence.connect(context.destination);
    silence.start();
    void context
      .resume()
      .then(() => {
        this.unlock = resumeSettled(this.unlock);
        if (context.state === 'running' && !this.unlocked) {
          this.markUnlocked();
        }
      })
      .catch(() => {
        this.unlock = resumeSettled(this.unlock);
      });
  }

  private markUnlocked(): void {
    this.unlocked = true;
    // The page may have been hidden while the first resume was pending, when
    // onVisibility still ignored it: suspend now, before anything starts.
    this.onVisibility();
    this.startWhenReady();
  }

  /**
   * Once audio runs and the catalog is known (in either order), starts what
   * the first tap starts and then the actions that waited and still make sense.
   */
  private startWhenReady(): void {
    if (this.ready || !this.unlocked || !this.hasCatalog || !this.context) {
      return;
    }
    this.ready = true;
    const context = this.context;
    const due = duePending(this.pending, performance.now());
    this.pending = [];
    this.onReady?.();
    for (const play of due) {
      this.play(context, play.action, play.due, true);
    }
  }

  private buffer(url: string): Promise<AudioBuffer | null> {
    const known = this.buffers.get(url);
    if (known) {
      return known;
    }
    const context = this.context;
    if (!context) {
      return Promise.resolve(null);
    }
    const bytes = this.bytes.get(url) ?? fetchBytes(url);
    const decoded = bytes.then(async (data) => {
      if (!data) {
        this.broken.add(url);
        return null;
      }
      try {
        const buffer = await context.decodeAudioData(data);
        this.lengths.set(url, buffer.duration);
        return buffer;
      } catch {
        // Undecodable (also while preloading): never asked for again, and
        // a line with no other file cannot be heard (lineStatus).
        this.broken.add(url);
        return null;
      }
    });
    this.buffers.set(url, decoded);
    return decoded;
  }

  private channel(name: string): ChannelState {
    let state = this.channels.get(name);
    if (!state) {
      state = {
        requests: new ChannelRequests(),
        busy: false,
        starts: 0,
        voices: new Set(),
        fading: new Map(),
        level: undefined,
      };
      this.channels.set(name, state);
    }
    return state;
  }

  private stop(context: AudioContext, action: StopAction): void {
    const state = this.channels.get(action.channel);
    // A tagged stop ends only its own sound, playing or still loading.
    if (state && (action.tag === undefined || state.requests.now()?.tag === action.tag)) {
      this.silence(context, state, action.fadeOut);
    }
  }

  /**
   * Changes the level of the voices playing on a channel over `ramp`
   * seconds (levelPlan keeps a fade-in's end, a hold and its fade-out where
   * they were); a voice already fading out is left alone. A sound of the
   * channel still waiting for its file starts at the new level.
   */
  private setLevel(context: AudioContext, action: LevelAction): void {
    const state = this.channel(action.channel);
    state.level = action.level;
    const now = context.currentTime;
    for (const voice of state.voices) {
      const fadeIn = voice.options.fadeIn ? voice.action.fadeIn : 0;
      const plan = levelPlan({
        now,
        start: voice.start,
        fadeIn,
        hold: voice.action.hold,
        ramp: action.ramp,
      });
      if (!plan) {
        continue;
      }
      const gain = voice.gain.gain;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      gain.linearRampToValueAtTime(action.level, plan.reach);
      if (plan.fadeStart !== null) {
        gain.setValueAtTime(action.level, plan.fadeStart);
        gain.linearRampToValueAtTime(0, plan.fadeStart + voice.action.fadeOut);
      }
    }
  }

  /**
   * Every voice that is discarded goes through here: one that never started
   * does not count as played (`VariantRotation.cancelled`).
   */
  private forgetIfUnheard(context: AudioContext, voice: Voice): void {
    if (context.currentTime < voice.start) {
      this.rotation.cancelled(voice.variant.key, voice.variant.index, voice.start);
    }
  }

  /** Fades out and ends every voice of a channel and cancels what it still had planned. */
  private silence(context: AudioContext, state: ChannelState, fadeOut: number): void {
    state.requests.stop();
    state.busy = false;
    const now = context.currentTime;
    const narration =
      state === this.channels.get(Channel.narrator) ||
      state === this.channels.get(Channel.invitation);
    if (narration && (state.voices.size || state.fading.size)) {
      // A room restart can end the line early. Resume the rest of the mix
      // with the fade, instead of waiting for the original end of the clip.
      const gain = this.effects?.gain;
      if (gain) {
        const level = gain.value;
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(level, now);
        gain.setValueAtTime(level, now + fadeOut);
        gain.linearRampToValueAtTime(1, now + fadeOut + NARRATION_RELEASE);
      }
    }
    // A fade already running ends sooner if this stop asks for less time.
    for (const [voice, end] of state.fading) {
      const sooner = shortenedFade({ end, now, fadeOut });
      if (sooner !== null) {
        fadeVoice(state, voice, now, sooner);
      }
    }
    this.fadeOut(context, state, [...state.voices], fadeOut);
  }

  /** Fades out and ends the given voices of a channel (they no longer count as playing). */
  private fadeOut(
    context: AudioContext,
    state: ChannelState,
    voices: readonly Voice[],
    fadeOut: number,
  ): void {
    const now = context.currentTime;
    for (const voice of voices) {
      if (!state.voices.delete(voice)) {
        continue;
      }
      this.forgetIfUnheard(context, voice);
      fadeVoice(state, voice, now, now + fadeOut);
    }
  }

  /**
   * `due`: when the action was originally due, on the monotonic clock.
   * `queued`: it waited in the pending queue first (a longer limit, `late.ts`).
   */
  private play(context: AudioContext, action: PlayAction, due: number, queued: boolean): void {
    const entries = poolEntries(this.catalog, action.pool, action.variantNames);
    if (entries.length === 0) {
      return;
    }
    const state = this.channel(action.channel);
    if (state.busy && !action.restart) {
      return;
    }
    // A handover keeps what plays or still loads now until this sound
    // starts (ChannelRequests); anything else replaces it at once.
    const pool = action.pool.join('+');
    // A pitched channel rotates its own approved takes, independently of other notes
    // and of the unpitched cue from which those recordings came.
    const key = action.variantNames
      ? `${action.channel}:${pool}:${action.variantNames.join('+')}`
      : pool;
    const info = { pool: key, tag: action.tag };
    if (action.handover && state.requests.now()?.pool === info.pool) {
      // Back to what already plays or loads (a room restart asking for the
      // morning while the day still loads, or after it failed): the change
      // waiting is dropped, the loop goes on untouched.
      state.requests.keepCurrent();
      return;
    }
    let token: number;
    if (action.handover) {
      token = state.requests.handOver(info);
    } else {
      this.silence(context, state, action.fadeOut);
      token = state.requests.replace(info);
    }
    state.busy = true;
    // A new sound starts at its own level.
    state.level = undefined;
    const live = (): boolean => state.requests.alive(token);
    // This request will never start: what it would have replaced stays.
    const gaveUp = (): void => {
      state.requests.failed(token);
      state.busy = state.voices.size > 0 || state.requests.pending();
    };

    // A variant whose file failed is left out, so a pool keeps playing its
    // other variants and gives up only when none is left. `chainAt` is set
    // only for the next file of footsteps: the audio-clock time the previous
    // file ends, which pauses with that file, so it stays right.
    const usable = (i: number): boolean => !this.broken.has(entries[i]?.variant.url ?? '');
    // Footsteps keep one file scheduled ahead on the audio clock, so no gap
    // opens while the main thread is busy. This holds the end of the file
    // scheduled ahead: its own successor is scheduled once it starts, when
    // the file before it ends.
    let successorAt: number | null = null;
    const chains = (entry: PoolEntry): boolean => action.repeat && !entry.variant.loop;
    const next = (chainAt: number | null): void => {
      const index = this.rotation.pick(key, entries.length, usable, context.currentTime);
      const entry = entries[index];
      if (!entry) {
        // No variant left to try (a sound handed over from stays).
        if (live()) {
          gaveUp();
        }
        return;
      }
      // A narrator's line whose file never arrives (a hung download) must
      // not hold its channel: after its fileWait the channel is free again
      // and the late file, should it still come, is dropped. Every other
      // sound (the ambience above all) waits for its file as long as it
      // takes (dropsLateFile).
      let arrived = false;
      const fileWait = action.fileWait;
      const guard =
        fileWait === null
          ? undefined
          : window.setTimeout(() => {
              if (
                !arrived &&
                live() &&
                state.voices.size === 0 &&
                dropsLateFile(action, fileWait)
              ) {
                gaveUp();
              }
            }, fileWait);
      void this.buffer(entry.variant.url).then((buffer) => {
        arrived = true;
        if (guard !== undefined) {
          window.clearTimeout(guard);
        }
        if (!live()) {
          return;
        }
        if (!buffer || !coversLoop(buffer.duration, entry.variant.loop)) {
          // Missing, undecodable, or a loop cut short before its indexed end:
          // never picked again; try another variant for the same moment.
          this.broken.add(entry.variant.url);
          next(chainAt);
          return;
        }
        attempt(entry, buffer, chainAt);
      });
    };
    // Starts a file that has arrived, unless it is too late; a one-shot that
    // arrives while audio is paused waits and is planned again on resume.
    const attempt = (entry: PoolEntry, buffer: AudioBuffer, chainAt: number | null): void => {
      if (!live()) {
        return;
      }
      const traits: StartTraits = {
        repeat: action.repeat,
        loop: entry.variant.loop !== null,
        hold: action.hold !== null,
      };
      if (waitsWhilePaused(traits, this.paused(context))) {
        this.deferred.push(() => attempt(entry, buffer, chainAt));
        return;
      }
      // Another channel of the same pool may have started this very variant
      // while its file was loading: pick again rather than repeat it.
      const index = entries.indexOf(entry);
      if (!this.rotation.fits(key, index, entries.length, usable, context.currentTime)) {
        next(chainAt);
        return;
      }
      const options: VoiceOptions = {
        fadeIn: chainAt === null,
        onEnded: () => {
          if (!live()) {
            return;
          }
          if (chains(entry)) {
            // The file scheduled ahead starts now: schedule its successor.
            if (successorAt !== null) {
              const at = successorAt;
              successorAt = null;
              next(at);
            }
          } else if (state.voices.size === 0) {
            state.busy = false;
          }
        },
      };
      const timing = {
        traits,
        token,
        due: {
          at: due,
          limit: startLimit({ ...traits, queued, delay: action.delay, fileWait: action.fileWait }),
        },
        options,
        variant: { key, index },
      };
      const chained = chainAt === null ? null : chainedStart(context.currentTime, chainAt);
      const end =
        chained === null
          ? this.schedule(context, state, entry, buffer, action, timing)
          : this.startVoice(context, state, entry, buffer, chained.at, action, timing);
      if (end === null) {
        gaveUp();
        return;
      }
      // A handover starts now, fading in: every other voice of the channel
      // fades out, and what was still loading never starts.
      if (state.requests.started(token)) {
        this.fadeOut(
          context,
          state,
          [...state.voices].filter((voice) => voice.token !== token),
          action.fadeOut,
        );
      }
      if (chains(entry)) {
        if (chained?.ahead === true) {
          successorAt = end;
        } else {
          next(end);
        }
      }
    };
    next(null);
  }

  /**
   * The only way a sound's first file is scheduled: `startPlan` decides from
   * its original due time and the current moment, both on the monotonic
   * clock, and the audio-clock start is derived right here, `currentTime`
   * plus the planned delay. Returns the time the file ends (see
   * `startVoice`), or null when the sound is dropped as too late.
   */
  private schedule(
    context: AudioContext,
    state: ChannelState,
    entry: PoolEntry,
    buffer: AudioBuffer,
    action: PlayAction,
    timing: VoiceTiming,
  ): number | null {
    const moment = { due: timing.due.at, now: wallNow(), limit: timing.due.limit };
    const starts = arrivedFileStarts({
      live: state.requests.alive(timing.token),
      ...moment,
    });
    const plan = startPlan(moment);
    if (!starts || plan.action === 'drop') {
      return null;
    }
    // A sound that must be over by its `longest` and would not be is not started.
    const fileHeard = heardSample(buffer.duration, action);
    const heard =
      action.hold === null
        ? fileHeard
        : Math.min(fileHeard, action.fadeIn + action.hold + action.fadeOut);
    if (!endsInTime({ ...moment, delay: plan.delay, heard, longest: action.longest })) {
      return null;
    }
    return this.startVoice(
      context,
      state,
      entry,
      buffer,
      context.currentTime + plan.delay,
      action,
      timing,
    );
  }

  /**
   * Starts one voice at the audio-clock time `when` and returns the time its
   * file ends (Infinity for an endless loop). Called only by `schedule`, and
   * for the next file of footsteps, which continues on the audio clock right
   * where the previous file ends.
   */
  private startVoice(
    context: AudioContext,
    state: ChannelState,
    entry: PoolEntry,
    buffer: AudioBuffer,
    when: number,
    action: PlayAction,
    timing: VoiceTiming,
  ): number {
    const { options } = timing;
    const narration = action.channel === Channel.narrator || action.channel === Channel.invitation;
    const mix = LIVING_ROOM_EFFECTS.has(action.channel)
      ? this.livingRoomEffects
      : narration
        ? this.master
        : this.effects;
    if (!mix) {
      return when;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    if (action.channel === Channel.eatTwo && !this.livingRoomAudible) {
      source.playbackRate.value = 0;
    } else if (action.playbackRate !== undefined) {
      source.playbackRate.value = action.playbackRate;
    }
    const gain = context.createGain();
    source.connect(gain).connect(mix);
    const voice: Voice = {
      source,
      gain,
      start: when,
      traits: timing.traits,
      variant: timing.variant,
      due: timing.due,
      token: timing.token,
      entry,
      buffer,
      action,
      options,
    };

    const level = gain.gain;
    // A LevelAction may have changed the channel's level while the file loaded.
    const target = state.level ?? action.level;
    level.setValueAtTime(0, context.currentTime);
    const fadeIn = options.fadeIn ? action.fadeIn : 0;
    if (fadeIn > 0) {
      level.setValueAtTime(0, when);
      level.linearRampToValueAtTime(target, when + fadeIn);
    } else {
      level.setValueAtTime(target, when);
    }

    const span = entry.variant.loop;
    let end: number;
    if (span) {
      source.loop = true;
      source.loopStart = span.start;
      source.loopEnd = span.end;
      source.start(when, span.start);
      end = Infinity;
    } else {
      // A clip with a quiet lead-in starts at its sound (PlayAction.offset).
      const offset = Math.min(action.offset, buffer.duration);
      source.start(when, offset);
      end = when + heardSample(buffer.duration, action);
    }
    if (action.hold !== null) {
      const fadeStart = when + fadeIn + action.hold;
      level.setValueAtTime(target, fadeStart);
      level.linearRampToValueAtTime(0, fadeStart + action.fadeOut);
      const stopAt = fadeStart + action.fadeOut + 0.01;
      stopSource(source, stopAt);
      end = Math.min(end, stopAt);
    }

    if (narration && Number.isFinite(end)) {
      this.prioritizeNarration(context, when, end);
    }

    state.voices.add(voice);
    state.starts++;
    // Counts as the last variant heard once its start has passed, not before:
    // a file scheduled ahead is not yet what anyone heard last. A cancel
    // before it is heard forgets it (`forgetIfUnheard`).
    this.rotation.started(timing.variant.key, timing.variant.index, when);
    source.addEventListener('ended', () => {
      state.voices.delete(voice);
      state.fading.delete(voice);
      source.disconnect();
      gain.disconnect();
      options.onEnded();
    });
    return end;
  }

  /** Duck the whole effects bus for the words, including sounds started mid-line. */
  private prioritizeNarration(context: AudioContext, start: number, end: number): void {
    const gain = this.effects?.gain;
    if (!gain) {
      return;
    }
    const now = context.currentTime;
    const level = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(level, start);
    gain.linearRampToValueAtTime(EFFECTS_UNDER_NARRATION, Math.min(start + NARRATION_ATTACK, end));
    gain.setValueAtTime(EFFECTS_UNDER_NARRATION, end);
    gain.linearRampToValueAtTime(1, end + NARRATION_RELEASE);
  }
}

function heardSample(duration: number, action: PlayAction): number {
  return Math.max(0, duration - action.offset) / (action.playbackRate ?? 1);
}

/** Ramps a voice down to silence from `now` until `end`, then stops it; kept as fading. */
function fadeVoice(state: ChannelState, voice: Voice, now: number, end: number): void {
  const gain = voice.gain.gain;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(gain.value, now);
  gain.linearRampToValueAtTime(0, end);
  stopSource(voice.source, end + 0.01);
  state.fading.set(voice, end);
}

async function fetchBytes(url: string): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(url);
    return response.ok ? await response.arrayBuffer() : null;
  } catch {
    return null;
  }
}
