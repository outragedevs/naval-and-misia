import { describe, expect, it } from 'vitest';
import { dropsLateFile } from './late';
import { duePending, enqueuePending } from './pending';
import cueList from '../../sound/cues-preview-1.json';
import { CAT_NAMES } from '../game/art';
import { NightWaitMax } from '../game/night';
import { GOODNIGHT_HUM_WAIT } from './narrator-wait';
import {
  actionsFor,
  CAT_VOICE,
  NARRATOR_FILE_WAIT,
  USED_CUES,
  YAWN_CHANCE,
  type PlayAction,
  type SoundAction,
  type SoundEvent,
  type StopAction,
  SHARING,
  STROKING,
  Timing,
  walkLegEvents,
} from './events';

const never = () => 0.999;
const always = () => 0;
const justBelowYawn = () => YAWN_CHANCE - 0.001;
const atYawn = () => YAWN_CHANCE;

function plays(actions: SoundAction[]): PlayAction[] {
  return actions.filter((action): action is PlayAction => action.op === 'play');
}

function stops(actions: SoundAction[]): string[] {
  return actions.flatMap((action) => (action.op === 'stop' ? [action.channel] : []));
}

describe('actionsFor', () => {
  it('maps each chime to its own pitch using the same two compatible takes', () => {
    for (const [note, pitch] of [
      ['low', 2 ** (-4 / 12)],
      ['mid', 1],
      ['high', 2 ** (3 / 12)],
    ] as const) {
      expect(plays(actionsFor({ type: 'garden-chime', note }, always))).toMatchObject([
        {
          channel: `chime:${note}`,
          pool: ['obj-sun-catch'],
          variantNames: ['obj-sun-catch-1', 'obj-sun-catch-2'],
          playbackRate: pitch,
        },
      ]);
    }
    expect(plays(actionsFor({ type: 'sun-catch' }, never))[0]?.variantNames).toBeUndefined();
  });

  it('starts the room ambience once, quietly fading in, on the first tap', () => {
    const [morning] = actionsFor({ type: 'unlock', ambience: 'morning' }, never);
    expect(morning).toMatchObject({ channel: 'ambience', pool: ['amb-morning'], level: 0.5 });
    const [ambience, ...rest] = actionsFor({ type: 'unlock', ambience: 'day' }, never);
    expect(rest).toEqual([]);
    expect(ambience).toMatchObject({
      op: 'play',
      channel: 'ambience',
      pool: ['amb-day'],
      restart: false,
      hold: null,
      level: 0.5,
    });
    expect(ambience?.op === 'play' && ambience.fadeIn).toBeGreaterThan(0);
  });

  it('fades the morning ambience into the day at the same half level when the window opens', () => {
    const [day, ...rest] = plays(actionsFor({ type: 'ambience', ambience: 'day' }, never));
    expect(rest).toEqual([]);
    expect(day).toMatchObject({
      channel: 'ambience',
      pool: ['amb-day'],
      restart: true,
      level: 0.5,
    });
    expect(day?.fadeIn).toBeGreaterThan(1);
    expect(day?.fadeOut).toBeGreaterThan(1);
  });

  it('keeps scene 3 and 4 sounds in step with what they belong to', () => {
    const one = (event: SoundEvent) => plays(actionsFor(event, never));
    // The strokes end as her hand leaves the fur, her tender hum as she sets off.
    // Each ends only the sound her stroking started (tagged), never a tap
    // answer that took the channel since.
    expect(actionsFor({ type: 'stroke-end' }, never)).toEqual([
      { op: 'stop', channel: 'helenka:hands', fadeOut: Timing.strokeEnd, tag: STROKING },
    ]);
    expect(actionsFor({ type: 'hum-end' }, never)).toEqual([
      { op: 'stop', channel: 'helenka:voice', fadeOut: Timing.humEnd, tag: STROKING },
    ]);
    expect(one({ type: 'stroke' })[0]?.tag).toBe(STROKING);
    expect(one({ type: 'helenka-hum', mood: 'tender', tag: STROKING })[0]?.tag).toBe(STROKING);
    expect(one({ type: 'helenka-hum', mood: 'tender' })[0]?.tag).toBeUndefined();
    // The window starts at its latch click, the startled cue at its mew,
    // which ends before the clip's own steps (the run has its footsteps).
    expect(one({ type: 'window' })[0]?.offset).toBe(Timing.windowOffset);
    const [startled] = one({ type: 'startled', cat: 'naval' });
    expect(startled).toMatchObject({
      offset: Timing.startledOffset,
      hold: Timing.startledHold,
      fadeOut: Timing.startledFade,
    });
    expect(Timing.startledOffset + Timing.startledHold + Timing.startledFade).toBeLessThan(2.9);
    // Landing in the box, the jump's wooden landing is not heard over the cardboard.
    const boxIn = actionsFor({ type: 'box-in', cat: 'naval' }, never);
    expect(stops(boxIn)).toEqual(['jump:naval']);
    // Out of the box, its jump's cue ends as it lands, before the head bump.
    expect(actionsFor({ type: 'jump-end', cat: 'misia' }, never)).toEqual([
      { op: 'stop', channel: 'jump:misia', fadeOut: Timing.jumpEnd },
    ]);
    // Every other sound starts at its beginning.
    expect(one({ type: 'curtains' })[0]?.offset).toBe(0);
  });

  it('plays scene 3 and 4 on their own channels: the comforting purr deeper while held', () => {
    const one = (event: SoundEvent) => plays(actionsFor(event, never));
    expect(one({ type: 'stroke' })).toMatchObject([
      { channel: 'helenka:hands', pool: ['hum-stroke'] },
    ]);
    expect(one({ type: 'curtains' })).toMatchObject([
      { channel: 'window', pool: ['obj-curtains'] },
    ]);
    expect(one({ type: 'window' })).toMatchObject([{ channel: 'window', pool: ['obj-window'] }]);
    expect(one({ type: 'gust' })).toMatchObject([{ channel: 'gust', pool: ['obj-gust'] }]);
    expect(one({ type: 'startled', cat: 'misia' })).toMatchObject([
      { channel: 'voice:misia', pool: ['cat-startled'] },
    ]);
    expect(one({ type: 'box-in', cat: 'misia' })).toMatchObject([
      { channel: 'box', pool: ['obj-box-in'] },
    ]);
    expect(one({ type: 'box-tremble' })).toMatchObject([
      { channel: 'box', pool: ['obj-box-tremble'] },
    ]);
    const [deep] = one({ type: 'comfort-purr', deep: true });
    const [calm] = one({ type: 'comfort-purr', deep: false });
    expect(deep).toMatchObject({ channel: 'purr:comfort', pool: ['cat-purr-deep'], hold: null });
    expect(deep?.level).toBeGreaterThan(calm?.level ?? 1);
    // The finger lets go: the purr playing on settles to the softer level.
    expect(actionsFor({ type: 'comfort-purr-calm' }, never)).toEqual([
      { op: 'level', channel: 'purr:comfort', level: calm?.level, ramp: Timing.comfortPurrSettle },
    ]);
    // The box scene ends the comfort loop. Walks and jumps in the kitchen
    // cannot end it, and the short purr from a head bump still stops.
    expect(stops(actionsFor({ type: 'comfort-purr-end' }, never))).toEqual(['purr:comfort']);
    expect(stops(actionsFor({ type: 'jump', cat: 'naval' }, never))).not.toContain('purr:comfort');
    const pause = stops(actionsFor({ type: 'room-pause' }, never));
    expect(pause).toContain('purr');
    expect(pause).not.toContain('purr:comfort');
  });

  it('plays scene 7 softly, each sound on its own channel, the purr until its own end', () => {
    const one = (event: SoundEvent) => plays(actionsFor(event, never));
    const [purr] = one({ type: 'night-purr' });
    // It goes on until stopped, under the hum and the narrator.
    expect(purr).toMatchObject({ channel: 'purr:night', pool: ['cat-purr-two'], hold: null });
    expect(purr?.level).toBeLessThan(1);
    expect(actionsFor({ type: 'night-purr-end' }, never)).toEqual([
      { op: 'stop', channel: 'purr:night', fadeOut: Timing.nightPurrEnd, tag: purr?.tag },
    ]);
    // A purr asked for and ended before audio runs is never heard.
    let queue = enqueuePending([], actionsFor({ type: 'night-purr' }, never), 0);
    queue = enqueuePending(queue, actionsFor({ type: 'night-purr-end' }, never), 500);
    expect(queue).toEqual([]);
    // One still going when audio starts late starts then, however late.
    const waiting = enqueuePending([], actionsFor({ type: 'night-purr' }, never), 0);
    expect(duePending(waiting, 60_000).map(({ action }) => action.channel)).toEqual(['purr:night']);
    expect(one({ type: 'box-sill' })).toMatchObject([
      { channel: 'keepsake', pool: ['obj-box-windowsill'] },
    ]);
    expect(one({ type: 'toy-tap' })).toMatchObject([
      { channel: 'keepsake', pool: ['obj-box-tail'] },
    ]);
    // Her good night hum may start as late as scene 7 waits for it; her other hums may not.
    expect(one({ type: 'helenka-hum', mood: 'goodnight' })).toMatchObject([
      {
        channel: 'helenka:voice',
        pool: ['hum-helenka-goodnight'],
        fileWait: GOODNIGHT_HUM_WAIT,
      },
    ]);
    expect(GOODNIGHT_HUM_WAIT).toBe(NightWaitMax.voice);
    expect(one({ type: 'helenka-hum', mood: 'tender' })).toMatchObject([{ fileWait: null }]);
    // Scene 7's voices must be over by their `within` (ms), as `longest` (s); others have none.
    expect(one({ type: 'helenka-hum', mood: 'goodnight', within: 7_500 })).toMatchObject([
      { longest: 7.5 },
    ]);
    expect(one({ type: 'narrator', line: 'goodnight', within: 4_000 })).toMatchObject([
      { longest: 4 },
    ]);
    expect(one({ type: 'helenka-hum', mood: 'goodnight' })).toMatchObject([{ longest: null }]);
    for (const cat of CAT_NAMES) {
      const [sleepy] = one({ type: 'sleepy', cat });
      expect(sleepy).toMatchObject({ channel: `voice:${cat}`, pool: [`cat-${cat}-trill`] });
      expect(sleepy?.level).toBeLessThan(0.5);
    }
    expect(one({ type: 'ambience', ambience: 'evening' })).toMatchObject([
      { channel: 'ambience', pool: ['amb-evening'], handover: true },
    ]);
  });

  it("plays the tapped cat's own trills and meows, cutting its previous sound", () => {
    for (const cat of CAT_NAMES) {
      const actions = actionsFor({ type: 'cat-tap', cat }, never);
      expect(plays(actions)).toMatchObject([
        { channel: `voice:${cat}`, pool: CAT_VOICE[cat], restart: true, repeat: false },
      ]);
      expect(stops(actions)).toEqual([`yawn:${cat}`]);
    }
    expect(CAT_VOICE.naval).toEqual(['cat-naval-trill', 'cat-naval-meow']);
    expect(CAT_VOICE.misia).toEqual(['cat-misia-trill', 'cat-misia-meow']);
  });

  it('plays steps back to back while a cat walks and stops them when it stops or arrives', () => {
    expect(plays(actionsFor({ type: 'walk-start', cat: 'misia' }, never))).toMatchObject([
      { channel: 'steps:misia', pool: ['cat-steps'], repeat: true, hold: null },
    ]);
    expect(stops(actionsFor({ type: 'walk-stop', cat: 'misia' }, never))).toEqual(['steps:misia']);
    expect(stops(actionsFor({ type: 'walk-start', cat: 'misia' }, never))).toContain('purr');
    expect(stops(actionsFor({ type: 'arrive', cat: 'misia', rest: 'stand' }, never))).toEqual([
      'steps:misia',
    ]);
  });

  it('lets a cat that sits after a walk yawn, rarely', () => {
    const sitYawn = actionsFor({ type: 'arrive', cat: 'naval', rest: 'sit' }, always);
    expect(plays(sitYawn)).toMatchObject([{ channel: 'yawn:naval', pool: ['cat-yawn'] }]);
    expect(plays(sitYawn)[0]?.delay).toBeGreaterThan(0);
    expect(plays(actionsFor({ type: 'arrive', cat: 'naval', rest: 'sit' }, never))).toEqual([]);
    expect(plays(actionsFor({ type: 'arrive', cat: 'naval', rest: 'stand' }, always))).toEqual([]);
    expect(YAWN_CHANCE).toBeLessThanOrEqual(0.2);
    expect(
      plays(actionsFor({ type: 'arrive', cat: 'naval', rest: 'sit' }, justBelowYawn)),
    ).toHaveLength(1);
    expect(plays(actionsFor({ type: 'arrive', cat: 'naval', rest: 'sit' }, atYawn))).toHaveLength(
      0,
    );
  });

  it('answers a head bump with the bump, then a purr that fades out after a few seconds', () => {
    const actions = actionsFor({ type: 'headbump', cats: ['naval', 'misia'] }, never);
    const [bump, purr] = plays(actions);
    expect(bump).toMatchObject({ channel: 'headbump', pool: ['cat-headbump'], delay: 0 });
    expect(purr).toMatchObject({ channel: 'purr', pool: ['cat-purr', 'cat-purr-two'] });
    expect(purr?.delay).toBeGreaterThan(0);
    expect(purr?.hold).toBeGreaterThanOrEqual(2);
    expect(purr?.hold).toBeLessThanOrEqual(6);
    expect(purr?.fadeOut).toBeGreaterThanOrEqual(1);
    expect(stops(actions)).toEqual(['yawn:naval', 'yawn:misia']);
  });

  it('only names cues listed in USED_CUES, and those exist in the cue list', () => {
    const events: SoundEvent[] = [
      { type: 'unlock', ambience: 'day' },
      ...CAT_NAMES.flatMap((cat): SoundEvent[] => [
        { type: 'cat-tap', cat },
        { type: 'walk-start', cat },
        { type: 'walk-stop', cat },
        { type: 'arrive', cat, rest: 'sit' },
        { type: 'jump', cat },
        { type: 'crawl', cat },
        { type: 'wake', cat },
        { type: 'sleepy', cat },
      ]),
      { type: 'headbump', cats: [...CAT_NAMES] },
      { type: 'yarn-roll' },
      { type: 'cup-fall' },
      { type: 'box-tap' },
      { type: 'door' },
      { type: 'helenka-walk-start' },
      { type: 'helenka-hum', mood: 'enter' },
      { type: 'helenka-hum', mood: 'puzzled' },
      { type: 'helenka-hum', mood: 'tender' },
      { type: 'helenka-hum', mood: 'delighted' },
      { type: 'basket-push' },
      { type: 'glasses-wiggle' },
      { type: 'glasses-pick' },
      { type: 'glasses-on' },
      { type: 'narrator', line: 'glasses' },
      { type: 'narrator', line: 'wake' },
      { type: 'narrator', line: 'pick-naval' },
      { type: 'narrator', line: 'pick-misia' },
      { type: 'narrator', line: 'scared-naval' },
      { type: 'narrator', line: 'scared-misia' },
      { type: 'ambience', ambience: 'morning' },
      { type: 'stroke' },
      { type: 'curtains' },
      { type: 'window' },
      { type: 'gust' },
      { type: 'startled', cat: 'naval' },
      { type: 'box-in', cat: 'misia' },
      { type: 'box-tremble' },
      { type: 'comfort-purr', deep: true },
      { type: 'sun-catch' },
      { type: 'bowl-down' },
      { type: 'bowl-nudge' },
      { type: 'lick', cat: 'naval' },
      { type: 'eat', cat: 'misia' },
      { type: 'eat-two' },
      { type: 'pocket' },
      { type: 'treat-drop' },
      { type: 'narrator', line: 'share' },
      { type: 'ambience', ambience: 'evening' },
      { type: 'night-purr' },
      { type: 'box-sill' },
      { type: 'toy-tap' },
      { type: 'helenka-hum', mood: 'goodnight' },
      { type: 'narrator', line: 'goodnight' },
      { type: 'narrator-invite', line: 'yarn-invite' },
      { type: 'narrator-invite', line: 'chestnut-invite' },
      { type: 'narrator-invite', line: 'chestnut-turn' },
    ];
    const named = new Set(
      events.flatMap((event) => plays(actionsFor(event, always)).flatMap((p) => p.pool)),
    );
    expect([...named].toSorted()).toEqual([...USED_CUES].toSorted());
    const listed = new Map(cueList.cues.map((cue) => [cue.id, cue]));
    expect(USED_CUES.filter((id) => !listed.has(id))).toEqual([]);
    // The loops used for long sounds really are loops in the cue list.
    for (const id of [
      'amb-day',
      'amb-morning',
      'amb-evening',
      'cat-purr',
      'cat-purr-two',
      'cat-purr-deep',
    ]) {
      expect(listed.get(id)).toMatchObject({ loop: true });
    }
  });

  it("plays each cat's jump on its own channel, cutting a yawn", () => {
    for (const cat of CAT_NAMES) {
      const actions = actionsFor({ type: 'jump', cat }, always);
      expect(plays(actions)).toMatchObject([
        { channel: `jump:${cat}`, pool: ['cat-jump'], delay: 0, repeat: false, hold: null },
      ]);
      expect(stops(actions)).toEqual([`yawn:${cat}`, 'purr']);
    }
  });

  it('ends the purr when either cat jumps, as when it walks off', () => {
    for (const cat of CAT_NAMES) {
      const purrStop = actionsFor({ type: 'jump', cat }, never).find(
        (action): action is StopAction => action.op === 'stop' && action.channel === 'purr',
      );
      expect(purrStop?.fadeOut).toBeGreaterThan(0);
      expect(purrStop?.fadeOut).toBeLessThan(1);
    }
    // A purr still waiting for its start is cancelled by a jump too.
    let queue = enqueuePending(
      [],
      actionsFor({ type: 'headbump', cats: ['naval', 'misia'] }, never),
      0,
    );
    queue = enqueuePending(queue, actionsFor({ type: 'jump', cat: 'naval' }, never), 300);
    expect(queue.map(({ action }) => action.channel)).toEqual(['headbump', 'jump:naval']);
  });

  it('answers the props of free play with their own cues, once each', () => {
    const cases = [
      [{ type: 'yarn-roll' }, 'yarn', 'obj-yarn'],
      [{ type: 'cup-fall' }, 'cup', 'obj-cup-fall'],
      [{ type: 'box-tap' }, 'box', 'obj-box-tail'],
    ] as const;
    for (const [event, channel, cue] of cases) {
      const actions = actionsFor(event, always);
      expect(stops(actions)).toEqual([]);
      // restart: a new tap replaces the sound of the last one instead of piling up.
      expect(plays(actions)).toMatchObject([
        { channel, pool: [cue], delay: 0, repeat: false, restart: true, hold: null },
      ]);
    }
    // One-shots in the cue list, never loops.
    const listed = new Map(cueList.cues.map((item) => [item.id, item]));
    for (const id of ['obj-yarn', 'obj-cup-fall', 'obj-box-tail', 'cat-jump']) {
      expect(listed.get(id)?.loop ?? false).toBe(false);
    }
  });

  it('drops a queued cardboard swish without dropping the keepsake swish', () => {
    const swishes = [
      ...actionsFor({ type: 'box-tap' }, never),
      ...actionsFor({ type: 'toy-tap' }, never),
    ];
    let queue = enqueuePending([], swishes, 0);
    queue = enqueuePending(queue, actionsFor({ type: 'box-tail-end' }, never), 500);
    expect(duePending(queue, 500).map(({ action }) => action.channel)).toEqual(['keepsake']);
  });

  it("plays Mrs Helenka's door, steps and hums, one run of steps per walk", () => {
    expect(plays(actionsFor({ type: 'door' }, always))).toMatchObject([
      { channel: 'door', pool: ['obj-door'], repeat: false, delay: 0 },
    ]);
    expect(plays(actionsFor({ type: 'helenka-walk-start' }, always))).toMatchObject([
      { channel: 'helenka:steps', pool: ['hum-steps'], repeat: true, hold: null },
    ]);
    expect(stops(actionsFor({ type: 'helenka-walk-stop' }, always))).toEqual(['helenka:steps']);
    for (const [mood, cue] of [
      ['enter', 'hum-helenka-enter'],
      ['puzzled', 'hum-helenka-puzzled'],
      ['tender', 'hum-helenka-tender'],
    ] as const) {
      expect(plays(actionsFor({ type: 'helenka-hum', mood }, always))).toMatchObject([
        { channel: 'helenka:voice', pool: [cue], restart: true, repeat: false },
      ]);
    }
  });

  it('plays scene 2: the basket, the glasses, the crawl, her delight and the hint line', () => {
    for (const [event, channel, cue] of [
      [{ type: 'basket-push' }, 'basket', 'obj-basket-push'],
      [{ type: 'glasses-wiggle' }, 'glasses', 'obj-glasses-wiggle'],
      [{ type: 'glasses-pick' }, 'glasses', 'obj-glasses-pick'],
      [{ type: 'glasses-on' }, 'glasses', 'obj-glasses-on'],
      [{ type: 'crawl', cat: 'misia' }, 'crawl:misia', 'cat-crawl'],
      [{ type: 'helenka-hum', mood: 'delighted' }, 'helenka:voice', 'hum-helenka-delighted'],
    ] as const) {
      expect(plays(actionsFor(event, always))).toMatchObject([
        { channel, pool: [cue], repeat: false },
      ]);
    }
    // The narrator's line plays to its end: a second hint does not restart it.
    expect(plays(actionsFor({ type: 'narrator', line: 'glasses' }, always))).toMatchObject([
      { channel: 'narrator', pool: ['n-hint-glasses'], restart: false, repeat: false },
    ]);
    // The story and the three optional toy invitations share the narrator's voice.
    expect(USED_CUES.filter((id) => id.startsWith('n-'))).toEqual([
      'n-wake',
      'n-pick-naval',
      'n-pick-misia',
      'n-hint-glasses',
      'n-hint-scared-naval',
      'n-hint-scared-misia',
      'n-share',
      'n-goodnight',
      'n-yarn-invite',
      'n-chestnut-invite',
      'n-chestnut-turn',
    ]);
    // A cat waking up yawns on its own yawn channel.
    expect(plays(actionsFor({ type: 'wake', cat: 'misia' }, never))).toMatchObject([
      { channel: 'yawn:misia', pool: ['cat-yawn'] },
    ]);
  });

  it('plays scene 5 and 6: the catch, the bowl, the bites, the treat and the counting', () => {
    for (const [event, channel, cue] of [
      [{ type: 'sun-catch' }, 'patch', 'obj-sun-catch'],
      [{ type: 'bowl-nudge' }, 'bowl', 'obj-bowl-nudge'],
      [{ type: 'lick', cat: 'naval' }, 'lick:naval', 'cat-lick'],
      [{ type: 'eat', cat: 'misia' }, 'eat:misia', 'cat-eat'],
      [{ type: 'pocket' }, 'helenka:hands', 'hum-pocket'],
      [{ type: 'treat-drop' }, 'treat', 'obj-treat-drop'],
      [{ type: 'narrator', line: 'share' }, 'narrator', 'n-share'],
    ] as const) {
      expect(plays(actionsFor(event, always))).toMatchObject([
        { channel, pool: [cue], repeat: false, offset: 0 },
      ]);
    }
    // The bowl is heard as it touches the floor, not after the clip's lead-in.
    expect(plays(actionsFor({ type: 'bowl-down' }, always))).toMatchObject([
      { channel: 'bowl', pool: ['obj-bowl-down'], offset: Timing.bowlDownOffset },
    ]);
    // The cats' eating ends with its own tag, so it ends nothing else.
    const [both] = plays(actionsFor({ type: 'eat-two' }, always));
    expect(both).toMatchObject({ channel: 'eat-two', pool: ['cat-eat-two'], tag: SHARING });
    const [end] = actionsFor({ type: 'eat-two-end' }, always);
    expect(end).toMatchObject({ op: 'stop', channel: 'eat-two', tag: SHARING });
    // One cat's crunch never cuts the other's: each eats on its own channel.
    const channels = CAT_NAMES.map(
      (cat) => plays(actionsFor({ type: 'eat', cat }, always))[0]?.channel,
    );
    expect(new Set(channels).size).toBe(2);
  });

  it('ends the purr when either cat walks off after a head bump', () => {
    for (const cat of ['naval', 'misia'] as const) {
      const walk = actionsFor({ type: 'walk-start', cat }, never);
      const purrStop = walk.find(
        (action): action is StopAction => action.op === 'stop' && action.channel === 'purr',
      );
      expect(purrStop).toBeDefined();
      // A fade, not a cut: nothing startles.
      expect(purrStop?.fadeOut).toBeGreaterThan(0);
      expect(purrStop?.fadeOut).toBeLessThan(1);
    }
    // The purr waiting for its start is cancelled too, also while it is still
    // queued before audio has started.
    let queue = enqueuePending(
      [],
      actionsFor({ type: 'headbump', cats: ['naval', 'misia'] }, never),
      0,
    );
    queue = enqueuePending(queue, actionsFor({ type: 'walk-start', cat: 'naval' }, never), 300);
    expect(queue.map(({ action }) => action.channel)).toEqual(['headbump', 'steps:naval']);
  });

  it('ends every reaction when the room shuts down, but not the ambience', () => {
    const leave = actionsFor({ type: 'room-leave' }, never);
    expect(plays(leave)).toEqual([]);
    expect(stops(leave).sort()).toEqual(
      [
        'headbump',
        'purr',
        'purr:comfort',
        'purr:night',
        'yarn',
        'cup',
        'box',
        'door',
        'helenka:steps',
        'helenka:voice',
        'basket',
        'glasses',
        'narrator',
        'narrator:invitation',
        'helenka:hands',
        'window',
        'gust',
        'patch',
        'chime:low',
        'chime:mid',
        'chime:high',
        'bowl',
        'eat-two',
        'treat',
        'keepsake',
        'eat:misia',
        'eat:naval',
        'lick:misia',
        'lick:naval',
        'crawl:misia',
        'crawl:naval',
        'jump:misia',
        'jump:naval',
        'steps:misia',
        'steps:naval',
        'voice:misia',
        'voice:naval',
        'yawn:misia',
        'yawn:naval',
      ].sort(),
    );
    for (const action of leave) {
      expect(action.op).toBe('stop');
      const fadeOut = action.op === 'level' ? Number.NaN : action.fadeOut;
      expect(fadeOut).toBeGreaterThan(0);
      expect(fadeOut).toBeLessThanOrEqual(0.25);
    }
    // A purr and a yawn still waiting (before audio started) are dropped; the
    // ambience is not.
    let queue = enqueuePending([], actionsFor({ type: 'unlock', ambience: 'day' }, never), 0);
    queue = enqueuePending(
      queue,
      actionsFor({ type: 'headbump', cats: ['naval', 'misia'] }, never),
      100,
    );
    queue = enqueuePending(
      queue,
      actionsFor({ type: 'arrive', cat: 'misia', rest: 'sit' }, always),
      200,
    );
    queue = enqueuePending(queue, leave, 300);
    expect(queue.map(({ action }) => action.channel)).toEqual(['ambience']);
  });

  it('never uses negative times', () => {
    const all = [
      ...actionsFor({ type: 'unlock', ambience: 'day' }, always),
      ...actionsFor({ type: 'arrive', cat: 'misia', rest: 'sit' }, always),
      ...actionsFor({ type: 'headbump', cats: ['misia'] }, always),
      ...actionsFor({ type: 'walk-start', cat: 'misia' }, always),
    ];
    const times = all.flatMap((action) =>
      action.op === 'play'
        ? [action.fadeOut, action.delay, action.fadeIn]
        : action.op === 'stop'
          ? [action.fadeOut]
          : [action.ramp],
    );
    expect(times.filter((time) => !(time >= 0))).toEqual([]);
  });
});

/**
 * What happens on one channel through a sequence of events: each play and
 * stop in order (`play` or `stop`), as the engine would carry them out.
 */
function channelLog(events: readonly SoundEvent[], channel: string): string[] {
  return events
    .flatMap((event) => actionsFor(event, never))
    .filter((action) => action.channel === channel)
    .map((action) => action.op);
}

describe('footsteps of a walk in legs', () => {
  const steps = 'steps:naval';

  it('runs one footstep run over every leg and stops it on arrival', () => {
    // Three legs (a detour around the other cat), then the arrival.
    const walk: SoundEvent[] = [
      ...walkLegEvents('naval', false),
      ...walkLegEvents('naval', true),
      ...walkLegEvents('naval', true),
      { type: 'arrive', cat: 'naval', rest: 'sit' },
    ];
    // Stopping an idle channel is harmless; what counts: one play, then a stop.
    expect(channelLog(walk, steps)).toEqual(['stop', 'play', 'stop']);
  });

  it('stops the same way on a route cut short, and plays nothing for no route', () => {
    const short: SoundEvent[] = [
      ...walkLegEvents('naval', false),
      { type: 'arrive', cat: 'naval', rest: 'stand' },
    ];
    expect(channelLog(short, steps)).toEqual(['stop', 'play', 'stop']);
    // No route: no walk is started at all, so no event.
    expect(channelLog([], steps)).toEqual([]);
  });

  it('keeps the run going on to a head bump and stops it when the bump starts', () => {
    const greet: SoundEvent[] = [
      ...walkLegEvents('naval', false),
      // The last step to where the heads touch is the next leg.
      ...walkLegEvents('naval', true),
      // The head bump stops what the cat did (CatActor.interrupt).
      { type: 'walk-stop', cat: 'naval' },
      { type: 'headbump', cats: ['naval', 'misia'] },
    ];
    expect(channelLog(greet, steps)).toEqual(['stop', 'play', 'stop']);
  });

  it('does not restart the footsteps when a walking cat gets a new target', () => {
    const redirected: SoundEvent[] = [
      ...walkLegEvents('naval', false),
      ...walkLegEvents('naval', true),
      { type: 'arrive', cat: 'naval', rest: 'sit' },
    ];
    expect(channelLog(redirected, steps)).toEqual(['stop', 'play', 'stop']);
  });

  it('gives a waiting cat its voice at once and footsteps only when its walk starts', () => {
    // Misia walks; Naval is told to go and waits (answered like a tap).
    const waiting: SoundEvent[] = [
      ...walkLegEvents('misia', false),
      { type: 'cat-tap', cat: 'naval' },
    ];
    expect(channelLog(waiting, steps)).toEqual([]);
    expect(channelLog(waiting, 'voice:naval')).toEqual(['play']);
    // Misia arrives, which starts Naval's walk.
    const released: SoundEvent[] = [
      ...waiting,
      { type: 'arrive', cat: 'misia', rest: 'stand' },
      ...walkLegEvents('naval', false),
      { type: 'arrive', cat: 'naval', rest: 'stand' },
    ];
    expect(channelLog(released, steps)).toEqual(['stop', 'play', 'stop']);
    expect(channelLog(released, 'steps:misia')).toEqual(['stop', 'play', 'stop']);
  });

  it('leaves no footsteps when the room shuts down mid-walk', () => {
    const left: SoundEvent[] = [
      ...walkLegEvents('naval', false),
      ...walkLegEvents('naval', true),
      { type: 'room-leave' },
    ];
    expect(channelLog(left, steps).at(-1)).toBe('stop');
  });
});

describe('waiting for a sound file that is slow to come', () => {
  const late = NARRATOR_FILE_WAIT + 1_000;
  it('still starts the ambience when its file arrives after the narrator would give up', () => {
    const [ambience] = plays(actionsFor({ type: 'unlock', ambience: 'day' }, never));
    expect(ambience?.fileWait).toBeNull();
    expect(dropsLateFile({ fileWait: ambience?.fileWait ?? null }, late)).toBe(false);
    // Nor any other sound: footsteps, purrs, the door.
    for (const event of [
      { type: 'walk-start', cat: 'naval' },
      { type: 'headbump', cats: ['naval', 'misia'] },
      { type: 'door' },
    ] as const) {
      for (const action of plays(actionsFor(event, never))) {
        expect(dropsLateFile(action, 60_000)).toBe(false);
      }
    }
  });

  it("drops the narrator's line when its file comes too late, freeing the channel", () => {
    const [line] = plays(actionsFor({ type: 'narrator', line: 'glasses' }, never));
    expect(line?.fileWait).toBe(NARRATOR_FILE_WAIT);
    expect(dropsLateFile({ fileWait: line?.fileWait ?? null }, NARRATOR_FILE_WAIT - 1)).toBe(false);
    expect(dropsLateFile({ fileWait: line?.fileWait ?? null }, late)).toBe(true);
  });
});
