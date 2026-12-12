/**
 * The story of a session as ordered beats (docs/scenario-preview-1.md). Pure
 * rules, no Phaser: a beat says what should happen as plain effects, the room
 * scene carries them out and reports back. Free play goes on underneath every
 * beat; a beat only adds to it, and takes a tap only when it is meant for the
 * beat itself (a tap on Mrs Helenka).
 *
 * To add a scene, write a {@link Beat} and append it to the list the room
 * passes to {@link Story}. Pacing is invisible: no timer, score or progress is
 * ever shown (design principles 2 and 5).
 */
import type { HelenkaPose } from './helenka';
import type { LineAsker } from './lines';
import type { CatName } from './art';
import type { Rect } from './layout';
import type { RoomLight } from './room';
import { NO_TAP_REST, pastGate } from './session';
import {
  canHeadbump,
  floorWalkTarget,
  offFloor,
  otherCat,
  type CatMotion,
  type Point,
  type TapAction,
  type TapResult,
} from './play';

/** Things the child does in free play that count towards the story's pacing. */
export type Interaction = 'yarn' | 'cup' | 'box' | 'sill' | 'shelf' | 'headbump';

/**
 * The countable thing a tap went to, by what the finger hit, whatever the tap
 * then does (a reaction, a kept tap, a busy prop, a walk or nothing). The
 * scene feeds the counter from exactly two places: this, for every tap, as a
 * busy notice that keeps the thing's run going, and the end of the real
 * interaction (the yarn rolls, the cup falls or rolls, the box wobbles, a cat
 * lands on the sill, the cats bump heads) as a real notice.
 *
 * - The yarn, the cup and the box are themselves; the windowsill (the window
 *   part included, which targets it) is `sill`.
 * - A cat sitting on the sill, hit on its own drawing, is `sill` too: for the
 *   child it is the same place, so tapping the cat up there keeps the sill
 *   run alive. A cat sitting in the cardboard box is likewise `box`.
 * - The cat that is not the active one, on the floor, is the target of a head
 *   bump: `headbump`.
 * - A floor tap is no thing by what it hit, but where the hit target alone
 *   does not say it, the planned action does: a floor tap that walks a cat to
 *   where it will greet the other one with a head bump (now, after a jump
 *   down, or once its turn comes) is `headbump`.
 * - The active cat on the floor, Mrs Helenka, any other floor tap and nothing
 *   are no countable thing.
 *
 * `active` is the active cat before the tap; `cats` and `areas` as for
 * `planTap`, which planned `action` from this tap.
 */
export function tappedThing(
  tap: TapResult,
  active: CatName,
  cats: Readonly<Record<CatName, CatMotion>>,
  action: TapAction,
  areas: Readonly<Record<CatName, Rect>>,
): Interaction | undefined {
  switch (tap.kind) {
    case 'prop':
      switch (tap.prop) {
        case 'yarn':
          return 'yarn';
        case 'cup':
          return 'cup';
        case 'box':
          return 'box';
        case 'shelf':
          return 'shelf';
        case 'windowsill':
          return 'sill';
      }
      return unreachable(tap.prop);
    case 'cat':
      if (cats[tap.cat].onSill === true) {
        return 'sill';
      }
      if (cats[tap.cat].onBox === true || cats[tap.cat].elevated === 'box-top') {
        return 'box';
      }
      if (cats[tap.cat].elevated === 'shelf') {
        return 'shelf';
      }
      return tap.cat === otherCat(active) ? 'headbump' : undefined;
    case 'floor':
      return endsInHeadbump(action, cats, areas) ? 'headbump' : undefined;
    case 'helenka':
    case 'toy':
    case 'none':
      return undefined;
  }
  return unreachable(tap);
}

/**
 * Whether a planned action walks its cat to a spot next to the other cat on
 * the floor, where the walk ends in a head bump (see `canHeadbump`). The spot
 * is the one the walk will use ({@link floorWalkTarget}, as planTap): the
 * walk's own target, or for a tap that walks later, its target from where
 * the cat will start (where its motion ends; after a jump down, where it
 * lands).
 */
function endsInHeadbump(
  action: TapAction,
  cats: Readonly<Record<CatName, CatMotion>>,
  areas: Readonly<Record<CatName, Rect>>,
): boolean {
  const greets = (cat: CatName, end: Point | undefined): boolean => {
    const other = cats[otherCat(cat)];
    return end !== undefined && !offFloor(other) && canHeadbump(end, other.destination);
  };
  const later = (cat: CatName, point: Point, from: Point): Point | undefined =>
    floorWalkTarget(point, cat, from, cats, areas);
  switch (action.kind) {
    case 'walk':
      return greets(action.cat, action.target);
    case 'wait':
      return (
        action.tap.kind === 'floor' &&
        greets(action.cat, later(action.cat, action.tap.point, cats[action.cat].destination))
      );
    case 'descend':
      return (
        action.after.kind === 'floor' &&
        greets(action.cat, later(action.cat, action.after.point, action.landing))
      );
    case 'react':
    case 'climb':
    case 'box-enter':
    case 'perch-jump':
    case 'prop':
    case 'none':
      return false;
  }
  return unreachable(action);
}

/** A type error when a switch above misses a case. */
function unreachable(value: never): never {
  throw new Error(`unexpected ${JSON.stringify(value)}`);
}

/** What the scene reports back about the effects it carried out. */
export type StoryReport =
  | { readonly kind: 'helenka-arrived' }
  /** A touch during the initial free play, including touches on quiet parts of the room. */
  | { readonly kind: 'free-play-touch' }
  /** The child asked both cats to walk through the doorway. */
  | { readonly kind: 'door-request'; readonly cat: CatName }
  /** The doorway request has ended, at the crossing or after a newer movement tap. */
  | { readonly kind: 'door-request-ended' }
  /** The other cat has turned its attention to the yarn. */
  | { readonly kind: 'yarn-look-shown' }
  /** Naval has pushed the basket aside: the whole glasses lie in view. */
  | { readonly kind: 'basket-pushed' }
  /** Misia has brought the glasses to Mrs Helenka. */
  | { readonly kind: 'glasses-delivered' }
  /**
   * The glasses are in Mrs Helenka's hand and Misia has stepped clear of
   * them: nothing covers them any more.
   */
  | { readonly kind: 'glasses-clear' }
  /**
   * A hint asked for with `hint` was really shown (the scene could not show
   * it at once when, say, the cat to give it was busy).
   */
  | { readonly kind: 'hint-shown'; readonly hint: StoryHint; readonly attempt: number }
  /** A timed spoken hint could not be heard and the round continues. */
  | { readonly kind: 'hint-skipped'; readonly attempt: number }
  /**
   * The last ask of a hint attempt (a `hint` with `final`) found it
   * still not shown: the scene answers at once, so the attempt is given up
   * with nothing able to start in between.
   */
  | { readonly kind: 'hint-given-up'; readonly attempt: number }
  /**
   * How an ask for a narrator's line went (a `narrator-line` effect), as the
   * sound module answered it: `played` once its voice has started, `later`
   * while it waits (its file on the way, another line playing), `locked`
   * while audio waits for the first tap (it will start), `pending` while the
   * audio index is still on its way after a short wait (it may yet arrive),
   * and `unavailable` when it cannot be heard in this game at all (no audio
   * export, no Web Audio, no index, no such cue).
   */
  | {
      readonly kind: 'line-answer';
      readonly attempt: number;
      readonly answer: 'played' | 'later' | 'locked' | 'pending' | 'unavailable';
    }
  /** The child's cat is another one now (a tap on the other cat). */
  | { readonly kind: 'active-cat'; readonly cat: CatName }
  /** A sleeping cat really began its answer (a `cat-answer` effect, scene 0). */
  | { readonly kind: 'cat-answered'; readonly cat: CatName }
  /**
   * Scene 3: the gust startled the companion (the cat the child does not
   * play at that moment), which now runs to hide in the box: fixed from here.
   */
  | { readonly kind: 'companion-hiding'; readonly cat: CatName }
  /** Scene 3: the companion sits in the box, ears and eyes showing. */
  | { readonly kind: 'companion-hidden' }
  /** Scene 4: the comforting is over (head bump, both happy); free play goes on. */
  | { readonly kind: 'comforted' }
  /** Scene 5: the patch lies still where it was sent (`patch-glide`). */
  | { readonly kind: 'patch-settled' }
  /** Scene 5: a cat's pounce has landed on the patch, this very moment. */
  | { readonly kind: 'patch-caught' }
  /** Scene 5: both cats have run (or could not): the chase is over. */
  | { readonly kind: 'chase-over' }
  /**
   * Scene 6: the companion (the cat the child does not play at that moment)
   * is called to its seat: fixed from here until the scene is over.
   */
  | { readonly kind: 'companion-seated'; readonly cat: CatName }
  /** Scene 6: both cats are at their places. */
  | { readonly kind: 'gathered' }
  /** Scene 6: the child's cat has taken a treat; `left`: the treats left in the bowl. */
  | { readonly kind: 'treat-eaten'; readonly left: number }
  /** Scene 6: the child's cat has finished its bite (or could not take one). */
  | { readonly kind: 'bite-over' }
  /** Scene 6: the cats have bumped noses and begin to eat together; `treats`: how many are left. */
  | { readonly kind: 'eating'; readonly treats: number }
  /** Scene 6: the bowl is empty, both cats are happy. */
  | { readonly kind: 'shared' }
  /** Scene 6: the companion has eaten the treat from Mrs Helenka's pocket. */
  | { readonly kind: 'companion-fed' }
  /** Scene 7: both cats lie asleep on the rug. */
  | { readonly kind: 'cats-asleep' }
  /** Scene 7: the box stands on the windowsill, this very moment. */
  | { readonly kind: 'keepsake-stands' };

/**
 * The narrator's lines the story asks for line by line (NARRATOR in
 * src/sound/cues.ts): the wake-up's (scene 0), the counting of the sharing
 * (scene 6) and the good night (scene 7). The hints' lines (scene 2's
 * `glasses`, scene 4's `scared-<cat>`) go through the `hint` effect.
 */
export type NarratorLine = 'wake' | 'pick-naval' | 'pick-misia' | 'share' | 'goodnight';

/** Sounds the story asks for (see `src/sound/events.ts`). */
export type StorySound =
  | 'door'
  | 'helenka-enter'
  | 'helenka-puzzled'
  | 'helenka-tender'
  | 'helenka-delighted'
  | 'glasses-on'
  /** Scene 3: her hand strokes a cat's fur (hum-stroke). */
  | 'stroke'
  /** Scene 3: her tender hum as she bends to the cats; it fades as she leaves them. */
  | 'stroke-hum'
  /** Scene 3: the curtains are drawn open, the window opened, a gust tugs the curtain. */
  | 'curtains'
  | 'window'
  | 'gust'
  /** Scene 5: a paw pats the sun patch. */
  | 'sun-catch'
  /** Scene 6: the bowl is set down; a hand rustles in the apron pocket. */
  | 'bowl-down'
  | 'pocket'
  /** Scene 7: both cats purr falling asleep; the box set down on the sill; her good night hum. */
  | 'night-purr'
  | 'box-sill'
  | 'helenka-goodnight';

/**
 * A tap as the story sees it: what the finger hit, or `dresser` for a tap
 * near the dresser where the glasses are (see `storyTap` in glasses.ts),
 * which free play would not answer otherwise, or `box` for a tap on or
 * around the cardboard box (see `boxTap` in sun.ts), `sun-patch` for one on
 * or near the patch of sunlight (see `patchTap` in patch.ts), `bowl` for
 * one on or near the bowl (see `bowlTap` in bowl.ts) and `rug` for a floor tap
 * on the rug (see `onRug` in night.ts).
 */
export type StoryTap =
  | TapResult
  | { readonly kind: 'dresser' }
  | { readonly kind: 'box' }
  | { readonly kind: 'sun-patch' }
  | { readonly kind: 'bowl' }
  | { readonly kind: 'rug' };

/** A hint that the glasses are there (design principle 11). */
export type GlassesHint = 'wiggle' | 'look' | 'narrator';

/**
 * A hint that the companion hides scared in the box (scene 4): the box
 * trembles, the child's cat looks at the box, the narrator's line about the
 * scared cat (`n-hint-scared-<companion>`).
 */
export type ComfortHint = 'tremble' | 'box-look' | 'scared-line';

/** A hint that the sun patch can be chased (scene 5): it shimmers, the other cat looks at it. */
export type PatchHint = 'shimmer' | 'patch-look';

/**
 * A hint that the treats can be shared (scene 6): the child's cat nudges the
 * bowl a little towards the companion, the companion licks its lips.
 */
export type BowlHint = 'nudge' | 'lick';

/** Every hint the story asks for (see hints.ts). */
export type StoryHint = GlassesHint | ComfortHint | PatchHint | BowlHint;

/** What a beat asks the scene to do. */
export type StoryEffect =
  /** The yarn rocks. The other cat looks at it if it is free to do so. */
  | { readonly kind: 'yarn-rock' | 'yarn-look' }
  /** After the visual hints, the narrator may invite the child to play with the yarn. */
  | { readonly kind: 'yarn-invite' }
  /** The child has touched the room or free play has ended. */
  | { readonly kind: 'yarn-invite-end' }
  | {
      readonly kind: 'sound';
      readonly sound: StorySound;
      /**
       * Milliseconds from now by which a hum must have ended, else the sound
       * engine does not start it (scene 7's finale; PlayAction.longest).
       */
      readonly within?: number;
    }
  /**
   * A sound that belongs to an action fades out as the action ends (scene
   * 3: her strokes when she straightens up, her tender hum as she sets off;
   * scene 7: the cats' purr as she leaves).
   */
  | { readonly kind: 'sound-end'; readonly sound: 'stroke' | 'stroke-hum' | 'night-purr' }
  /** Mrs Helenka becomes visible at `at` (off screen), facing that way. */
  | { readonly kind: 'helenka-appear'; readonly at: Point; readonly facing: 1 | -1 }
  /**
   * She walks to `to`; the scene reports `helenka-arrived` when she is
   * there. `behindCats`: although she steps forward from her row, she is
   * drawn behind every cat, so she hides none (scene 6, a short step).
   */
  | {
      readonly kind: 'helenka-walk';
      readonly to: Point;
      readonly behindCats?: true;
      /**
       * She walks out of the room: she arrives only once past the edge of
       * the view as it is then (it may have grown meanwhile), walking on if
       * not.
       */
      readonly exit?: true;
    }
  | { readonly kind: 'helenka-face'; readonly facing: 1 | -1 }
  /** She eases into a pose and holds it. */
  | { readonly kind: 'helenka-pose'; readonly pose: HelenkaPose }
  /** A small nod of her head: her answer to a tap. */
  | { readonly kind: 'helenka-nod' }
  /** Naval walks to the basket and pushes it aside; the scene reports `basket-pushed`. */
  | { readonly kind: 'push-basket' }
  /**
   * Misia walks to the glasses under the dresser, brings them out and
   * carries them to Mrs Helenka; the scene reports `glasses-delivered`.
   */
  | { readonly kind: 'fetch-glasses' }
  /** Mrs Helenka takes the glasses from Misia. */
  | { readonly kind: 'helenka-take-glasses' }
  /** She puts the glasses on (and keeps them on). */
  | { readonly kind: 'helenka-glasses-on' }
  /** A hint, see {@link StoryHint} and hints.ts. */
  | {
      readonly kind: 'hint';
      readonly hint: StoryHint;
      /**
       * Which hint attempt this is: one number per hint due in one wait,
       * the same for every repeat of the ask. A report of `hint-shown` counts
       * only with the current attempt's number.
       */
      readonly attempt: number;
      /** A touch asked for this spoken hint. Only an audible start replaces the timed hint. */
      readonly direct?: true;
      /**
       * The last ask before the attempt is given up: confirm only (a
       * narrator's line that has started counts), set nothing new going.
       * The scene reports `hint-shown` or `hint-given-up` at once.
       */
      readonly final?: boolean;
    }
  /**
   * The hint attempt asked for last ends without being shown (skipped, or
   * the wait is over): whatever it set going and has not started yet (the
   * narrator's line on its way) is dropped.
   */
  | { readonly kind: 'hint-cancel' }
  /**
   * Scene 7: what Mrs Helenka's voice (a hum) or the narrator's was asked to
   * play and is not heard progressing is dropped (stopped); one heard plays on.
   */
  | { readonly kind: 'voice-drop'; readonly voice: 'helenka' | 'narrator' }
  /** A tap near the dresser while a step goes on: heard, but it changes nothing. */
  | { readonly kind: 'glasses-heard' }
  /** Both cats lie asleep on the rug (scene 0 begins). */
  | { readonly kind: 'cats-sleep' }
  /**
   * Scene 3: the cats resting on the floor get up and stand (`on`), and one
   * that comes to rest meanwhile stands too, until she has stroked them. The
   * child may play with them all the while.
   */
  | { readonly kind: 'cats-upright'; readonly on: boolean }
  /** Scene 3: Mrs Helenka strokes the cats; they look happy. */
  | { readonly kind: 'cats-stroked'; readonly cats: readonly CatName[] }
  /** Scene 3: the curtains are drawn open (closed drawings swap to open ones). */
  | { readonly kind: 'curtains-open' }
  /** Scene 3: the window sash opens (closed to ajar). */
  | { readonly kind: 'window-open' }
  /** The room's light cross-fades to `light` (sunny: the sun patch comes with it). */
  | { readonly kind: 'light'; readonly light: RoomLight }
  /**
   * Scene 3: a gust tugs the curtain; the companion (the cat the child does
   * not play now) is startled and runs to hide in the box. The scene reports
   * `companion-hiding` at once, naming it, and `companion-hidden` once it
   * sits in the box.
   */
  | { readonly kind: 'gust' }
  /**
   * Scene 4: the child's cat walks to the box, lies down beside it and purrs;
   * the companion comes out and gives it a head bump, then both are happy.
   * The scene reports `comforted` when it is over.
   */
  | { readonly kind: 'comfort' }
  /** Scene 5: the patch glides until its middle is at `to`; the scene reports `patch-settled`. */
  | { readonly kind: 'patch-glide'; readonly to: Point }
  /**
   * Scene 5: both cats run to the patch and pounce, the child's cat first or
   * (`lead`) the companion. The scene reports `patch-caught` the moment a
   * pounce lands on the patch and `chase-over` when both have run.
   */
  | { readonly kind: 'chase'; readonly lead: 'child' | 'companion' }
  /** Scene 6: Mrs Helenka has the bowl in her hand. */
  | { readonly kind: 'bowl-take' }
  /** Scene 6: she bends down with it (it goes over to her lower hand). */
  | { readonly kind: 'bowl-lower' }
  /** Scene 6: the bowl stands on the floor. */
  | { readonly kind: 'bowl-set' }
  /**
   * Scene 6: the companion is called to its seat, the child's cat to the
   * bowl. The scene reports `companion-seated` at once, naming the
   * companion, and `gathered` once both are there.
   */
  | { readonly kind: 'gather' }
  /** Scene 6: the companion licks its lips. */
  | { readonly kind: 'lick' }
  /** Scene 6: the child's cat, if it is at the bowl, nudges it towards the companion. */
  | { readonly kind: 'bowl-nudge' }
  /** Scene 6: the child's cat takes one bite (`treat-eaten`, `bite-over`). */
  | { readonly kind: 'bite' }
  /** Scene 6: the cats bump noses and eat together (`eating`, `treat-eaten`, `shared`). */
  | { readonly kind: 'share' }
  /** Scene 6: a treat falls from her hand; the companion eats it (`companion-fed`). */
  | { readonly kind: 'treat-drop' }
  /** Scene 7: the window sash closes. */
  | { readonly kind: 'window-close' }
  /**
   * Scene 7: both cats go to the rug and lie down together, Naval's paw on
   * Misia. The scene reports `cats-asleep` once both lie.
   */
  | { readonly kind: 'night-rest' }
  /** After Mrs Helenka leaves, a tap on a sleeper starts evening free play. */
  | { readonly kind: 'night-wake'; readonly cat: CatName }
  /** Scene 7: Mrs Helenka has the box with two holes in her hands. */
  | { readonly kind: 'keepsake-take' }
  /** Scene 7: she lowers it; the scene reports `keepsake-stands` as it meets the windowsill. */
  | { readonly kind: 'keepsake-lower' }
  /** Scene 7: it stands there at once (the report never came). */
  | { readonly kind: 'keepsake-set' }
  /** Scene 7: the device remembers it for the next start (src/game/keepsake.ts). */
  | { readonly kind: 'keepsake-remember' }
  /** Scene 7: Mrs Helenka, off screen, has left the room. */
  | { readonly kind: 'helenka-leave' }
  /** Scene 7: a tapped cat answers with its voice and a happy look, whatever it does. */
  | { readonly kind: 'cat-heard'; readonly cat: CatName }
  /** Scene 7: a sleeping cat answers a tap: it lifts its head a little, trills softly, sleeps on. */
  | { readonly kind: 'cat-sleepy'; readonly cat: CatName }
  /** A tap the story hears without moving anyone: the cat answers with its voice. */
  | { readonly kind: 'cat-voice'; readonly cat: CatName }
  /** The same for the child's cat, whichever it is, with a happy look. */
  | { readonly kind: 'child-voice' }
  /**
   * The story keeps the tap being handled for later (a chase, a bite, the
   * sharing): from now on it is the newest movement tap of both cats, or of
   * the child's cat (TapQueue rule 6), although the movement starts later.
   */
  | { readonly kind: 'tap-kept'; readonly cats: 'both' | 'child' }
  /**
   * A sleeping cat wakes up and gets to its feet; `active`: it is the cat the
   * child plays from now on.
   */
  | { readonly kind: 'cat-wake'; readonly cat: CatName; readonly active: boolean }
  /** A sleeping cat stirs in its sleep: an ear twitch (a gentle hint). */
  | { readonly kind: 'cat-stir'; readonly cat: CatName }
  /**
   * A sleeping cat answers the other's stir (the second hint): it lifts its
   * head with its eyes half open, then settles back to sleep.
   */
  | { readonly kind: 'cat-answer'; readonly cat: CatName }
  /**
   * One ask for a narrator's line (asked again until it is answered for
   * good); the scene reports `line-answer` at once. `attempt`: one number
   * per line asked for, the same for every repeat of the ask; `final`: the
   * last ask, which only confirms a line that has started.
   */
  | {
      readonly kind: 'narrator-line';
      readonly line: NarratorLine;
      readonly attempt: number;
      readonly final?: boolean;
      /** Milliseconds from its first ask by which it must have ended, else it is not started. */
      readonly within?: number;
    };

/**
 * One part of the story. Game time `now` is in milliseconds and stops while
 * the game does (a hidden page), so nothing moves on while nobody watches.
 */
export interface Beat {
  readonly id: string;
  /** The beat starts. */
  enter(now: number): StoryEffect[];
  /** Game time passes (every frame). */
  update(now: number): StoryEffect[];
  /**
   * Free play reports something the child did. `busy`: the tap went to the
   * thing while it was still busy with the last one (the box mid-wobble, the
   * cup in the air, a cat in the air on its way to the windowsill), so it
   * changed nothing. A real interaction is reported when it is over, with
   * `since`, the moment it began (see {@link InteractionCounter}).
   */
  notice(thing: Interaction, now: number, busy?: boolean, since?: number): void;
  /**
   * A tap time noticed as busy for `thing` was only a guess that did not come
   * true (a floor tap whose walk ended without its head bump): forget it.
   */
  withdraw(thing: Interaction, at: number): void;
  /** The scene reports how one of the beat's effects went. */
  report(event: StoryReport, now: number): StoryEffect[];
  /** Whether the beat answers this tap itself instead of free play. */
  handlesTap(tap: StoryTap): boolean;
  /** A tap the beat said it handles; `at`: where the finger landed (art coordinates). */
  tap(tap: StoryTap, now: number, at?: Point): StoryEffect[];
  /** Whether the story may go on to the next beat. */
  done(now: number): boolean;
  /** Whether it has kept a tap (`tap-kept`) whose step is still to come. */
  owesStep?(): boolean;
}

/** Runs the beats in order: each one until it is done, then the next. */
export class Story {
  private index = 0;

  constructor(private readonly beats: readonly Beat[]) {
    if (beats.length === 0) {
      throw new Error('a story needs at least one beat');
    }
  }

  /** The beat that runs now. */
  current(): Beat {
    const beat = this.beats[this.index];
    if (!beat) {
      throw new Error('no beat');
    }
    return beat;
  }

  start(now: number): StoryEffect[] {
    this.index = 0;
    return this.current().enter(now);
  }

  /** Game time passes: the beat runs, and the story moves on while beats are done. */
  update(now: number): StoryEffect[] {
    const effects = this.current().update(now);
    while (this.index < this.beats.length - 1 && this.current().done(now)) {
      this.index += 1;
      effects.push(...this.current().enter(now));
    }
    return effects;
  }

  notice(thing: Interaction, now: number, busy = false, since = now): void {
    this.current().notice(thing, now, busy, since);
  }

  withdraw(thing: Interaction, at: number): void {
    this.current().withdraw(thing, at);
  }

  report(event: StoryReport, now: number): StoryEffect[] {
    return this.current().report(event, now);
  }

  handlesTap(tap: StoryTap): boolean {
    return this.current().handlesTap(tap);
  }

  tap(tap: StoryTap, now: number, at?: Point): StoryEffect[] {
    return this.current().tap(tap, now, at);
  }

  /** Whether the story owes the child a step it has kept (`tap-kept`): newer walks wait for it. */
  owesStep(): boolean {
    return this.current().owesStep?.() ?? false;
  }
}

/** A beat that adds nothing of its own: its methods do nothing. */
export abstract class QuietBeat implements Beat {
  abstract readonly id: string;
  enter(_now: number): StoryEffect[] {
    return [];
  }
  update(_now: number): StoryEffect[] {
    return [];
  }
  notice(_thing: Interaction, _now: number, _busy?: boolean, _since?: number): void {}
  withdraw(_thing: Interaction, _at: number): void {}
  report(_event: StoryReport, _now: number): StoryEffect[] {
    return [];
  }
  handlesTap(_tap: StoryTap): boolean {
    return false;
  }
  tap(_tap: StoryTap, _now: number, _at?: Point): StoryEffect[] {
    return [];
  }
  abstract done(now: number): boolean;
}

// ---------------------------------------------------------------------------
// Free play between scenes

/** How a stretch of free play between two scenes lasts, in ms of play time. */
export interface StretchTiming {
  /**
   * The quiet time: with no tap the story goes on this long after the
   * stretch began, and this long after the child's last real interaction.
   */
  readonly quiet: number;
  /** The no-tap rest of the story after it (NO_TAP_REST in session.ts): what its end must leave. */
  readonly rest: number;
  /** The earliest it may end, in play time since the room started (the evening's, EARLIEST_DUSK). */
  readonly earliest?: number;
}

/**
 * A stretch of free play between two scenes that lasts while the child is
 * actively playing: each real interaction (InteractionCounter's taps and
 * plays, through `notice`) moves its end to its quiet time after it, but only
 * while that end still leaves the session's budget the no-tap rest of the
 * story after it (latestEnd in session.ts). With no tap it ends after its
 * quiet time, as it always did; it never ends before its `earliest`. Times
 * are play time since the room started. Nothing blocks a tap and nothing
 * shows that it waits.
 */
export class PlayStretch {
  private start = 0;
  private last = -Infinity;

  constructor(private readonly timing: StretchTiming) {}

  begin(now: number): void {
    this.start = now;
    this.last = -Infinity;
  }

  /** A real interaction (a tap on a thing, a play that is over). */
  notice(now: number): void {
    this.last = Math.max(this.last, now);
  }

  /**
   * Whether it is over: not before its earliest; else at the session's gate
   * (latestEnd: whatever came before it ran late, it then ends at once), or
   * once `ready` (by default its quiet time since it began) and quiet for
   * its quiet time since the last real interaction.
   */
  over(now: number, ready = now - this.start >= this.timing.quiet): boolean {
    if (now < (this.timing.earliest ?? -Infinity)) {
      return false;
    }
    return pastGate(this.timing.rest, now) || (ready && now >= this.last + this.timing.quiet);
  }
}

// ---------------------------------------------------------------------------
// Beat 1: free play

/** Mrs Helenka comes in after this many interactions with the room... */
export const INTERACTIONS_BEFORE_HELENKA = 3;

/** ...or after this much game time in free play, whichever comes first. */
export const HELENKA_AT_LATEST_MS = 60_000;

/** Time the room is quiet before the yarn may invite a child who has not tapped it. */
export const YARN_INVITE_IDLE_MS = 8_000;
/** Time for the child to notice a visual clue before the next one. */
export const YARN_INVITE_GAP_MS = 2_000;
const YARN_LOOK_RETRY_MS = 250;
const YARN_LOOK_WAIT_MS = 2_000;

/**
 * Scene 1 as a stretch of free play (PlayStretch): once one of the two above
 * is met, a child who goes on playing keeps playing until it has been quiet
 * this long, as long as the session's budget leaves room.
 */
export const FREE_PLAY_STRETCH: StretchTiming = {
  quiet: 10_000,
  rest: NO_TAP_REST.afterFreePlay,
};

/**
 * Repeated taps on the same thing count once while they follow each other
 * closer than this: a burst of taps on the yarn is one game with the yarn.
 */
export const SAME_THING_MS = 2_000;

/** What the counter knows of one thing (see {@link InteractionCounter}). */
interface ThingData {
  /** The tap time of every busy notice. */
  readonly busy: number[];
  /** Busy tap times withdrawn again (each takes away one busy notice). */
  readonly withdrawn: number[];
  /** The `since` of every completed play: tap times too. */
  readonly completed: number[];
}

/**
 * Counts interactions the way the pacing wants them: a pure function of what
 * it was told, whatever the order it was told in.
 *
 * Per thing it keeps the tap times (every busy notice, minus those withdrawn
 * again, and every completed play's `since`, the moment of its tap) and the
 * `since` of every completed play. A run is a cluster of tap times whose neighbours are less than
 * {@link SAME_THING_MS} apart; it counts once if it holds at least one
 * completed play. So a burst of taps on the yarn is one game, tapping the
 * wobbling box keeps the burst going, a jump onto the sill counts even when a
 * tap during the jump came first, a reaction longer than two seconds counts
 * the run of its tap, and a play whose tap is more than two seconds from
 * every other tap on that thing counts once. When a play ended plays no part.
 *
 * A late notice may join two runs into one: the count is recomputed from the
 * data, so it may then drop by one. The story acts only when it reaches
 * {@link INTERACTIONS_BEFORE_HELENKA}, and free play is short, so all data
 * is kept.
 */
export class InteractionCounter {
  private count = 0;
  private readonly things = new Map<Interaction, ThingData>();

  /**
   * `busy`: a tap whose play is not over (or swallowed); otherwise a play is
   * over, `since` the time of its tap (`now` for one over at once).
   */
  notice(thing: Interaction, now: number, busy = false, since = now): void {
    const data = this.data(thing);
    (busy ? data.busy : data.completed).push(since);
    this.recount();
  }

  /** Takes back one busy notice at `at` for `thing` (see Beat.withdraw). */
  withdraw(thing: Interaction, at: number): void {
    this.data(thing).withdrawn.push(at);
    this.recount();
  }

  private data(thing: Interaction): ThingData {
    const data = this.things.get(thing) ?? { busy: [], withdrawn: [], completed: [] };
    this.things.set(thing, data);
    return data;
  }

  private recount(): void {
    this.count = [...this.things.values()].reduce((sum, each) => sum + countRuns(each), 0);
  }

  total(): number {
    return this.count;
  }
}

/** The runs of one thing's tap times that hold a completed play. */
function countRuns({ busy, withdrawn, completed }: ThingData): number {
  // Busy notices minus the withdrawn ones (one each), in any order of arrival.
  const kept = [...busy];
  for (const at of withdrawn) {
    const index = kept.indexOf(at);
    if (index >= 0) {
      kept.splice(index, 1);
    }
  }
  const done = new Set(completed);
  const times = [...kept, ...completed].sort((a, b) => a - b);
  let count = 0;
  let held = false;
  for (const [index, time] of times.entries()) {
    const previous = times[index - 1];
    if (previous !== undefined && time - previous >= SAME_THING_MS) {
      count += held ? 1 : 0;
      held = false;
    }
    held ||= done.has(time);
  }
  return count + (held ? 1 : 0);
}

/**
 * The cats play with the room (scene 1). Done after
 * {@link INTERACTIONS_BEFORE_HELENKA} interactions or
 * {@link HELENKA_AT_LATEST_MS} of game time, whichever comes first, both
 * counted from when free play began: when both cats are awake (scene 0
 * calls {@link FreePlayBeat.begin}, and hands on what the child did since),
 * or when this beat starts, whichever comes first.
 */
export class FreePlayBeat extends QuietBeat {
  readonly id = 'free-play';
  private start: number | undefined;
  private readonly counter = new InteractionCounter();
  private readonly stretch = new PlayStretch(FREE_PLAY_STRETCH);
  private yarnInvitation: 'rock' | 'look' | 'speak' | 'offered' | 'closed' = 'rock';
  private yarnHintAt = Infinity;
  private yarnLookBy = Infinity;
  /** A narrator's line the wake-up still asks for (its pick line), if any. */
  private lines: LineAsker | undefined;

  /**
   * Goes on asking for the line the wake-up still asks for (scene 0's pick
   * line) while the child plays. Her entrance gives the line its remaining
   * wait to start, within the session's limit.
   */
  carry(lines: LineAsker): void {
    this.lines = lines;
  }

  override update(now: number): StoryEffect[] {
    const lines = this.lines;
    if (this.done(now)) {
      this.lines = undefined;
      return [...this.endInvitation(), ...(lines?.drop(now) ?? [])];
    }
    return lines?.current() === undefined ? this.yarnHint(now) : lines.update(now);
  }

  override report(event: StoryReport, now: number): StoryEffect[] {
    if (event.kind === 'free-play-touch') {
      if (this.yarnInvitation === 'rock') {
        this.yarnHintAt = now + YARN_INVITE_IDLE_MS;
      }
      return this.endInvitation();
    }
    if (event.kind === 'yarn-look-shown' && this.yarnInvitation === 'look') {
      this.yarnInvitation = 'speak';
      this.yarnHintAt = now + YARN_INVITE_GAP_MS;
      return [];
    }
    return this.lines?.report(event, now) ?? [];
  }

  private yarnHint(now: number): StoryEffect[] {
    if (now < this.yarnHintAt) {
      return [];
    }
    switch (this.yarnInvitation) {
      case 'rock':
        this.yarnInvitation = 'look';
        this.yarnHintAt = now + YARN_INVITE_GAP_MS;
        this.yarnLookBy = this.yarnHintAt + YARN_LOOK_WAIT_MS;
        return [{ kind: 'yarn-rock' }];
      case 'look':
        if (now >= this.yarnLookBy) {
          return this.endInvitation();
        }
        this.yarnHintAt = now + YARN_LOOK_RETRY_MS;
        return [{ kind: 'yarn-look' }];
      case 'speak':
        this.yarnInvitation = 'offered';
        this.yarnHintAt = Infinity;
        return [{ kind: 'yarn-invite' }];
      case 'offered':
      case 'closed':
      default:
        return [];
    }
  }

  private endInvitation(): StoryEffect[] {
    if (this.yarnInvitation === 'rock' || this.yarnInvitation === 'closed') {
      return [];
    }
    const offered = this.yarnInvitation === 'offered';
    this.yarnInvitation = 'closed';
    this.yarnHintAt = Infinity;
    return offered ? [{ kind: 'yarn-invite-end' }] : [];
  }

  /** Free play begins (once; a later call keeps the first moment). */
  begin(now: number): void {
    if (this.start === undefined) {
      this.start = now;
      this.yarnHintAt = now + YARN_INVITE_IDLE_MS;
      this.stretch.begin(now);
    }
  }

  override enter(now: number): StoryEffect[] {
    this.begin(now);
    return [];
  }

  override notice(thing: Interaction, now: number, busy = false, since = now): void {
    if (this.yarnInvitation === 'rock') {
      if (thing === 'yarn') {
        this.yarnInvitation = 'closed';
      } else {
        this.yarnHintAt = now + YARN_INVITE_IDLE_MS;
      }
    }
    this.counter.notice(thing, now, busy, since);
    this.stretch.notice(now);
  }

  override withdraw(thing: Interaction, at: number): void {
    this.counter.withdraw(thing, at);
  }

  done(now: number): boolean {
    if (this.lines?.current() !== undefined && !pastGate(FREE_PLAY_STRETCH.rest, now)) {
      return false;
    }
    const ready =
      this.counter.total() >= INTERACTIONS_BEFORE_HELENKA ||
      now - (this.start ?? now) >= HELENKA_AT_LATEST_MS;
    // While the child goes on playing, she comes later (FREE_PLAY_STRETCH).
    return this.stretch.over(now, ready);
  }
}

// ---------------------------------------------------------------------------
// Beat 2: Mrs Helenka enters

/** Timing of her entrance, in milliseconds of game time. */
export const HelenkaTiming = {
  /** From the door's sound until she steps into view. */
  afterDoor: 900,
  /** From her greeting hum, once she stands, until scene 2 begins. */
  afterGreeting: 1_800,
} as const;

type HelenkaStage = 'door' | 'walking' | 'greeting' | 'done';

/**
 * Mrs Helenka enters (end of scene 1): the door is heard, she walks in from
 * `from()` (asked when she steps in, since the visible part of the room
 * depends on the screen) to `to` (her footsteps are her walk's own sound),
 * turns to the dresser (`facing` there) and hums a greeting. Done a moment
 * later: scene 2 (the glasses, `GlassesBeat` in glasses.ts) goes on from
 * there. A tap on her is answered with a tender hum and a nod.
 */
export class HelenkaEntersBeat extends QuietBeat {
  readonly id = 'helenka-enters';
  private stage: HelenkaStage = 'door';
  private next = 0;

  constructor(
    private readonly from: () => Point,
    private readonly to: Point,
    private readonly facing: 1 | -1,
  ) {
    super();
  }

  override enter(now: number): StoryEffect[] {
    this.stage = 'door';
    this.next = now + HelenkaTiming.afterDoor;
    return [{ kind: 'sound', sound: 'door' }];
  }

  override update(now: number): StoryEffect[] {
    if (now < this.next) {
      return [];
    }
    switch (this.stage) {
      case 'door': {
        this.stage = 'walking';
        this.next = Infinity;
        const from = this.from();
        return [
          { kind: 'helenka-appear', at: from, facing: this.to.x < from.x ? -1 : 1 },
          { kind: 'helenka-walk', to: this.to },
        ];
      }
      case 'greeting':
        this.stage = 'done';
        return [];
      case 'walking':
      case 'done':
        return [];
    }
    return [];
  }

  override report(event: StoryReport, now: number): StoryEffect[] {
    if (event.kind !== 'helenka-arrived' || this.stage !== 'walking') {
      return [];
    }
    this.stage = 'greeting';
    this.next = now + HelenkaTiming.afterGreeting;
    return [
      { kind: 'helenka-face', facing: this.facing },
      { kind: 'helenka-pose', pose: 'stand' },
      { kind: 'sound', sound: 'helenka-enter' },
    ];
  }

  /** She answers taps once she is in the room. */
  override handlesTap(tap: StoryTap): boolean {
    return tap.kind === 'helenka' && this.stage !== 'door';
  }

  override tap(tap: StoryTap, _now: number): StoryEffect[] {
    return this.handlesTap(tap) ? helenkaAnswers() : [];
  }

  done(_now: number): boolean {
    return this.stage === 'done';
  }
}

/** Her answer to a tap on her: a tender hum and a nod. */
/**
 * The one rule for a tap the story keeps for later (`tap-kept`, after which
 * the scene drops the cat's older queued walks): only when the story will
 * really carry out what the tap asked, every refusal checked first (the
 * session's gate, nothing left to do, a newer request taking its place). A
 * refused tap is only answered (a voice) and keeps nothing. Past the gate a
 * tap never starts the scene's step either: the step starts by itself, as
 * with no tap, so it drops nothing for the tap.
 */
export function keptTap(carriedOut: boolean, cats: 'both' | 'child'): StoryEffect[] {
  return carriedOut ? [{ kind: 'tap-kept', cats }] : [];
}

export function helenkaAnswers(): StoryEffect[] {
  return [{ kind: 'sound', sound: 'helenka-tender' }, { kind: 'helenka-nod' }];
}
