import { describe, expect, it } from 'vitest';
import {
  CAT_NAMES,
  HELENKA_POSES,
  HELENKA_RIG,
  POSES,
  RIGS,
  ROOM_LAYOUT,
  type CatName,
} from './art';
import {
  helenkaExit,
  helenkaExitLongest,
  helenkaRow,
  helenkaSpot,
  helenkaStage,
  helenkaWalkDuration,
  HELENKA_EXIT_FADE,
  nearHand,
} from './helenka';
import { computeLayout } from './layout';
import {
  EVENING_PLAY_SPOTS,
  GoodNightBeat,
  heldBox,
  nearestSleeper,
  nearToy,
  NightTiming,
  NightWaitMax,
  NO_NIGHT_CLIPS,
  onRug,
  pawPose,
  placeSpot,
  REST_STANCES,
  sillBox,
  SLEEP_SPOTS,
  TOY_TAP_MARGIN,
  toyBox,
  type NightClips,
} from './night';
import { catBodyBox, clearance, otherCat, tooClose, walkArea, walkRoute, type Point } from './play';
import { centre, frontProps, insideRect, overlaps, propRect, sillSpot } from './props';
import { resolvePose, worldMatrices } from './rig';
import { roomProps, visibleArtRect } from './room';
import { EARLIEST_DUSK, latestEnd, NO_TAP_REST, SESSION } from './session';
import { endsInTime } from '../sound/late';
import { planStep, StepEscalation } from './step-walk';
import type { StoryEffect, StoryReport, StoryTap } from './story';
import { windowSpot } from './sun';

const ART = { rig: HELENKA_RIG, poses: HELENKA_POSES };
const ROW = helenkaRow(frontProps(ROOM_LAYOUT));
const AREAS: Readonly<Record<CatName, ReturnType<typeof walkArea>>> = {
  naval: walkArea(ROOM_LAYOUT, 'naval', RIGS.naval),
  misia: walkArea(ROOM_LAYOUT, 'misia', RIGS.misia),
};

const kinds = (effects: readonly StoryEffect[]) => effects.map((effect) => effect.kind);
const soundsOf = (effects: readonly StoryEffect[]) =>
  effects.flatMap((effect) => (effect.kind === 'sound' ? [effect.sound] : []));

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A contact step from rest: where both cats end. */
function stepTo(cat: CatName, from: Point, there: Point, onStep: boolean) {
  const escalation = new StepEscalation(0);
  const stance = REST_STANCES[cat].at;
  let at = from;
  let other = there;
  for (let now = 150; now <= 9_000; now += 150) {
    const plan = planStep(
      at,
      stance,
      AREAS[cat],
      { at: other, area: AREAS[otherCat(cat)], motion: 'resting', onStep },
      'contact',
      undefined,
      escalation.stage(now),
    );
    if (plan.kind === 'walk') {
      at = plan.at;
      if (plan.reposition !== true) {
        return { at, other };
      }
    } else if (plan.kind === 'make-room') {
      other = plan.to;
    } else if (plan.blocked) {
      escalation.blocked(now);
    }
  }
  throw new Error(`${cat} never got to the rug from ${JSON.stringify(from)}`);
}

describe('the rug', () => {
  it('has a lawful place for each cat, and they sleep against each other on it', () => {
    for (const cat of CAT_NAMES) {
      expect(insideRect(AREAS[cat], REST_STANCES[cat].at)).toBe(true);
      expect(onRug(ROOM_LAYOUT, REST_STANCES[cat].at)).toBe(true);
      expect(onRug(ROOM_LAYOUT, SLEEP_SPOTS[cat])).toBe(true);
    }
    expect(tooClose(REST_STANCES.naval.at, REST_STANCES.misia.at)).toBe(false);
    // Nearer than any walk ends; Naval's row in front, so his paw lies on her.
    expect(SLEEP_SPOTS.misia.x - SLEEP_SPOTS.naval.x).toBeLessThan(180);
    expect(SLEEP_SPOTS.naval.y).toBeGreaterThan(SLEEP_SPOTS.misia.y);
  });

  it('is an ellipse, as it is drawn', () => {
    const rug = propRect(ROOM_LAYOUT, 'rug');
    expect(onRug(ROOM_LAYOUT, centre(rug))).toBe(true);
    expect(onRug(ROOM_LAYOUT, { x: rug.x + 4, y: rug.y + 4 })).toBe(false);
    expect(onRug(ROOM_LAYOUT, { x: rug.x - 4, y: rug.y + rug.height / 2 })).toBe(false);
  });

  it('lets either cat walk past the other after waking on the rug', () => {
    expect(tooClose(EVENING_PLAY_SPOTS.naval, EVENING_PLAY_SPOTS.misia)).toBe(false);
    for (const cat of CAT_NAMES) {
      const start = EVENING_PLAY_SPOTS[cat];
      const other = EVENING_PLAY_SPOTS[otherCat(cat)];
      const farSide = { x: cat === 'naval' ? 1_450 : 560, y: 870 };
      expect(onRug(ROOM_LAYOUT, start)).toBe(true);
      expect(walkRoute(start, farSide, [other], AREAS[cat]).reached).toBe(true);
    }
  });

  it('answers a tap beside the cats with the nearer one', () => {
    expect(nearestSleeper({ x: 400, y: 300 })).toBe('naval');
    expect(nearestSleeper({ x: 1_500, y: 300 })).toBe('misia');
  });

  it('is reached from anywhere (60 random places): never a deadlock', () => {
    const next = random(7);
    const somewhere = (cat: CatName): Point => ({
      x: AREAS[cat].x + next() * AREAS[cat].width,
      y: AREAS[cat].y + next() * AREAS[cat].height,
    });
    for (let run = 0; run < 60; run++) {
      const first: CatName = next() < 0.5 ? 'naval' : 'misia';
      const second = otherCat(first);
      const at = { naval: somewhere('naval'), misia: somewhere('misia') };
      if (clearance(at.naval, at.misia) < 1) {
        continue;
      }
      const led = stepTo(first, at[first], at[second], false);
      expect(led.at).toEqual(REST_STANCES[first].at);
      const followed = stepTo(second, led.other, led.at, true);
      expect(followed.at).toEqual(REST_STANCES[second].at);
    }
  });
});

/** One of Naval's poses. */
function pose(name: string) {
  const source = POSES.naval[name];
  if (!source) {
    throw new Error(`no ${name}`);
  }
  return resolvePose(RIGS.naval, source);
}

describe("Naval's paw", () => {
  const poses = {
    sleep: pose('sleep'),
    stand: pose('stand'),
    push: pose('push'),
    reach: pose('reach-under'),
  };
  /** Where the paw's joint is, in art coordinates, with Naval at his sleeping spot. */
  const paw = (t: number): Point => {
    const matrix = worldMatrices(RIGS.naval, pawPose(poses, t))['paw-fl'];
    return {
      x: SLEEP_SPOTS.naval.x - 157 + (matrix?.[4] ?? 0),
      y: SLEEP_SPOTS.naval.y - RIGS.naval.ground + (matrix?.[5] ?? 0),
    };
  };

  it('reaches from behind his head onto Misia, and nothing else of him changes', () => {
    // Her lying body is about 70 units either side of her spot; the paw is 30 long.
    expect(paw(1).x).toBeGreaterThan(SLEEP_SPOTS.misia.x - 90);
    expect(paw(1).x).toBeLessThan(SLEEP_SPOTS.misia.x);
    expect(paw(1).y).toBeLessThan(SLEEP_SPOTS.misia.y);
    expect(paw(1).y).toBeGreaterThan(SLEEP_SPOTS.misia.y - 70);
    expect(paw(0).x).toBeLessThan(paw(1).x - 30);
    const laid = pawPose(poses, 1);
    expect(laid.eyes).toBe('eyes-closed');
    expect(laid.parts['leg-fl']?.visible).toBe(true);
    const others = Object.entries(poses.sleep.parts).filter(
      ([id]) => id !== 'leg-fl' && id !== 'paw-fl',
    );
    expect(laid.parts).toMatchObject(Object.fromEntries(others));
  });
});

describe('the box with two holes', () => {
  it('meets the windowsill exactly at its place as she lowers it', () => {
    const at = placeSpot(ROOM_LAYOUT, ART);
    expect(at.y).toBe(ROW);
    const sill = sillBox(ROOM_LAYOUT);
    // Above the sill in place-high, below it in carry: it passes its place on the way down.
    const high = nearHand(ART, 'place-high');
    const carry = nearHand(ART, 'carry');
    expect(heldBox({ x: at.x - high.x, y: at.y + high.y }).y).toBeLessThan(sill.y - 20);
    expect(heldBox({ x: at.x - carry.x, y: at.y + carry.y }).y).toBeGreaterThan(sill.y + 10);
    for (const hand of [high, carry]) {
      expect(Math.abs(heldBox({ x: at.x - hand.x, y: 0 }).x - sill.x)).toBeLessThan(20);
    }
    // A step from her place by the dresser, her whole drawing on the stage.
    expect(Math.abs(at.x - helenkaSpot(ROOM_LAYOUT, ART).x)).toBeLessThan(60);
    const stage = helenkaStage(ROOM_LAYOUT);
    expect(at.x).toBeGreaterThan(stage.x + 260);
  });

  it('stands as a toy on the dresser, in the safe area, in nobody’s way', () => {
    const toy = toyBox(ROOM_LAYOUT);
    const stage = helenkaStage(ROOM_LAYOUT);
    expect(toy.x).toBeGreaterThan(stage.x);
    expect(toy.x + toy.width).toBeLessThan(stage.x + stage.width);
    const dresser = propRect(ROOM_LAYOUT, 'dresser');
    expect(toy.x).toBeGreaterThan(dresser.x);
    expect(toy.x + toy.width).toBeLessThan(dresser.x + dresser.width);
    expect(overlaps(toy, propRect(ROOM_LAYOUT, 'geranium'))).toBe(false);
    // Clear of the cats wherever they stand, and of the windowsill's touch target.
    for (const cat of CAT_NAMES) {
      const area = AREAS[cat];
      const back = catBodyBox({ x: area.x + area.width, y: area.y }, cat, RIGS[cat]);
      expect(toy.y + toy.height).toBeLessThan(back.y);
    }
    expect(overlaps(toy, sillSpot(ROOM_LAYOUT, {}).target)).toBe(false);
    // It is no furniture to walk round, and covers nothing else that answers.
    expect(roomProps(ROOM_LAYOUT).map(({ name }) => name)).not.toContain('box-two-holes');
    const answering = ['cup', 'cup-fallen', 'yarn', 'box', 'windowsill', 'basket', 'glasses'];
    expect(answering.filter((name) => overlaps(toy, propRect(ROOM_LAYOUT, name)))).toEqual([]);
  });

  it('takes a near miss on the wall, never one on the dresser below it', () => {
    const toy = toyBox(ROOM_LAYOUT);
    const middle = toy.x + toy.width / 2;
    // Above it, left of the pear print.
    const above = toy.x + 20;
    expect(nearToy(ROOM_LAYOUT, { x: above, y: toy.y - TOY_TAP_MARGIN + 1 })).toBe(true);
    expect(nearToy(ROOM_LAYOUT, { x: above, y: toy.y - TOY_TAP_MARGIN - 1 })).toBe(false);
    expect(nearToy(ROOM_LAYOUT, { x: middle, y: toy.y + toy.height + 1 })).toBe(false);
    // Not on the dresser's top, on which it stands, nor on the geranium.
    const dresser = propRect(ROOM_LAYOUT, 'dresser');
    expect(nearToy(ROOM_LAYOUT, { x: toy.x - 5, y: dresser.y + 1 })).toBe(false);
    expect(nearToy(ROOM_LAYOUT, { x: toy.x - 5, y: dresser.y - 5 })).toBe(true);
    const print = propRect(ROOM_LAYOUT, 'pear-print');
    expect(nearToy(ROOM_LAYOUT, { x: print.x + print.width / 2, y: toy.y - 5 })).toBe(false);
    expect(nearToy(ROOM_LAYOUT, { x: print.x - 5, y: toy.y - 5 })).toBe(true);
    const geranium = propRect(ROOM_LAYOUT, 'geranium');
    for (let x = geranium.x; x <= geranium.x + geranium.width; x += 5) {
      expect(nearToy(ROOM_LAYOUT, { x, y: geranium.y + geranium.height / 2 })).toBe(false);
    }
  });
});

const PLACES = {
  window: windowSpot(ROOM_LAYOUT, ART),
  place: placeSpot(ROOM_LAYOUT, ART),
  out: () => ({ x: 1_900, y: ROW }),
};
const CLIPS: NightClips = {
  window: 1_700,
  boxSill: 1_895,
  tender: 4_905,
  hum: 9_825,
  line: 4_140,
  voice: 'idle',
  narration: 'idle',
};

type Answer = 'played' | 'later' | 'locked' | 'unavailable';

/** Plays the beat: every effect with a simple scene's answers after a moment. */
class Player {
  now = 0;
  readonly log: StoryEffect[] = [];
  readonly times: { readonly at: number; readonly effect: StoryEffect }[] = [];
  private due: { readonly at: number; readonly report: StoryReport }[] = [];

  constructor(
    readonly beat: GoodNightBeat,
    private readonly mute: readonly StoryReport['kind'][] = [],
    private readonly line: Answer | (() => Answer) = 'unavailable',
  ) {
    this.take(beat.enter(0));
  }

  private later(ms: number, report: StoryReport): void {
    if (!this.mute.includes(report.kind)) {
      this.due.push({ at: this.now + ms, report });
    }
  }

  report(report: StoryReport): void {
    this.take(this.beat.report(report, this.now));
  }

  tap(tap: StoryTap, at?: Point): StoryEffect[] {
    if (!this.beat.handlesTap(tap)) {
      throw new Error(`nobody takes ${JSON.stringify(tap)}`);
    }
    const effects = this.beat.tap(tap, this.now, at);
    this.take(effects);
    return effects;
  }

  private take(effects: readonly StoryEffect[]): void {
    for (const effect of effects) {
      this.log.push(effect);
      this.times.push({ at: this.now, effect });
      if (effect.kind === 'helenka-walk') {
        this.later(2_000, { kind: 'helenka-arrived' });
      }
      if (effect.kind === 'night-rest') {
        this.later(7_000, { kind: 'cats-asleep' });
      }
      if (effect.kind === 'keepsake-lower') {
        this.later(300, { kind: 'keepsake-stands' });
      }
      if (effect.kind === 'narrator-line') {
        const answer = typeof this.line === 'function' ? this.line() : this.line;
        this.report({ kind: 'line-answer', attempt: effect.attempt, answer });
      }
    }
  }

  run(ms: number): this {
    for (const end = this.now + ms; this.now < end; this.now += 16) {
      for (const { report } of this.due.filter(({ at }) => at <= this.now)) {
        this.report(report);
      }
      this.due = this.due.filter(({ at }) => at > this.now);
      this.take(this.beat.update(this.now));
    }
    return this;
  }

  until(check: (beat: GoodNightBeat) => boolean, budget = 120_000): this {
    const end = this.now + budget;
    while (!check(this.beat)) {
      if (this.now > end) {
        throw new Error(`stuck: ${JSON.stringify(this.beat.progress())}`);
      }
      this.run(16);
    }
    return this;
  }

  when(check: (effect: StoryEffect) => boolean): number {
    const found = this.times.find(({ effect }) => check(effect));
    if (!found) {
      throw new Error('never');
    }
    return found.at;
  }
}

const player = (
  mute: readonly StoryReport['kind'][] = [],
  line: Answer = 'unavailable',
  clips?: NightClips,
) => new Player(new GoodNightBeat(PLACES, clips && (() => clips), undefined, 0), mute, line);
const gone = (beat: GoodNightBeat) => beat.progress().errand === 'gone';
const asleep = (beat: GoodNightBeat) => beat.progress().stage === 'asleep';
const FLOOR: StoryTap = { kind: 'floor', point: { x: 1_400, y: 850 } };
const sound = (name: string) => (effect: StoryEffect) =>
  effect.kind === 'sound' && effect.sound === name;

describe('the good night', () => {
  it('plays to its end with no tap and no sound, in order, and then stays', () => {
    const play = player().until(gone);
    const order = kinds(play.log);
    for (const [before, after] of [
      ['light', 'night-rest'],
      ['light', 'window-close'],
      ['night-rest', 'keepsake-take'],
      ['keepsake-take', 'keepsake-lower'],
      ['keepsake-lower', 'keepsake-remember'],
      ['keepsake-remember', 'narrator-line'],
      ['narrator-line', 'helenka-leave'],
    ] as const) {
      expect(order.indexOf(before)).toBeGreaterThanOrEqual(0);
      expect(order.indexOf(before)).toBeLessThan(order.indexOf(after));
    }
    expect(soundsOf(play.log)).toEqual(['window', 'night-purr', 'box-sill', 'helenka-goodnight']);
    expect(play.when(({ kind }) => kind === 'light')).toBeGreaterThanOrEqual(NightTiming.free);
    // The purring ends as she has gone; nothing more ever comes.
    expect(play.log.slice(-2)).toEqual([
      { kind: 'helenka-leave' },
      { kind: 'sound-end', sound: 'night-purr' },
    ]);
    const { length } = play.log;
    play.run(120_000);
    expect(play.log).toHaveLength(length);
    expect(play.beat.done(play.now)).toBe(false);
    // Over a minute and a half at most, sounds and all.
    expect(play.when(({ kind }) => kind === 'helenka-leave')).toBeLessThan(80_000);
  });

  it('cuts no sound with the next: each stage lasts as long as its clip', () => {
    const play = player([], 'played', CLIPS).until(gone);
    const hum = play.when(sound('helenka-goodnight'));
    const line = play.when(({ kind }) => kind === 'narrator-line');
    const leaves = play.times.findLast(({ effect }) => effect.kind === 'helenka-walk')?.at ?? 0;
    expect(hum - play.when(sound('box-sill'))).toBeGreaterThanOrEqual(CLIPS.boxSill ?? 0);
    expect(line - hum).toBeGreaterThanOrEqual(CLIPS.hum ?? 0);
    expect(leaves - line).toBeGreaterThanOrEqual(CLIPS.line ?? 0);
  });

  it('reserves time for the spoken goodbye ahead of an unusually long hum', () => {
    const lineLength = 4_140;
    const ordinary = player([], 'played', { ...CLIPS, line: lineLength }).until(gone);
    const humAt = ordinary.when(sound('helenka-goodnight'));
    const roomForEither = ordinary.log.find((effect) => effect.kind === 'narrator-line')?.within;
    if (roomForEither === undefined) {
      throw new Error('the finale did not give the goodbye a deadline');
    }
    const humLength = roomForEither + ordinary.when(isLine) - humAt - lineLength / 2;
    const delayed = player([], 'played', { ...CLIPS, hum: humLength, line: lineLength }).until(
      gone,
    );
    const hum = delayed.log.find(sound('helenka-goodnight'));
    expect(hum && 'within' in hum && starts(humLength, hum.within)).toBe(false);
    const line = delayed.log.find((effect) => effect.kind === 'narrator-line');
    expect(line !== undefined && starts(lineLength, line.within)).toBe(true);
  });

  it('never waits longer than its bounds for a sound', () => {
    const endless: NightClips = {
      window: 99_000,
      boxSill: 99_000,
      tender: 4_905,
      hum: 99_000,
      line: 99_000,
      voice: 'idle',
      narration: 'idle',
    };
    const play = player([], 'played', endless).until(gone);
    const bounds = Object.values(NightWaitMax).reduce((sum, ms) => sum + ms, 0);
    expect(play.now).toBeLessThan(80_000 + bounds);
  });

  it('says good night only after her hum has ended, also one that started late', () => {
    // Her hum's file only plays 800 ms late (decoding, or audio unlocked then), for 9.8 s.
    let asked = Infinity;
    const play = withVoice((clock) => voiceOf(clock, () => asked, 800, 9_825));
    play.until((beat) => beat.progress().errand === 'humming');
    asked = play.when(sound('helenka-goodnight'));
    play.until(gone);
    const line = play.when(({ kind }) => kind === 'narrator-line');
    expect(line - asked).toBeGreaterThanOrEqual(800 + 9_825);
    expect(line - asked).toBeLessThan(800 + 9_825 + 200);
    expect(kinds(play.log)).not.toContain('voice-drop');
  });

  it('hums its good night only after a tender hum still decoding when the box lands', () => {
    let tapped = Infinity;
    const play = withVoice((clock) => voiceOf(clock, () => tapped, 1_500, 4_905));
    play.until((beat) => beat.progress().errand === 'placing');
    play.tap({ kind: 'helenka' });
    tapped = play.now;
    play.until(gone);
    expect(play.when(sound('helenka-goodnight')) - tapped).toBeGreaterThanOrEqual(1_500 + 4_905);
    expect(kinds(play.log)).not.toContain('voice-drop');
  });

  it('goes on within its bound when her hum stands still (audio suspended), dropping it', () => {
    let asked = Infinity;
    // Heard for a second, then its clock stands still for good.
    const play = withVoice((clock) => () => {
      const since = clock.now - asked;
      if (since < 0) {
        return 'idle';
      }
      return since < 1_000 ? 'playing' : 'stuck';
    });
    play.until((beat) => beat.progress().errand === 'humming');
    asked = play.when(sound('helenka-goodnight'));
    play.until(gone);
    const dropped = play.when(({ kind }) => kind === 'voice-drop');
    const line = play.when(({ kind }) => kind === 'narrator-line');
    expect(line).toBeGreaterThanOrEqual(dropped);
    expect(line - dropped).toBeLessThan(200);
    // Heard a second, then standing still for the bound of a stuck voice.
    expect(dropped - asked).toBeGreaterThanOrEqual(1_000 + NightWaitMax.voice - 100);
    expect(dropped - asked).toBeLessThan(1_000 + NightWaitMax.voice + 200);
  });

  it('lets her leave only once the narrator has really finished, or drops a stalled line', () => {
    // The line is heard 7 s, longer than its own wait (4.2 s without a known length).
    let asked = Infinity;
    const long = withVoice((clock) => voiceOf(clock, () => asked, 0, 7_000), 'narration', 'played');
    long.until((beat) => beat.progress().errand === 'saying');
    asked = long.when(isLine);
    long.until(gone);
    expect(leaves(long) - asked).toBeGreaterThanOrEqual(7_000);
    expect(kinds(long.log)).not.toContain('voice-drop');
    // Heard a moment, then it stands still for good: dropped after the bound, and she goes.
    let begun = Infinity;
    const stalled = withVoice(
      (clock) => () => {
        const since = clock.now - begun;
        if (since < 0) {
          return 'idle';
        }
        return since < 1_000 ? 'playing' : 'stuck';
      },
      'narration',
      'played',
    );
    stalled.until((beat) => beat.progress().errand === 'saying');
    begun = stalled.when(isLine);
    stalled.until(gone);
    expect(stalled.log).toContainEqual({ kind: 'voice-drop', voice: 'narrator' });
    expect(leaves(stalled) - begun).toBeLessThan(
      NightTiming.line + NightTiming.leave + NightWaitMax.voice + 200,
    );
  });

  it('answers a tap on her with a nod only while a hum of hers is heard or on its way', () => {
    let voice: NightClips['voice'] = 'idle';
    const play = withVoice(() => () => voice);
    play.until(asleep);
    expect(kinds(play.tap({ kind: 'helenka' }))).toEqual(['sound', 'helenka-nod']);
    for (const busy of ['playing', 'waiting', 'stuck'] as const) {
      voice = busy;
      expect(kinds(play.tap({ kind: 'helenka' }))).toEqual(['helenka-nod']);
    }
    voice = 'idle';
    expect(kinds(play.tap({ kind: 'helenka' }))).toEqual(['sound', 'helenka-nod']);
  });

  it('drops a hum that never comes after its bound and goes on; one heard is never talked over', () => {
    // Its file never arrives: the hum is dropped, the line comes without it.
    let asked = Infinity;
    const never = withVoice((clock) => voiceOf(clock, () => asked, Infinity, 0));
    never.until((beat) => beat.progress().errand === 'humming');
    asked = never.when(sound('helenka-goodnight'));
    never.until(gone);
    const dropped = never.when(({ kind }) => kind === 'voice-drop');
    const line = never.when(({ kind }) => kind === 'narrator-line');
    const request = never.log.find(sound('helenka-goodnight'));
    const timeForHum = request && 'within' in request ? (request.within ?? Infinity) : Infinity;
    const wait = Math.min(NightTiming.hum + NightWaitMax.voice, timeForHum);
    expect(dropped).toBe(line);
    expect(line - asked).toBeGreaterThanOrEqual(wait);
    expect(line - asked).toBeLessThan(wait + 200);
    // A hum heard longer than her own time, but one that fits: waited for to its end.
    let begun = Infinity;
    const long = withVoice((clock) => voiceOf(clock, () => begun, 0, 9_000));
    long.until((beat) => beat.progress().errand === 'humming');
    begun = long.when(sound('helenka-goodnight'));
    long.until(gone);
    expect(long.when(({ kind }) => kind === 'narrator-line') - begun).toBeGreaterThanOrEqual(9_000);
    expect(kinds(long.log)).not.toContain('voice-drop');
    // No sound at all: her own short wait.
    const silent = player().until(gone);
    const gap =
      silent.when(({ kind }) => kind === 'narrator-line') - silent.when(sound('helenka-goodnight'));
    expect(gap).toBeGreaterThanOrEqual(NightTiming.hum);
    expect(gap).toBeLessThan(NightTiming.hum + 100);
  });

  it('never starts a voice too long to end in time, and the finale still ends in time', () => {
    for (const whose of ['voice', 'narration'] as const) {
      // A clip of 30 s: the sound engine starts a voice only if it ends within its `within`.
      const LONG = 30_000;
      let begun = Infinity;
      let fits = true;
      const play = withVoice(
        (clock) => {
          const hears = voiceOf(clock, () => begun, 0, LONG);
          return () => (fits ? hears() : 'idle');
        },
        whose,
        'played',
      );
      const asks = (effect: StoryEffect): boolean =>
        whose === 'voice' ? sound('helenka-goodnight')(effect) : isLine(effect);
      play.until((beat) => beat.progress().errand === (whose === 'voice' ? 'humming' : 'saying'));
      const ask = play.log.find(asks);
      const within = ask && 'within' in ask ? (ask.within ?? Infinity) : Infinity;
      begun = play.when(asks);
      fits = within >= LONG;
      expect(fits).toBe(false);
      play.until(gone);
      const evening = play.when(({ kind }) => kind === 'light');
      expect(play.now - evening).toBeLessThanOrEqual(NO_TAP_REST.evening);
    }
  });

  it("adds up a voice's stalls: many short ones never hold the finale past its 50 s", () => {
    for (const whose of ['voice', 'narration'] as const) {
      let begun = Infinity;
      // Heard 1 s, then standing still 4 s, again and again: never over by itself.
      const play: Player = withVoice(
        (clock) => () => {
          const since = clock.now - begun;
          if (since < 0 || play.log.some(({ kind }) => kind === 'voice-drop')) {
            return 'idle';
          }
          return since % 5_000 < 1_000 ? 'playing' : 'stuck';
        },
        whose,
        'played',
      );
      const asks = (effect: StoryEffect): boolean =>
        whose === 'voice' ? sound('helenka-goodnight')(effect) : isLine(effect);
      play.until((beat) => beat.progress().errand === (whose === 'voice' ? 'humming' : 'saying'));
      begun = play.when(asks);
      play.until(gone);
      expect(play.log.some(({ kind }) => kind === 'voice-drop')).toBe(true);
      // Dropped while standing still in its second stall: 1 s + 4 s + 1 s + 1 s.
      const dropped = play.when(({ kind }) => kind === 'voice-drop');
      expect(dropped - begun).toBeLessThanOrEqual(7_000 + 100);
      const evening = play.when(({ kind }) => kind === 'light');
      expect(play.now - evening).toBeLessThanOrEqual(NO_TAP_REST.evening);
    }
  });

  it("counts her pause before she goes from the line's observed end, also when it ran long", () => {
    let begun = Infinity;
    const play = withVoice((clock) => voiceOf(clock, () => begun, 0, 7_000), 'narration', 'played');
    play.until((beat) => beat.progress().errand === 'saying');
    begun = play.when(isLine);
    play.until(gone);
    // Estimated at NightTiming.line (4.2 s), heard for 7 s: the pause comes after.
    const after = leaves(play) - (begun + 7_000);
    expect(after).toBeGreaterThanOrEqual(NightTiming.leave);
    expect(after).toBeLessThan(NightTiming.leave + 300);
  });

  it('drops a line that cannot come, at once or after its wait, and goes on', () => {
    for (const answer of ['locked', 'unavailable', 'later'] as const) {
      const play = player([], answer).until(gone);
      const line = play.when(({ kind }) => kind === 'narrator-line');
      const leaves = play.times.findLast(({ effect }) => effect.kind === 'helenka-walk')?.at ?? 0;
      const most = answer === 'later' ? NightTiming.lineGiveUp : 0;
      expect(leaves - line).toBeLessThanOrEqual(most + NightTiming.leave + 600);
      // A line still on its way is dropped, never said late.
      expect(play.log.some(({ kind }) => kind === 'hint-cancel')).toBe(answer === 'later');
    }
  });

  it('brings the rest on sooner with a tap on a cat or the rug, only in the evening light', () => {
    for (const tap of [{ kind: 'rug' }, { kind: 'cat', cat: 'misia' }] as const) {
      const play = player();
      expect(play.beat.handlesTap(tap)).toBe(false);
      play.until((beat) => beat.progress().stage === 'dusk');
      const effects = kinds(play.tap(tap));
      expect(effects).toEqual([tap.kind === 'rug' ? 'child-voice' : 'cat-heard', 'night-rest']);
      // From here on free play's answers: nothing more to bring on.
      expect(play.beat.handlesTap(tap)).toBe(false);
      play.until(gone);
      expect(kinds(play.log).filter((kind) => kind === 'night-rest')).toHaveLength(1);
    }
  });

  it('leaves the toys and the floor to free play until the cats sleep', () => {
    const play = player();
    for (const stage of ['free', 'dusk', 'resting'] as const) {
      play.until((beat) => beat.progress().stage === stage);
      expect(play.beat.handlesTap(FLOOR)).toBe(false);
      expect(play.beat.handlesTap({ kind: 'prop', prop: 'yarn', point: { x: 1, y: 1 } })).toBe(
        false,
      );
      expect(play.beat.handlesTap({ kind: 'toy' })).toBe(false);
    }
  });

  it('answers taps while they sleep, and wakes for play only once she has gone', () => {
    const play = player().until(asleep);
    expect(play.tap({ kind: 'cat', cat: 'misia' })).toEqual([{ kind: 'cat-sleepy', cat: 'misia' }]);
    for (const stage of [asleep, gone]) {
      play.until(stage);
      expect(play.tap(FLOOR, { x: 1_400, y: 850 })).toEqual([{ kind: 'cat-stir', cat: 'misia' }]);
      expect(play.tap(FLOOR)).toEqual([{ kind: 'cat-stir', cat: 'misia' }]);
      for (const tap of [
        { kind: 'prop', prop: 'box', point: { x: 420, y: 600 } },
        { kind: 'box' },
        { kind: 'dresser' },
        { kind: 'toy' },
        { kind: 'none' },
        { kind: 'rug' },
      ] as const) {
        expect(play.tap(tap, { x: 420, y: 600 })).toEqual([{ kind: 'cat-stir', cat: 'naval' }]);
      }
      // The bowl and the patch take no tap from the cats in front of them.
      expect(play.beat.handlesTap({ kind: 'bowl' })).toBe(false);
      expect(play.beat.handlesTap({ kind: 'sun-patch' })).toBe(false);
      expect(play.beat.done(play.now)).toBe(false);
    }
    expect(play.tap({ kind: 'cat', cat: 'misia' })).toEqual([{ kind: 'night-wake', cat: 'misia' }]);
    expect(play.beat.done(play.now)).toBe(true);
    expect(play.beat.handlesTap(FLOOR)).toBe(false);
    expect(play.beat.handlesTap({ kind: 'cat', cat: 'naval' })).toBe(false);
  });

  it('answers a tap on Mrs Helenka with her hum, but never cuts her good night', () => {
    const play = player([], 'unavailable', CLIPS).until(asleep);
    play.until((beat) => beat.progress().errand === 'placing');
    expect(kinds(play.tap({ kind: 'helenka' }))).toEqual(['sound', 'helenka-nod']);
    const tapped = play.now;
    play.until((beat) => beat.progress().errand === 'setting');
    expect(kinds(play.tap({ kind: 'helenka' }))).toEqual(['helenka-nod']);
    play.until((beat) => beat.progress().errand === 'humming');
    // The tender hum has been heard out first.
    expect(play.now - tapped).toBeGreaterThanOrEqual(CLIPS.tender ?? 0);
    expect(kinds(play.tap({ kind: 'helenka' }))).toEqual(['helenka-nod']);
    play.until(gone);
  });

  it('goes on with Mrs Helenka only once what she did last has been seen through', () => {
    let settled = true;
    const play = new Player(new GoodNightBeat(PLACES, undefined, () => settled, 0));
    for (const errand of ['reaching', 'closing', 'fetching', 'holding', 'lifting', 'straighten']) {
      play.until((beat) => beat.progress().errand === errand);
      settled = false;
      play.run(20_000);
      expect(play.beat.progress().errand).toBe(errand);
      settled = true;
    }
    play.until(gone);
    expect(kinds(play.log).filter((kind) => kind === 'keepsake-remember')).toHaveLength(1);
  });

  it('says good night when sound comes in time, also late, and never once she leaves', () => {
    // Locked until her hum: heard. Locked still at the line: dropped, whatever comes later.
    for (const inTime of [true, false]) {
      let answer: Answer = 'locked';
      const play = new Player(new GoodNightBeat(PLACES, undefined, undefined, 0), [], () => answer);
      play.until((beat) => beat.progress().errand === (inTime ? 'humming' : 'saying'));
      answer = 'played';
      play.until(gone).run(60_000);
      const lines = play.times.filter(({ effect }) => effect.kind === 'narrator-line');
      expect(lines).toHaveLength(1);
      const leaves = play.times.findLast(({ effect }) => effect.kind === 'helenka-walk')?.at ?? 0;
      const wait = NightTiming.leave + (inTime ? NightTiming.line : 0);
      expect(leaves - (lines[0]?.at ?? 0)).toBeGreaterThanOrEqual(wait);
      expect(leaves - (lines[0]?.at ?? 0)).toBeLessThan(wait + 100);
    }
  });

  it('puts the box on the windowsill even if the scene never tells that it stands', () => {
    const play = player(['keepsake-stands']).until(gone);
    expect(kinds(play.log)).toContain('keepsake-set');
    expect(kinds(play.log).filter((kind) => kind === 'keepsake-remember')).toHaveLength(1);
  });

  it('waits for the cats with the box, but no longer than its bound after they were sent to the rug', () => {
    const play = player(['cats-asleep']);
    play.until((beat) => beat.progress().stage === 'resting');
    const sent = play.now;
    play.until((beat) => beat.progress().errand === 'fetching');
    expect(play.now - sent).toBeGreaterThanOrEqual(NightWaitMax.asleep);
    expect(play.now - sent).toBeLessThanOrEqual(NightWaitMax.asleep + NightTiming.purring + 100);
    expect(play.beat.progress().stage).toBe('resting');
    // When they fall asleep later, the purr starts; nothing waits on it.
    play.report({ kind: 'cats-asleep' });
    play.until(gone);
    // And for her, when the cats sleep first.
    const early = player(['helenka-arrived']);
    early.until(asleep).run(20_000);
    expect(early.beat.progress().errand).toBe('to-window');
  });

  it('starts no sound of scene 7 after its own end: no purr once she has left', () => {
    // The cats settle only after she has gone (she fetched the box all the same).
    const play = player(['cats-asleep']).until(gone);
    const ended = play.log.findIndex(
      (effect) => effect.kind === 'sound-end' && effect.sound === 'night-purr',
    );
    expect(ended).toBeGreaterThanOrEqual(0);
    play.report({ kind: 'cats-asleep' });
    play.run(5_000);
    expect(play.beat.progress().stage).toBe('asleep');
    expect(play.log.slice(ended).some(sound('night-purr'))).toBe(false);
    // Asleep before she leaves: the purr starts, and ends as she goes.
    const usual = player().until(gone);
    const purr = usual.log.findIndex(sound('night-purr'));
    expect(purr).toBeGreaterThanOrEqual(0);
    expect(purr).toBeLessThan(
      usual.log.findIndex((effect) => effect.kind === 'sound-end' && effect.sound === 'night-purr'),
    );
  });

  it('starts afresh when the room is restarted', () => {
    const play = player().until(gone);
    expect(play.beat.enter(0)).toEqual([]);
    expect(play.beat.progress()).toEqual({ stage: 'free', errand: 'home' });
    expect(play.beat.update(NightTiming.free - 1)).toEqual([]);
  });

  it('lets the evening come no earlier than the session budget allows, nor later', () => {
    // Reached early in the session: the free play lasts until the earliest dusk.
    expect(dusk(new GoodNightBeat(PLACES), 100_000)).toBe(EARLIEST_DUSK);
    // Reached late: after its quiet time, as always.
    expect(dusk(new GoodNightBeat(PLACES), 400_000)).toBe(400_000 + NightTiming.free);
    // Playing all the time: until the no-tap rest of scene 7 would no longer fit.
    expect(dusk(new GoodNightBeat(PLACES), 400_000, true)).toBe(latestEnd(NO_TAP_REST.evening));
  });
});

/** When the evening comes in scene 7 entered at `from`, the child playing all the time or not. */
function dusk(beat: GoodNightBeat, from: number, play = false): number {
  beat.enter(from);
  for (let now = from; now <= SESSION.upper; now += 100) {
    if (play) {
      beat.notice('yarn', now);
    }
    if (beat.update(now).some((effect) => effect.kind === 'light')) {
      return now;
    }
  }
  return Infinity;
}

/**
 * A voice of hers as the sound engine tells it, on the player's clock: on
 * its way for `late` ms from when `from()` says, then heard for `long` ms.
 */
function voiceOf(
  clock: { readonly now: number },
  from: () => number,
  late: number,
  long: number,
): () => NightClips['voice'] {
  return () => {
    const since = clock.now - from();
    if (since < 0) {
      return 'idle';
    }
    if (since < late) {
      return 'waiting';
    }
    return since < late + long ? 'playing' : 'idle';
  };
}

/** A player whose beat hears its voice from `voice`, made with the player's clock. */
const isLine = ({ kind }: StoryEffect): boolean => kind === 'narrator-line';
const leaves = (play: Player): number =>
  play.times.findLast(({ effect }) => effect.kind === 'helenka-walk')?.at ?? 0;

function withVoice(
  voice: (clock: { readonly now: number }) => () => NightClips['voice'],
  whose: 'voice' | 'narration' = 'voice',
  line: Answer = 'unavailable',
): Player {
  const clock = { now: 0 };
  const hears = voice(clock);
  const play = new Player(
    new GoodNightBeat(
      PLACES,
      () => {
        clock.now = play.now;
        return { ...NO_NIGHT_CLIPS(), [whose]: hears() };
      },
      undefined,
      0,
    ),
    [],
    line,
  );
  return play;
}

/** The part of the room a screen of `width` × `height` CSS pixels shows (art units). */
function viewOf(width: number, height: number) {
  return visibleArtRect(ROOM_LAYOUT, computeLayout({ width, height, devicePixelRatio: 1 }).world);
}

/** The sound engine's rule: a voice starts now only if it ends within `within` (ms). */
function starts(length: number, within: number | undefined): boolean {
  return endsInTime({
    due: 0,
    now: 0,
    delay: 0,
    heard: length / 1_000,
    longest: (within ?? Infinity) / 1_000,
  });
}

/** The clip lengths and the room of one finale, in ms (Infinity: never). */
interface FinaleRoom {
  readonly width: number;
  readonly height: number;
  readonly window: number;
  readonly boxSill: number;
  readonly hum: number;
  readonly line: number;
  /** How long the cats take to fall asleep once sent to the rug. */
  readonly asleep: number;
}

/**
 * Plays scene 7 from the evening on, with her real walking times (her exit
 * to helenkaExit on this screen, with its fade) and voices that the sound
 * engine starts only when they end within their `within` (endsInTime), and
 * returns when she has gone, in play time.
 */
function finale(room: FinaleRoom, from: number): number {
  const view = viewOf(room.width, room.height);
  const places = {
    window: windowSpot(ROOM_LAYOUT, ART),
    place: placeSpot(ROOM_LAYOUT, ART),
    out: () => helenkaExit(ROOM_LAYOUT, view).at,
    exitLongest: helenkaExitLongest(ROOM_LAYOUT, placeSpot(ROOM_LAYOUT, ART)),
  };
  let now = from;
  const voices = { voice: [Infinity, -Infinity], narration: [Infinity, -Infinity] };
  const state = (whose: 'voice' | 'narration') => {
    const [start = Infinity, end = -Infinity] = voices[whose];
    return now >= start && now < end ? 'playing' : 'idle';
  };
  const beat = new GoodNightBeat(
    places,
    () => ({
      window: room.window,
      boxSill: room.boxSill,
      tender: undefined,
      hum: room.hum,
      line: room.line,
      voice: state('voice'),
      narration: state('narration'),
    }),
    undefined,
    0,
  );
  let at = helenkaSpot(ROOM_LAYOUT, ART);
  const due: { at: number; report: StoryReport }[] = [];
  const take = (effects: readonly StoryEffect[]): boolean => {
    for (const effect of effects) {
      if (effect.kind === 'helenka-walk') {
        const exit = effect.exit === true ? helenkaExit(ROOM_LAYOUT, view) : undefined;
        const to = exit?.at ?? effect.to;
        const walk = helenkaWalkDuration(at, to) + (exit?.fade === true ? HELENKA_EXIT_FADE : 0);
        at = to;
        due.push({ at: now + walk, report: { kind: 'helenka-arrived' } });
      } else if (effect.kind === 'night-rest' && Number.isFinite(room.asleep)) {
        due.push({ at: now + room.asleep, report: { kind: 'cats-asleep' } });
      } else if (effect.kind === 'keepsake-lower') {
        due.push({ at: now + 500, report: { kind: 'keepsake-stands' } });
      } else if (effect.kind === 'sound' && effect.sound === 'helenka-goodnight') {
        if (starts(room.hum, effect.within)) {
          voices.voice = [now, now + room.hum];
        }
      } else if (effect.kind === 'narrator-line') {
        const fits = starts(room.line, effect.within);
        if (fits && !effect.final && !Number.isFinite(voices.narration[0] ?? Infinity)) {
          voices.narration = [now, now + room.line];
        }
        due.push({
          at: now,
          report: {
            kind: 'line-answer',
            attempt: effect.attempt,
            answer: fits ? 'played' : 'unavailable',
          },
        });
      } else if (effect.kind === 'helenka-leave') {
        return true;
      }
    }
    return false;
  };
  take(beat.enter(now));
  for (; now <= from + 600_000; now += 16) {
    const ready = due.filter((each) => each.at <= now);
    for (const each of ready) {
      due.splice(due.indexOf(each), 1);
      if (take(beat.report(each.report, now))) {
        return now;
      }
    }
    if (take(beat.update(now))) {
      return now;
    }
  }
  return Infinity;
}

describe('the finale within the session budget', () => {
  it('her exit takes the same time at most on a phone and on a very wide screen', () => {
    const place = placeSpot(ROOM_LAYOUT, ART);
    const longest = helenkaExitLongest(ROOM_LAYOUT, place);
    for (const [width, height] of [
      [375, 812],
      [812, 375],
      [3840, 375],
      [3840, 2160],
    ] as const) {
      const exit = helenkaExit(ROOM_LAYOUT, viewOf(width, height));
      const walk = helenkaWalkDuration(place, exit.at) + (exit.fade ? HELENKA_EXIT_FADE : 0);
      expect(walk).toBeLessThanOrEqual(longest);
      // Out of sight past the view's edge, or fading past the room art's.
      const view = viewOf(width, height);
      expect(exit.fade || exit.at.x >= view.x + view.width).toBe(true);
    }
    expect(helenkaExit(ROOM_LAYOUT, viewOf(3840, 375)).fade).toBe(true);
    expect(helenkaExit(ROOM_LAYOUT, viewOf(375, 812)).fade).toBe(false);
  });

  it('ends by 9:45 from the evening at the latest gate, on every screen and with any clip lengths', () => {
    const next = random(11);
    const length = () => (next() < 0.2 ? 60_000 : next() * 20_000);
    const gate = latestEnd(NO_TAP_REST.evening);
    const screens = [
      [375, 812],
      [812, 375],
      [1280, 800],
      [3840, 375],
      [3840, 2160],
    ] as const;
    const over: string[] = [];
    for (let i = 0; i < 300; i += 1) {
      const [width, height] = screens[i % screens.length] ?? [1280, 800];
      const room: FinaleRoom = {
        width,
        height,
        window: length(),
        boxSill: length(),
        hum: length(),
        line: length(),
        asleep: next() < 0.2 ? Infinity : next() * 20_000,
      };
      // Entered so that the evening comes exactly at the latest gate.
      const end = finale(room, gate - NightTiming.free);
      if (!(end <= SESSION.upper)) {
        over.push(`${JSON.stringify(room)} ends at ${end}`);
      }
    }
    expect(over).toEqual([]);
  });
});
