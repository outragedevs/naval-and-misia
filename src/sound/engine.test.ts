/**
 * The engine against a fake Web Audio API: the ambience change
 * (PlayAction.handover), where the morning loop goes on until the day loop is
 * ready and stays when its file fails, sounds that end with their action, and
 * what a narrator's line can count on (lineStatus).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SoundCatalog } from './catalog';
import { SoundEngine, STUCK_MARGIN } from './engine';
import { Cue, INVITATIONS, NARRATOR } from './cues';
import { ToyInvitations } from './invitations';
import {
  actionsFor,
  AMBIENCE_CUE,
  Channel,
  COMFORT_PURR_LEVEL,
  Timing,
  STROKING,
  type SoundAction,
} from './events';

class FakeParam {
  constructor(public value = 0) {}
  /** Every ramp asked for, with its target value and end time. */
  readonly ramps: { readonly to: number; readonly at: number }[] = [];
  setValueAtTime(value: number): void {
    this.value = value;
  }
  linearRampToValueAtTime(to: number, at: number): void {
    this.ramps.push({ to, at });
  }
  cancelScheduledValues(): void {}
}

class FakeNode {
  output: FakeNode | undefined;
  connect<T extends FakeNode>(node: T): T {
    this.output = node;
    return node;
  }
  disconnect(): void {}
}

class FakeGain extends FakeNode {
  readonly gain = new FakeParam();
}

class FakeSource extends FakeNode {
  buffer: { readonly duration: number; readonly name?: string } | null = null;
  readonly playbackRate = new FakeParam(1);
  private ended: (() => void) | undefined;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  startedAt: number | undefined;
  startOffset: number | undefined;
  stoppedAt: number | undefined;
  start(when = 0, offset = 0): void {
    this.startedAt = when;
    this.startOffset = offset;
  }
  stop(when = 0): void {
    this.stoppedAt = when;
  }
  addEventListener(_type: string, ended: () => void): void {
    this.ended = ended;
  }
  finish(): void {
    this.ended?.();
  }
}

class FakeContext {
  currentTime = 0;
  state: 'suspended' | 'running' = 'suspended';
  readonly sampleRate = 48_000;
  readonly destination = new FakeNode();
  readonly sources: FakeSource[] = [];
  createGain(): FakeGain {
    return new FakeGain();
  }
  createBufferSource(): FakeSource {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
  createBuffer(): { readonly duration: number } {
    return { duration: 0 };
  }
  /** A file that cannot be decoded, if any. */
  damaged: string | undefined;
  decodeAudioData(
    data: ArrayBuffer,
  ): Promise<{ readonly duration: number; readonly name: string }> {
    const name = new TextDecoder().decode(data);
    return name === this.damaged
      ? Promise.reject(new Error('cannot decode'))
      : Promise.resolve({ duration: 8, name });
  }
  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  suspend(): Promise<void> {
    return Promise.resolve();
  }
  addEventListener(): void {}
}

const MORNING = 'morning.ogg';
const DAY = 'day.ogg';
const PURR = 'purr.ogg';
const TENDER = 'tender.ogg';
const WINDOW = 'window.ogg';
const STARTLED = 'startled.ogg';
const BOX_TAIL = 'box-tail.ogg';
const BOX_IN = 'box-in.ogg';
const WAKE = 'wake.ogg';
const CHESTNUT_INVITE = 'chestnut-invite.ogg';
const NIGHT_PURR = 'night-purr.ogg';
const EAT_TWO = 'eat-two.ogg';
const HELENKA_STEPS = 'helenka-steps.ogg';
const SUN_CATCH_FIRST = 'obj-sun-catch-1.0123456789ab.mp3';
const SUN_CATCH_SECOND = 'obj-sun-catch-2.123456789abc.mp3';
const SUN_CATCH_UNPITCHED = 'obj-sun-catch-3.23456789abcd.mp3';
/** A third ambience, only for a second handover while one waits. */
const OTHER = 'other.ogg';
const OTHER_CUE = 'amb-other';
const LOOP = { start: 1, end: 6 };
const CATALOG: SoundCatalog = new Map([
  [
    AMBIENCE_CUE.morning,
    { kind: 'ambience', loop: true, variants: [{ url: MORNING, loop: LOOP }] },
  ],
  [AMBIENCE_CUE.day, { kind: 'ambience', loop: true, variants: [{ url: DAY, loop: LOOP }] }],
  [OTHER_CUE, { kind: 'ambience', loop: true, variants: [{ url: OTHER, loop: LOOP }] }],
  [Cue.purrDeep, { kind: 'cat', loop: true, variants: [{ url: PURR, loop: LOOP }] }],
  [Cue.boxTail, { kind: 'object', loop: false, variants: [{ url: BOX_TAIL, loop: null }] }],
  [Cue.boxIn, { kind: 'object', loop: false, variants: [{ url: BOX_IN, loop: null }] }],
  ['hum-helenka-tender', { kind: 'human', loop: false, variants: [{ url: TENDER, loop: null }] }],
  [NARRATOR.wake, { kind: 'speech', loop: false, variants: [{ url: WAKE, loop: null }] }],
  [
    INVITATIONS['chestnut-invite'],
    { kind: 'speech', loop: false, variants: [{ url: CHESTNUT_INVITE, loop: null }] },
  ],
  [Cue.purrTwo, { kind: 'cat', loop: true, variants: [{ url: NIGHT_PURR, loop: LOOP }] }],
  [Cue.eatTwo, { kind: 'cat', loop: false, variants: [{ url: EAT_TWO, loop: null }] }],
  [
    Cue.sunCatch,
    {
      kind: 'object',
      loop: false,
      variants: [
        { url: SUN_CATCH_FIRST, loop: null },
        { url: SUN_CATCH_UNPITCHED, loop: null },
        { url: SUN_CATCH_SECOND, loop: null },
      ],
    },
  ],
  [
    Cue.helenkaSteps,
    { kind: 'human', loop: false, variants: [{ url: HELENKA_STEPS, loop: null }] },
  ],
]);

/** A download the test lets arrive (or fail) when it wants. */
interface Download {
  arrive(): void;
  fail(): void;
}

let context: FakeContext;
let downloads: Map<string, Download>;
let gestures: ((event: unknown) => void)[];

beforeEach(() => {
  context = new FakeContext();
  downloads = new Map();
  gestures = [];
  vi.stubGlobal('AudioContext', function FakeAudioContext() {
    return context;
  });
  vi.stubGlobal('window', {
    addEventListener: (_type: string, listener: (event: unknown) => void) => {
      gestures.push(listener);
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {} });
  vi.stubGlobal(
    'fetch',
    (url: string) =>
      new Promise((resolve) => {
        downloads.set(url, {
          arrive: () =>
            resolve({
              ok: true,
              arrayBuffer: () => Promise.resolve(new TextEncoder().encode(url).buffer),
            }),
          fail: () =>
            resolve({ ok: false, arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }),
        });
      }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Lets every pending promise settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    // oxlint-disable-next-line no-await-in-loop -- one macrotask after another
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** The voice playing a file: its source and its gain. */
function voiceOf(url: string): { source: FakeSource; gain: FakeParam } {
  const source = context.sources.find((candidate) => candidate.buffer?.name === url);
  const gain = source?.output;
  if (!source || !(gain instanceof FakeGain)) {
    throw new Error(`no voice for ${url}`);
  }
  return { source, gain: gain.gain };
}

/** Whether a voice has been asked to fade out to silence. */
const fadesOut = (gain: FakeParam): boolean => gain.ramps.some((ramp) => ramp.to === 0);

/** A tap, as the browser's listeners hear it. */
function tap(): void {
  for (const listener of gestures) {
    listener({ type: 'touchend' });
  }
}

/** An engine with audio unlocked by a tap and the catalog known; nothing asked for yet. */
async function unlocked(): Promise<SoundEngine> {
  const engine = new SoundEngine();
  engine.install(() => {});
  engine.setCatalog(CATALOG, [MORNING, DAY, OTHER, PURR, TENDER, WAKE]);
  tap();
  await settle();
  return engine;
}

/** An engine with audio unlocked and the morning loop playing. */
async function morningPlaying(): Promise<SoundEngine> {
  const engine = await unlocked();
  engine.run(actionsFor({ type: 'unlock', ambience: 'morning' }, () => 0));
  downloads.get(MORNING)?.arrive();
  await settle();
  expect(voiceOf(MORNING).source.startedAt).toBeDefined();
  return engine;
}

it('rotates compatible chime samples at each note’s pitch on the effects bus', async () => {
  const engine = await unlocked();
  const strike = async (note: 'low' | 'mid' | 'high') => {
    engine.run(actionsFor({ type: 'garden-chime', note }, () => 0.9));
    downloads.get(SUN_CATCH_FIRST)?.arrive();
    downloads.get(SUN_CATCH_SECOND)?.arrive();
    await settle();
  };
  await strike('low');
  await strike('mid');
  await strike('high');
  await strike('low');
  await strike('mid');
  await strike('high');
  expect(downloads.has(SUN_CATCH_UNPITCHED)).toBe(false);
  const ringing = context.sources.filter((source) =>
    source.buffer?.name?.startsWith('obj-sun-catch'),
  );
  expect(ringing.map((source) => source.playbackRate.value)).toEqual([
    2 ** (-4 / 12),
    1,
    2 ** (3 / 12),
    2 ** (-4 / 12),
    1,
    2 ** (3 / 12),
  ]);
  for (const [index, first] of ringing.slice(0, 3).entries()) {
    expect(new Set([first.buffer?.name, ringing[index + 3]?.buffer?.name])).toEqual(
      new Set([SUN_CATCH_FIRST, SUN_CATCH_SECOND]),
    );
  }
  const effect = ringing[0]?.output?.output;
  expect(effect).toBeInstanceOf(FakeGain);
  expect(ringing.every((source) => source.output?.output === effect)).toBe(true);
  expect(effect?.output?.output).toBe(context.destination);
  engine.run(actionsFor({ type: 'room-pause' }, () => 0.9));
  expect(ringing.slice(3).map((source) => source.stoppedAt)).toEqual([
    Timing.leave + 0.01,
    Timing.leave + 0.01,
    Timing.leave + 0.01,
  ]);
});

describe('narration in the mix', () => {
  it('ducks ambience and action feedback for the line without interrupting it', async () => {
    const engine = await morningPlaying();
    const morning = voiceOf(MORNING).source;
    const effects = morning.output?.output;
    if (!(effects instanceof FakeGain)) {
      throw new Error('the ambience has no effects gain');
    }
    context.currentTime = 20;
    const narrate = actionsFor({ type: 'narrator', line: 'wake' }, () => 0);
    engine.run(narrate);
    expect(effects.gain.ramps).toEqual([]);
    downloads.get(WAKE)?.arrive();
    await settle();
    const narrator = voiceOf(WAKE).source;
    expect(narrator.output?.output).toBe(effects.output);
    expect(effects.gain.ramps).toEqual([
      { to: 0.25, at: 20.025 },
      { to: 1, at: 28.18 },
    ]);

    context.currentTime = 21;
    engine.run(actionsFor({ type: 'box-tap' }, () => 0));
    downloads.get(BOX_TAIL)?.arrive();
    await settle();
    expect(voiceOf(BOX_TAIL).source.output?.output).toBe(effects);

    engine.run(narrate);
    engine.run(actionsFor({ type: 'room-pause' }, () => 0));
    expect(voiceOf(BOX_TAIL).source.stoppedAt).toBeDefined();
    expect(narrator.stoppedAt).toBeUndefined();
    expect(engine.lineStatus(Channel.narrator, []).starts).toBe(1);
  });

  it('lets a story line replace a pending invitation without cutting one already speaking', async () => {
    const engine = await unlocked();
    const invites = new ToyInvitations({
      availability: () => (engine.lineStatus(Channel.narrator, []).busy ? 'later' : 'now'),
      play: (line) => engine.run(actionsFor({ type: 'narrator-invite', line }, () => 0)),
      dropWaiting: (line) => engine.dropWaiting(Channel.invitation, line),
    });
    const wake = actionsFor({ type: 'narrator', line: 'wake' }, () => 0);
    invites.offer('chestnut-invite');
    expect(engine.voiceState(Channel.invitation)).toBe('waiting');
    engine.dropWaiting(Channel.invitation, 'chestnut-turn');
    expect(engine.voiceState(Channel.invitation)).toBe('waiting');

    expect(invites.storyTakesPriority()).toBe(true);
    engine.run(wake);
    downloads.get(CHESTNUT_INVITE)?.arrive();
    downloads.get(WAKE)?.arrive();
    await settle();
    expect(context.sources.some((source) => source.buffer?.name === CHESTNUT_INVITE)).toBe(false);
    expect(voiceOf(WAKE).source.stoppedAt).toBeUndefined();
    voiceOf(WAKE).source.finish();

    invites.reset();
    invites.offer('chestnut-invite');
    await settle();
    invites.end('chestnut-invite');
    expect(voiceOf(CHESTNUT_INVITE).source.stoppedAt).toBeUndefined();
    expect(engine.lineStatus(Channel.narrator, []).starts).toBe(1);
  });

  it('lets an audible hum finish and resumes the same finale purr after the door', async () => {
    const engine = await unlocked();
    engine.run(actionsFor({ type: 'night-purr' }, () => 0));
    downloads.get(NIGHT_PURR)?.arrive();
    engine.run(actionsFor({ type: 'helenka-hum', mood: 'tender' }, () => 0));
    downloads.get(TENDER)?.arrive();
    await settle();
    const purr = voiceOf(NIGHT_PURR).source;
    const hum = voiceOf(TENDER).source;
    const room = purr.output?.output;
    if (!(room instanceof FakeGain)) {
      throw new Error('the finale purr has no room gain');
    }

    engine.dropWaiting(Channel.helenkaVoice);
    engine.setLivingRoomAudible(false);
    engine.run(actionsFor({ type: 'room-pause' }, () => 0));
    engine.run(actionsFor({ type: 'walk-start', cat: 'misia' }, () => 0));
    expect(room.gain.ramps.at(-1)?.to).toBe(0);
    expect(purr.stoppedAt).toBeUndefined();
    expect(hum.stoppedAt).toBeUndefined();

    engine.setLivingRoomAudible(true);
    expect(room.gain.ramps.at(-1)?.to).toBe(1);
    expect(context.sources.filter((source) => source.buffer?.name === NIGHT_PURR)).toEqual([purr]);
    engine.run(actionsFor({ type: 'night-purr-end' }, () => 0));
    expect(purr.stoppedAt).toBeDefined();
  });

  it('discards a hum whose file arrives only after leaving the room', async () => {
    const engine = await unlocked();
    engine.run(actionsFor({ type: 'helenka-hum', mood: 'tender' }, () => 0));
    expect(engine.voiceState(Channel.helenkaVoice)).toBe('waiting');

    engine.dropWaiting(Channel.helenkaVoice);
    downloads.get(TENDER)?.arrive();
    await settle();
    expect(engine.voiceState(Channel.helenkaVoice)).toBe('idle');
    expect(context.sources.some((source) => source.buffer?.name === TENDER)).toBe(false);
  });

  it('resumes sharing and walking after a long kitchen visit without replaying ended sounds', async () => {
    const engine = await unlocked();
    engine.run(actionsFor({ type: 'eat-two' }, () => 0));
    engine.run(actionsFor({ type: 'helenka-walk-start' }, () => 0));
    downloads.get(EAT_TWO)?.arrive();
    downloads.get(HELENKA_STEPS)?.arrive();
    await settle();
    const crunch = voiceOf(EAT_TWO).source;
    const steps = voiceOf(HELENKA_STEPS).source;
    expect(crunch.playbackRate.value).toBe(1);
    const room = crunch.output?.output;
    expect(steps.output?.output).toBe(room);
    if (!(room instanceof FakeGain)) {
      throw new Error('the salon sounds have no room gain');
    }

    context.currentTime = 1;
    engine.setLivingRoomAudible(false);
    engine.run(actionsFor({ type: 'room-pause' }, () => 0));
    expect(room.gain.ramps.at(-1)?.to).toBe(0);
    expect(crunch.playbackRate.value).toBe(0);
    expect(crunch.stoppedAt).toBeUndefined();
    expect(steps.stoppedAt).toBeUndefined();
    context.currentTime = 22;
    engine.setLivingRoomAudible(true);
    expect(room.gain.ramps.at(-1)?.to).toBe(1);
    expect(crunch.playbackRate.value).toBe(1);
    expect(context.sources.filter((source) => source.buffer?.name === EAT_TWO)).toEqual([crunch]);

    crunch.finish();
    engine.run(actionsFor({ type: 'helenka-walk-stop' }, () => 0));
    expect(steps.stoppedAt).toBeDefined();
    engine.setLivingRoomAudible(false);
    engine.run(actionsFor({ type: 'room-pause' }, () => 0));
    engine.setLivingRoomAudible(true);
    expect(crunch.playbackRate.value).toBe(1);
    expect(context.sources.filter((source) => source.buffer?.name === EAT_TWO)).toEqual([crunch]);
  });
});

describe('the comforting purr settling when the finger lets go', () => {
  it('returns to the same loop and calmer level even after a long kitchen visit', async () => {
    const engine = await morningPlaying();
    context.currentTime = 50;
    engine.run(actionsFor({ type: 'comfort-purr', deep: true }, () => 0));
    downloads.get(PURR)?.arrive();
    await settle();
    const purr = voiceOf(PURR);
    expect(purr.gain.ramps.at(0)).toEqual({
      to: COMFORT_PURR_LEVEL.deep,
      at: 50 + Timing.purrFadeIn,
    });
    const room = purr.source.output?.output;
    if (!(room instanceof FakeGain)) {
      throw new Error('the comforting purr has no room gain');
    }
    const leavingAt = 50.1;
    context.currentTime = leavingAt;
    purr.gain.value = 0.17;
    engine.run(actionsFor({ type: 'comfort-purr-calm' }, () => 0));
    engine.setLivingRoomAudible(false);
    engine.run(actionsFor({ type: 'room-pause' }, () => 0));
    engine.run(actionsFor({ type: 'walk-start', cat: 'naval' }, () => 0));
    engine.run(actionsFor({ type: 'jump', cat: 'misia' }, () => 0));
    expect(room.gain.ramps.at(-1)?.to).toBe(0);
    expect(purr.source.stoppedAt).toBeUndefined();

    context.currentTime = 75;
    engine.setLivingRoomAudible(true);
    expect(room.gain.ramps.at(-1)?.to).toBe(1);
    expect(purr.gain.ramps.at(-1)).toEqual({
      to: COMFORT_PURR_LEVEL.calm,
      at: leavingAt + Timing.comfortPurrSettle,
    });
    expect(context.sources.filter((source) => source.buffer?.name === PURR)).toEqual([purr.source]);
    expect(purr.source.stoppedAt).toBeUndefined();

    context.currentTime = 76;
    engine.run(actionsFor({ type: 'comfort-purr-end' }, () => 0));
    expect(purr.source.stoppedAt).toBeCloseTo(76 + Timing.purrPart + 0.01);
  });
});

describe('the comforting purr let go while it still fades in', () => {
  it('settles within 400 ms from the level it has', async () => {
    const engine = await unlocked();
    engine.run(actionsFor({ type: 'comfort-purr', deep: true }, () => 0));
    context.currentTime = 50;
    downloads.get(PURR)?.arrive();
    await settle();
    const purr = voiceOf(PURR);
    context.currentTime = 50.1;
    purr.gain.value = 0.17;
    engine.run(actionsFor({ type: 'comfort-purr-calm' }, () => 0));
    expect(purr.gain.ramps.at(-1)).toEqual({
      to: COMFORT_PURR_LEVEL.calm,
      at: 50.1 + Timing.comfortPurrSettle,
    });
    expect(purr.source.stoppedAt).toBeUndefined();
  });
});

describe('how long a sound is heard, and where it starts', () => {
  it('knows a decoded clip as its event plays it, and nothing without audio or a file', async () => {
    const window = actionsFor({ type: 'window' }, () => 0)[0];
    const startled = actionsFor({ type: 'startled', cat: 'naval' }, () => 0).find(
      (action) => action.op === 'play',
    );
    if (window?.op !== 'play' || startled?.op !== 'play') {
      throw new Error('plays expected');
    }
    const catalog: SoundCatalog = new Map([
      ...CATALOG,
      [Cue.window, { kind: 'object', loop: false, variants: [{ url: WINDOW, loop: null }] }],
      [Cue.startled, { kind: 'cat', loop: false, variants: [{ url: STARTLED, loop: null }] }],
    ]);
    const engine = new SoundEngine();
    // No audio yet: unknown.
    expect(engine.heardLength(window)).toBeUndefined();
    engine.install(() => {});
    engine.setCatalog(catalog, [WINDOW, STARTLED]);
    for (const listener of gestures) {
      listener({ type: 'touchend' });
    }
    await settle();
    // Audio runs, the file still on its way: unknown.
    expect(engine.heardLength(window)).toBeUndefined();
    downloads.get(WINDOW)?.arrive();
    downloads.get(STARTLED)?.arrive();
    await settle();
    // The fake decodes every file to 8 s: from its offset on, up to its hold and fade.
    expect(engine.heardLength(window)).toBeCloseTo(8 - Timing.windowOffset);
    expect(engine.heardLength(startled)).toBeCloseTo(Timing.startledHold + Timing.startledFade);
    // Played, the window starts at its offset and ends with the file.
    context.currentTime = 5;
    engine.run([window]);
    await settle();
    const voice = context.sources.find((source) => source.buffer?.name === WINDOW);
    expect(voice?.startedAt).toBe(5);
    expect(voice?.startOffset).toBe(Timing.windowOffset);
  });
});

describe('a sound that ends with its action', () => {
  it('cancels the cardboard tail while loading or playing and leaves other box sounds alone', async () => {
    const engine = await unlocked();
    const wobble = actionsFor({ type: 'box-tap' }, () => 0);
    const settleBox = actionsFor({ type: 'box-tail-end' }, () => 0);
    engine.run(wobble);
    expect(engine.voiceState(Channel.box)).toBe('waiting');
    engine.run(actionsFor({ type: 'toy-tap' }, () => 0));
    engine.run(settleBox);
    downloads.get(BOX_TAIL)?.arrive();
    await settle();
    expect(engine.voiceState(Channel.box)).toBe('idle');
    expect(engine.voiceState(Channel.keepsake)).toBe('playing');
    expect(context.sources.filter((source) => source.buffer?.name === BOX_TAIL)).toHaveLength(1);
    const keepsake = voiceOf(BOX_TAIL).source;

    engine.run(wobble);
    await settle();
    const tail = context.sources.findLast((source) => source.buffer?.name === BOX_TAIL);
    expect(tail).not.toBe(keepsake);
    context.currentTime = 1;
    engine.run(settleBox);
    expect(tail?.stoppedAt).toBeCloseTo(1 + Timing.edge + 0.01);
    expect(keepsake.stoppedAt).toBeUndefined();

    engine.run(actionsFor({ type: 'box-in', cat: 'naval' }, () => 0));
    engine.run(settleBox);
    downloads.get(BOX_IN)?.arrive();
    await settle();
    expect(engine.voiceState(Channel.box)).toBe('playing');
    expect(voiceOf(BOX_IN).source.stoppedAt).toBeUndefined();
  });

  it('fades her tender hum when the stroking ends, and leaves a tap answer that took over alone', async () => {
    const engine = await unlocked();
    downloads.get(TENDER)?.arrive();
    // Her tender hum as she bends to the cats, still playing: it fades as she leaves.
    engine.run(actionsFor({ type: 'helenka-hum', mood: 'tender', tag: STROKING }, () => 0));
    await settle();
    const stroking = voiceOf(TENDER);
    engine.run(actionsFor({ type: 'hum-end' }, () => 0));
    expect(fadesOut(stroking.gain)).toBe(true);
    // Again, but the child taps her first: her answer takes the channel.
    engine.run(actionsFor({ type: 'helenka-hum', mood: 'tender', tag: STROKING }, () => 0));
    await settle();
    engine.run(actionsFor({ type: 'helenka-hum', mood: 'tender' }, () => 0));
    await settle();
    const answer = context.sources.findLast((source) => source.buffer?.name === TENDER);
    const answerGain = answer?.output;
    if (!(answerGain instanceof FakeGain)) {
      throw new Error('no voice for the answer');
    }
    // Three voices: the first hum, the second hum and the answer that took over.
    expect(context.sources.filter((source) => source.buffer?.name === TENDER)).toHaveLength(3);
    engine.run(actionsFor({ type: 'hum-end' }, () => 0));
    expect(fadesOut(answerGain.gain)).toBe(false);
    expect(answer?.stoppedAt).toBeUndefined();
  });
});

describe('a voice a story follows as it is really heard', () => {
  it('tells a hum on its way from one heard, and drops it only while it has not started', async () => {
    const engine = await unlocked();
    const voice = (): string => engine.voiceState(Channel.helenkaVoice);
    expect(voice()).toBe('idle');
    // Its file still on its way: waiting, and dropped, it never plays.
    engine.run(actionsFor({ type: 'helenka-hum', mood: 'tender' }, () => 0));
    expect(voice()).toBe('waiting');
    engine.dropUnheard(Channel.helenkaVoice);
    expect(voice()).toBe('idle');
    downloads.get(TENDER)?.arrive();
    await settle();
    expect(context.sources.some((source) => source.buffer?.name === TENDER)).toBe(false);
    // Asked again with its file there: heard, and a drop leaves it playing.
    engine.run(actionsFor({ type: 'helenka-hum', mood: 'tender' }, () => 0));
    await settle();
    expect(voice()).toBe('playing');
    engine.dropUnheard(Channel.helenkaVoice);
    expect(voice()).toBe('playing');
    expect(fadesOut(voiceOf(TENDER).gain)).toBe(false);
  });

  it('counts a hum whose clock stands still, or that outlived its file, as stuck, and stops it', async () => {
    const engine = await unlocked();
    const voice = (): string => engine.voiceState(Channel.helenkaVoice);
    downloads.get(TENDER)?.arrive();
    engine.run(actionsFor({ type: 'helenka-hum', mood: 'tender' }, () => 0));
    await settle();
    expect(voice()).toBe('playing');
    // The audio is suspended, the page still shown: the hum does not go on.
    context.state = 'suspended';
    context.currentTime = 2;
    expect(voice()).toBe('stuck');
    engine.dropUnheard(Channel.helenkaVoice);
    expect(voice()).toBe('idle');
    // Stopped where it stands: once audio runs again it cannot go on over the narrator.
    const { source } = voiceOf(TENDER);
    expect(source.stoppedAt).toBeLessThanOrEqual(2.1);
    context.state = 'running';
    expect(voice()).toBe('idle');
    // A hum long past its file's end (its end event lost) is stuck as well.
    engine.run(actionsFor({ type: 'helenka-hum', mood: 'tender' }, () => 0));
    await settle();
    expect(voice()).toBe('playing');
    context.currentTime = 2 + 8 + STUCK_MARGIN + 0.1;
    expect(voice()).toBe('stuck');
  });

  it('counts a hum queued before audio starts as on its way, until it is dropped', () => {
    const engine = new SoundEngine();
    engine.run(actionsFor({ type: 'helenka-hum', mood: 'tender' }, () => 0));
    expect(engine.voiceState(Channel.helenkaVoice)).toBe('waiting');
    engine.dropUnheard(Channel.helenkaVoice);
    expect(engine.voiceState(Channel.helenkaVoice)).toBe('idle');
  });
});

/** What the engine says of a line with one file, TENDER. */
const tender = (engine: SoundEngine) =>
  engine.lineStatus(Channel.helenkaVoice, ['hum-helenka-tender']);

describe('what a narrator’s line can count on (lineStatus)', () => {
  it('knows a file that failed to decode as broken, before anything asks for it', async () => {
    context.damaged = TENDER;
    const engine = await unlocked();
    expect(tender(engine)).toMatchObject({ audio: true, unlocked: true, known: true });
    // It arrives, and cannot be decoded: no file of the cue is left to hear.
    downloads.get(TENDER)?.arrive();
    await settle();
    expect(tender(engine).known).toBe(false);
    // A file that decodes stays known.
    downloads.get(MORNING)?.arrive();
    await settle();
    expect(engine.lineStatus(Channel.ambience, [AMBIENCE_CUE.morning]).known).toBe(true);
  });

  it('has no audio once its context could not be made, until a later tap makes one', async () => {
    const engine = new SoundEngine();
    let refused = true;
    vi.stubGlobal('AudioContext', function FakeAudioContext() {
      if (refused) {
        throw new Error('no context');
      }
      return context;
    });
    engine.install(() => {});
    engine.setCatalog(CATALOG, [TENDER]);
    expect(tender(engine)).toMatchObject({ audio: true, unlocked: false });
    tap();
    await settle();
    expect(tender(engine)).toMatchObject({ audio: false, unlocked: false });
    refused = false;
    tap();
    await settle();
    expect(tender(engine)).toMatchObject({ audio: true, unlocked: true });
  });
});

/** The ambience change to `cue` (a handover), as the scene sends it. */
function handOverTo(cue: string): SoundAction[] {
  const [change] = actionsFor({ type: 'ambience', ambience: 'day' }, () => 0);
  if (change?.op !== 'play') {
    throw new Error('the ambience change is a play');
  }
  return [{ ...change, pool: [cue] }];
}

/** Whether a voice of `url` has been started. */
const played = (url: string): boolean =>
  context.sources.some((source) => source.buffer?.name === url);

/** Whether the ambience channel counts as playing (or waiting for a file to play). */
const ambienceBusy = (engine: SoundEngine): boolean =>
  engine.lineStatus(Channel.ambience, [AMBIENCE_CUE.morning]).busy;

/** The morning asked for (audio unlocked), its file still on its way. */
async function morningLoading(): Promise<SoundEngine> {
  const engine = await unlocked();
  engine.run(actionsFor({ type: 'unlock', ambience: 'morning' }, () => 0));
  await settle();
  expect(played(MORNING)).toBe(false);
  return engine;
}

/**
 * The handover's whole state table (ChannelRequests in handover.ts): what
 * the channel has when the day is asked for (nothing, the morning still
 * loading, the morning playing) against what becomes of the day's file
 * (ready, failed, never arriving), and a second handover while one waits.
 */
describe('the ambience changing (handover)', () => {
  describe('with nothing on the channel', () => {
    it('plays the day once it is ready', async () => {
      const engine = await unlocked();
      engine.run(handOverTo(AMBIENCE_CUE.day));
      downloads.get(DAY)?.arrive();
      await settle();
      expect(played(DAY)).toBe(true);
    });

    it('stays silent and free when the day fails', async () => {
      const engine = await unlocked();
      engine.run(handOverTo(AMBIENCE_CUE.day));
      downloads.get(DAY)?.fail();
      await settle();
      expect(played(DAY)).toBe(false);
      expect(ambienceBusy(engine)).toBe(false);
    });

    it('waits for a day that never arrives, as any ambience does', async () => {
      const engine = await unlocked();
      engine.run(handOverTo(AMBIENCE_CUE.day));
      await settle();
      expect(played(DAY)).toBe(false);
      expect(ambienceBusy(engine)).toBe(true);
    });
  });

  describe('with the morning still loading', () => {
    it('plays the day when it is ready first, and never the morning after it', async () => {
      const engine = await morningLoading();
      engine.run(handOverTo(AMBIENCE_CUE.day));
      downloads.get(DAY)?.arrive();
      await settle();
      expect(played(DAY)).toBe(true);
      downloads.get(MORNING)?.arrive();
      await settle();
      expect(played(MORNING)).toBe(false);
    });

    it('plays the morning when it comes if the day fails', async () => {
      const engine = await morningLoading();
      engine.run(handOverTo(AMBIENCE_CUE.day));
      downloads.get(DAY)?.fail();
      await settle();
      downloads.get(MORNING)?.arrive();
      await settle();
      expect(played(MORNING)).toBe(true);
      expect(fadesOut(voiceOf(MORNING).gain)).toBe(false);
      expect(ambienceBusy(engine)).toBe(true);
    });

    it('plays the morning when it comes while the day never arrives, and hands over later', async () => {
      const engine = await morningLoading();
      engine.run(handOverTo(AMBIENCE_CUE.day));
      downloads.get(MORNING)?.arrive();
      await settle();
      const morning = voiceOf(MORNING);
      expect(fadesOut(morning.gain)).toBe(false);
      // Should the day still come, it takes over then.
      context.currentTime = 60;
      downloads.get(DAY)?.arrive();
      await settle();
      expect(played(DAY)).toBe(true);
      expect(morning.gain.ramps.at(-1)).toEqual({ to: 0, at: 60 + Timing.ambienceChange });
    });
  });

  describe('with the morning playing', () => {
    it('keeps the morning while the day loads, and fades it only as the day starts', async () => {
      const engine = await morningPlaying();
      const morning = voiceOf(MORNING);
      // The window opens; the day file is still on its way.
      context.currentTime = 30;
      engine.run(handOverTo(AMBIENCE_CUE.day));
      await settle();
      expect(fadesOut(morning.gain)).toBe(false);
      expect(morning.source.stoppedAt).toBeUndefined();
      expect(ambienceBusy(engine)).toBe(true);
      // Much later the file arrives: the day fades in as the morning fades out.
      context.currentTime = 42;
      downloads.get(DAY)?.arrive();
      await settle();
      const day = voiceOf(DAY);
      expect(day.source.startedAt).toBe(42);
      expect(day.gain.ramps.at(-1)?.at).toBe(42 + Timing.ambienceChange);
      expect(morning.gain.ramps.at(-1)).toEqual({ to: 0, at: 42 + Timing.ambienceChange });
      expect(morning.source.stoppedAt).toBeCloseTo(42 + Timing.ambienceChange + 0.01);
    });

    it('keeps the morning when the day fails', async () => {
      const engine = await morningPlaying();
      const morning = voiceOf(MORNING);
      engine.run(handOverTo(AMBIENCE_CUE.day));
      downloads.get(DAY)?.fail();
      await settle();
      expect(played(DAY)).toBe(false);
      expect(fadesOut(morning.gain)).toBe(false);
      expect(morning.source.stoppedAt).toBeUndefined();
      expect(ambienceBusy(engine)).toBe(true);
    });

    it('keeps the morning while the day never arrives', async () => {
      const engine = await morningPlaying();
      const morning = voiceOf(MORNING);
      engine.run(handOverTo(AMBIENCE_CUE.day));
      await settle();
      expect(fadesOut(morning.gain)).toBe(false);
      expect(ambienceBusy(engine)).toBe(true);
    });
  });

  describe('with a second handover while one waits', () => {
    it('drops the first, keeps the morning until the second starts', async () => {
      const engine = await morningPlaying();
      const morning = voiceOf(MORNING);
      engine.run(handOverTo(AMBIENCE_CUE.day));
      engine.run(handOverTo(OTHER_CUE));
      await settle();
      expect(fadesOut(morning.gain)).toBe(false);
      context.currentTime = 70;
      downloads.get(OTHER)?.arrive();
      await settle();
      expect(played(OTHER)).toBe(true);
      expect(morning.gain.ramps.at(-1)).toEqual({ to: 0, at: 70 + Timing.ambienceChange });
      // The first one's file comes late: it never plays.
      downloads.get(DAY)?.arrive();
      await settle();
      expect(played(DAY)).toBe(false);
    });

    it('keeps the morning when the second fails, and the first never returns', async () => {
      const engine = await morningPlaying();
      const morning = voiceOf(MORNING);
      engine.run(handOverTo(AMBIENCE_CUE.day));
      engine.run(handOverTo(OTHER_CUE));
      downloads.get(OTHER)?.fail();
      downloads.get(DAY)?.arrive();
      await settle();
      expect(played(DAY)).toBe(false);
      expect(played(OTHER)).toBe(false);
      expect(fadesOut(morning.gain)).toBe(false);
      expect(ambienceBusy(engine)).toBe(true);
    });
  });

  it('still fades a sound at once in a usual replacement (no handover)', async () => {
    const engine = await morningPlaying();
    const morning = voiceOf(MORNING);
    context.currentTime = 30;
    const [change] = handOverTo(AMBIENCE_CUE.day);
    if (change?.op !== 'play') {
      throw new Error('the ambience change is a play');
    }
    engine.run([{ ...change, handover: false }]);
    expect(fadesOut(morning.gain)).toBe(true);
  });

  it('goes back to the morning on a restart without restarting it, the day still loading or failed', async () => {
    for (const day of ['loading', 'failed'] as const) {
      context = new FakeContext();
      downloads = new Map();
      gestures = [];
      // oxlint-disable-next-line no-await-in-loop -- one case after the other
      const engine = await morningPlaying();
      const morning = voiceOf(MORNING);
      engine.run(handOverTo(AMBIENCE_CUE.day));
      if (day === 'failed') {
        downloads.get(DAY)?.fail();
      }
      // oxlint-disable-next-line no-await-in-loop -- let the download settle
      await settle();
      // The room restarts: back to the morning, which still plays.
      engine.run(handOverTo(AMBIENCE_CUE.morning));
      // oxlint-disable-next-line no-await-in-loop -- let anything planned start
      await settle();
      expect(context.sources.filter((source) => source.buffer?.name === MORNING)).toHaveLength(1);
      expect(fadesOut(morning.gain)).toBe(false);
      // A day file arriving late never plays.
      downloads.get(DAY)?.arrive();
      // oxlint-disable-next-line no-await-in-loop -- let it settle
      await settle();
      expect(played(DAY)).toBe(false);
    }
  });

  it('cancels a waiting handover with a stop, as anything else on the channel', async () => {
    const engine = await morningPlaying();
    engine.run(handOverTo(AMBIENCE_CUE.day));
    engine.run([{ op: 'stop', channel: Channel.ambience, fadeOut: 0.2 }]);
    downloads.get(DAY)?.arrive();
    await settle();
    expect(played(DAY)).toBe(false);
    expect(fadesOut(voiceOf(MORNING).gain)).toBe(true);
  });
});
