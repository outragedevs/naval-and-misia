/**
 * The cues the game plays, by name. Kept apart from `events.ts`, and free of
 * runtime imports, so the build config (`vite.config.ts`) can read
 * `USED_CUES` for its sound check even with Vite's native config loader,
 * which cannot load the game's art data that `events.ts` pulls in.
 */
import type { CatName } from '../game/art';

export const Cue = {
  /** The room's ambience: the quiet morning (closed window), the sunny day (scene 3), the evening (scene 7). */
  ambienceMorning: 'amb-morning',
  ambienceDay: 'amb-day',
  ambienceEvening: 'amb-evening',
  steps: 'cat-steps',
  headbump: 'cat-headbump',
  purr: 'cat-purr',
  purrTwo: 'cat-purr-two',
  yawn: 'cat-yawn',
  jump: 'cat-jump',
  yarn: 'obj-yarn',
  cupFall: 'obj-cup-fall',
  boxTail: 'obj-box-tail',
  door: 'obj-door',
  helenkaSteps: 'hum-steps',
  basketPush: 'obj-basket-push',
  glassesWiggle: 'obj-glasses-wiggle',
  glassesPick: 'obj-glasses-pick',
  glassesOn: 'obj-glasses-on',
  crawl: 'cat-crawl',
  stroke: 'hum-stroke',
  curtains: 'obj-curtains',
  window: 'obj-window',
  gust: 'obj-gust',
  startled: 'cat-startled',
  boxIn: 'obj-box-in',
  boxTremble: 'obj-box-tremble',
  purrDeep: 'cat-purr-deep',
  sunCatch: 'obj-sun-catch',
  bowlDown: 'obj-bowl-down',
  bowlNudge: 'obj-bowl-nudge',
  lick: 'cat-lick',
  eat: 'cat-eat',
  eatTwo: 'cat-eat-two',
  pocket: 'hum-pocket',
  treatDrop: 'obj-treat-drop',
  boxSill: 'obj-box-windowsill',
} as const;

/** Mrs Helenka's hums by mood: no words, only mumbles. */
export const HELENKA_HUM = {
  enter: 'hum-helenka-enter',
  puzzled: 'hum-helenka-puzzled',
  tender: 'hum-helenka-tender',
  delighted: 'hum-helenka-delighted',
  goodnight: 'hum-helenka-goodnight',
} as const;

/**
 * The narrator's lines: the wake-up's (scene 0), the hint for the glasses
 * (scene 2), the hint that a cat hiding in the box is scared (scene 4; the
 * suffix names the cat in the box), the counting of the sharing (scene 6) and
 * the good night (scene 7).
 */
export const NARRATOR = {
  wake: 'n-wake',
  'pick-naval': 'n-pick-naval',
  'pick-misia': 'n-pick-misia',
  glasses: 'n-hint-glasses',
  'scared-naval': 'n-hint-scared-naval',
  'scared-misia': 'n-hint-scared-misia',
  share: 'n-share',
  goodnight: 'n-goodnight',
} as const;

/** Optional invitations to try a toy, outside the story's narration. */
export const INVITATIONS = {
  'yarn-invite': 'n-yarn-invite',
  'chestnut-invite': 'n-chestnut-invite',
  'chestnut-turn': 'n-chestnut-turn',
} as const;

export type Invitation = keyof typeof INVITATIONS;

/** Each cat's voice when tapped: its trills and meows. */
export const CAT_VOICE: Readonly<Record<CatName, readonly string[]>> = {
  naval: ['cat-naval-trill', 'cat-naval-meow'],
  misia: ['cat-misia-trill', 'cat-misia-meow'],
};

/** Every cue the mapping can play; the game loads only these. */
export const USED_CUES: readonly string[] = [
  Cue.ambienceDay,
  ...CAT_VOICE.naval,
  ...CAT_VOICE.misia,
  Cue.steps,
  Cue.headbump,
  Cue.purr,
  Cue.purrTwo,
  Cue.yawn,
  Cue.jump,
  Cue.yarn,
  Cue.cupFall,
  Cue.boxTail,
  Cue.door,
  Cue.helenkaSteps,
  HELENKA_HUM.enter,
  HELENKA_HUM.puzzled,
  HELENKA_HUM.tender,
  HELENKA_HUM.delighted,
  Cue.basketPush,
  Cue.glassesWiggle,
  Cue.glassesPick,
  Cue.glassesOn,
  Cue.crawl,
  NARRATOR.wake,
  NARRATOR['pick-naval'],
  NARRATOR['pick-misia'],
  NARRATOR.glasses,
  Cue.ambienceMorning,
  Cue.stroke,
  Cue.curtains,
  Cue.window,
  Cue.gust,
  Cue.startled,
  Cue.boxIn,
  Cue.boxTremble,
  Cue.purrDeep,
  NARRATOR['scared-naval'],
  NARRATOR['scared-misia'],
  Cue.sunCatch,
  Cue.bowlDown,
  Cue.bowlNudge,
  Cue.lick,
  Cue.eat,
  Cue.eatTwo,
  Cue.pocket,
  Cue.treatDrop,
  NARRATOR.share,
  Cue.ambienceEvening,
  Cue.boxSill,
  HELENKA_HUM.goodnight,
  NARRATOR.goodnight,
  ...Object.values(INVITATIONS),
];
