# Naval i Misia: Łapka w łapkę

A gentle 2D browser game for young children who cannot read yet. Two cats —
Naval, a big calm brown tabby, and Misia, a small mischievous black cat — help
their elderly neighbour through her day. The child plays one cat; the other
follows as a companion.

There is no game over, no timer and no score. The reward is a world that
responds warmly. The game is free, has no ads and collects no data.

Status: early prototype. The first planned scenario is described in
[`docs/scenario-preview-1.md`](docs/scenario-preview-1.md).

## Design principles in brief

- No failure and no "wrong" answers; a missed choice gently leads onward.
- No timers, points, stars or progress bars.
- No on-screen text. A narrator speaks briefly and rarely; cats meow and purr.
  The narrator voice will be AI-generated.
- Tap-only input with large touch targets.
- Sessions of 5–10 minutes that end naturally, when the cats go to sleep.
- No ads, accounts, analytics or data collection; state stays on the device.

The full list is in [`docs/design-principles.md`](docs/design-principles.md).

## What the room does today

All scenes of the scenario, 0 to 7, the wake-up, free cat play, the glasses,
sun and gust, comforting, the sun patch, one bowl and good night, are playable:

- The room opens with both cats asleep on the rug. A tap on a cat wakes it
  with a yawn and makes it the child's cat; the narrator names it, and the
  other cat wakes a moment later. A tap anywhere else only makes the nearest
  cat stir in its sleep. If nobody taps a cat, Naval stirs, Misia lifts her
  head towards him, the narrator asks again, and after two such rounds Naval wakes
  by himself, then Misia.
- Tapping a cat makes it the active cat; it looks happy and answers with its
  voice. A floor tap walks the active cat there, around the other cat. Only
  one cat walks at a time; the other waits for its turn. A walk that ends
  next to the other cat leads to a head bump and a purr.
- The yarn ball rolls away from the finger on every tap. During a pause in
  the first play session, an untouched ball rocks to invite the child to try it.
  In the full game the selected cat can follow the yarn and bat it back.
- The cup falls off the shelf with a clink and rolls away; it never breaks.
  Tapped on the floor, it rolls a little again.
- A tap on the windowsill sends the active cat below the window and up onto
  the sill, where it sits; the next floor tap makes it jump down and walk
  there. The sill holds one cat.
- During free play, tap the cardboard roof to send the active cat onto the
  box. From the roof or the windowsill, tap the wooden shelf beside the cup
  for a direct jump onto it. Tap the floor to come down. The cup has its
  own tap and can still be knocked off the shelf.
- The cardboard box wobbles as a felt toy tail peeks out, swishes and slips
  back inside.
- After three different games with the room (the yarn, the cup, the box, a
  jump onto the sill or shelf, a head bump), or after about a minute of play at the
  latest (while the page is hidden the whole room waits),
  the door is heard and Mrs Helenka walks in. She stops in front of the
  dresser and starts looking for her glasses: she touches her nose, pats the
  dresser and mumbles, puzzled, bends down, then stands a while. A tap on her
  gets a tender hum and a nod. The cats and the room go on answering taps.
- A tap near the dresser sends Naval to push the heavy basket aside, and the
  red glasses lie in view; a second one sends Misia to fetch them from under
  the dresser and carry them in her mouth to Mrs Helenka, who puts them on,
  delighted.
  Each cat does its own part, whichever cat the child plays. If the child
  does not notice the glasses, the temple arm wiggles, the other cat looks at
  the dresser, then the narrator says a short line.
- The room has been in the dim morning light with the curtains closed. Now
  Mrs Helenka strokes the cats, opens the curtains and the window, and the
  sun comes in. A gust tugs the curtain, and the other cat is startled and
  hides in the cardboard box.
- One tap on the box sends the child's cat to lie down beside it and purr
  (holding the finger makes the purr deeper); the friend comes out with a
  head bump, and free play goes on in the sunny room. Without a tap, the box
  trembles, the child's cat looks at it, the narrator says the friend seems
  scared, and later the child's cat goes to comfort it by itself.
- After comforting, tap the cardboard box's opening to invite the active
  cat to hop in and sit. Tap the occupied box or the floor to hop out. When
  the box is empty, a tap on its cardboard wall still plays the felt tail.
- Then the patch of sunlight wanders over the floor. A tap on it sends both
  cats running; they pounce on it and it slips away. After four catches the
  sun dims. Without a tap, the patch shimmers, the other cat looks at it, and
  later the cats chase it by themselves.
- Mrs Helenka sets down one bowl with six treats. The other cat sits apart
  and licks its lips; the child's cat nudges the bowl towards it. A tap on
  the bowl is one bite; a tap on the other cat lets them share, also after
  some bites, and the narrator counts. If the child's cat eats everything,
  Mrs Helenka gives the other cat a treat from her pocket. Without a tap, the
  cats share by themselves.
- Evening comes by itself. The cats go to the rug (sooner at a tap on the rug
  or a cat), lie down together, Naval puts a paw on Misia and both purr. Mrs
  Helenka puts a cardboard box with two holes on the windowsill, hums, the
  narrator says good night and she leaves. The room stays quiet until a tap on
  either sleeping cat wakes the pair for free play. The chosen cat can walk, jump and play again. The box on the
  dresser becomes their toy and is remembered for the next start.

Where the finger lands on painted art, whatever is drawn in front answers, a
cat or a prop; transparent parts of a drawing never count. Only off all art do
the generous margins around cats, then props, apply, and then the floor. Taps
during a reaction are kept or pass softly; nothing can get stuck.

## Exploring the flat and orchard

The [full game](https://i.shr.al/) and the
[kitchen preview](https://i.shr.al/kuchnia/) open in the living room.
Tap the open doorway to visit the kitchen. Both cats climb down and walk
through the doorway. On the other side they start on the floor, even if they
were last seen on a shelf, the worktop or the windowsill.
Tap Naval or Misia, then tap a spot on the floor to walk there.
Tap the kitchen worktop to jump up with the selected cat, then tap the floor
to jump down. There is room for both cats on the worktop.
To roll the chestnut, tap a cat and then the chestnut. Choose the other cat
and tap the chestnut again to keep playing.
Tap the faucet for bubbles. Tap each bubble to pop it or try the faucet again.
The left door leads back to the living room. The right door opens into
the conservatory. Tap the watering can and then the potted flower. When
the flowers open, a butterfly comes to visit. Choose a cat and tap the
butterfly to follow it around the room. Try the bench and the little bird
on the branch. Tap each wind chime to play a different note. The flowers
stay open when the cats return during this visit.
Tap the sun or the lantern to see the garden by moonlight. Lead the
fireflies to the lantern with a tap on each one. Tap the lantern to let
them out, or the moon to bring back daylight.

The little gate on the right leads to the orchard. Tap the paper boat,
the frog on the lily pad or the pear on the tree. When the pear lands
in the basket, tap the basket to play again. Both cats can use the log.

Look for a pink wind-up mouse in the living room during free play. Tap
it to move it to its next hiding place. If it disappears through a door,
follow it into the next room. Its route leads through the kitchen and
the conservatory and back again.

The narrator finishes the current line over taps and sound effects.

Run `npm run build:full` to build the full game for the origin root. It
includes the kitchen, conservatory and orchard and uses the existing local
keepsake from the living room.
Run `BASE_PATH=/kuchnia/ npm run dev` and open `/kuchnia/` locally, or build
for that path with `BASE_PATH=/kuchnia/ npm run build`. The preview remembers
the keepsake only until the page closes or reloads. The same build is
available under `BASE_PATH=/ogrod/` for the
[conservatory preview](https://i.shr.al/ogrod/).

## Target devices

Landscape on small phones (about 19.5:9) and low-end Android tablets (about
16:10). The design safe area is 1280×800 and is always fully visible; wider or
taller screens show more of the scene instead of black bars. Canvas resolution
is capped to keep weak GPUs smooth.

The oldest browsers supported are Safari 15 (iPadOS and iOS 15) and Chrome
94, both from autumn 2021. The build lowers newer syntax for them
(`build.target` in `vite.config.ts`), and `src/browser-support.test.ts` keeps
library calls they lack (such as `toSorted` or `Array.at`) out of the game's
code.

## Installable app and offline play

The production build can be installed from Chrome on Android or added to
the home screen from Safari on iOS. Each online start or reload checks
`version.json` for this installation. A changed release has a new worker
URL. The worker verifies every file before the game switches versions.
One manual refresh is enough for a complete update on a working connection.
An open game stays on its current build until the next start or reload.

If the connection drops, the update takes too long or a release is incomplete,
the last verified copy remains playable. The first successful installation
needs a connection. The dev server has no service worker.
See [installation and updates](docs/pwa.md) for deployment details.

## Requirements

- Node.js 26.13.1 (see [`.node-version`](.node-version))
- npm

## Setup

```sh
npm ci
npx playwright install chromium   # only needed for end-to-end tests
npm run dev
```

To build for a sub-path, set `BASE_PATH`, for example
`BASE_PATH=/naval-and-misia/ npm run build`.

## Scripts

| Script                 | Purpose                                             |
| ---------------------- | --------------------------------------------------- |
| `npm run dev`          | Start the Vite dev server                           |
| `npm run build`        | Type-check and build the living-room bundle         |
| `npm run build:full`   | Type-check and build both rooms for the origin root |
| `npm run preview`      | Serve the production bundle locally                 |
| `npm run typecheck`    | Run the TypeScript compiler without emitting files  |
| `npm run lint`         | Lint with oxlint, including type-aware rules        |
| `npm run format`       | Format all files with Prettier                      |
| `npm run format:check` | Check formatting                                    |
| `npm test`             | Run unit tests with Vitest                          |
| `npm run test:e2e`     | Build, serve and smoke-test with Playwright         |

The exported sound is private and not in the repository, so CI and a clean
checkout test a silent game, while a machine with `public/audio/` tests it
with sound. `E2E_NO_AUDIO=1 npm run test:e2e` builds and tests the game without the
export: the build copies a staged public folder without `audio/`
(`tools/e2e/public-without-audio.mjs`, read through `E2E_PUBLIC_DIR`) into its
own output folder (`.e2e-dist-no-audio/`), so neither the bundle, nor its
precache list, nor the service worker holds any audio, while `public/audio/`
is only read. The staging script never deletes anything: every run copies
into a new folder in the OS temp folder (`naval-misia-e2e-public-…`), and old
copies are left for the OS to clear. It refuses a `public/` that is or holds
a symbolic link, so it only ever copies plain files and folders. Vite
empties the e2e output folder before each build, so the run refuses to start
when that folder is a link or a file. The build takes `E2E_PUBLIC_DIR` only together with
`E2E_NO_AUDIO=1`, and only if it is such a staged copy in the OS temp folder
without any `audio` entry;
any other folder fails the build, and the build log says "building WITHOUT
audio for e2e" whenever it is used. A normal build always copies `public/`. Both variants can so be checked on one
machine.

## Project structure

```
src/
  main.ts            entry point, creates the Phaser game
  game/
    config.ts        Phaser game configuration
    layout.ts        pure layout math (world size, safe area, render scale)
    responsive.ts    keeps canvas and layout in sync with the viewport
    play.ts          pure tap and walk rules of free play
    props.ts         pure rules of the props that answer taps
    helenka.ts       pure rules for Mrs Helenka: her row, entrance and spot
    story.ts         the story as ordered beats (free play, Helenka enters, ...)
    sun.ts           scenes 3 and 4 as beats: sun and gust, comforting
    patch.ts         scene 5 as a beat: the sun patch
    bowl.ts          scene 6 as a beat: one bowl
    night.ts         scene 7 as a beat: good night, and the toy box
    keepsake.ts      the one value the device remembers across days
    hints.ts         the escalating hints scenes 2 and 4 to 6 share
  scenes/            Phaser scenes (Boot, Room), the actors (cats, Helenka),
                     RigView (any rigged character) and the props' animations
  content/           scenario data, kept separate from engine code
e2e/                 Playwright smoke tests
docs/                design principles and scenario descriptions
```

## Contributing

1. Create a branch from `main` with a `feat/`, `fix/`, `docs/` or `chore/`
   prefix.
2. Keep changes focused and make sure all checks pass locally (lint, format,
   type check, unit and end-to-end tests).
3. Open a pull request. It is merged after a clean review and green CI.

Every change must follow the design principles. Rules for coding agents are in
[`AGENTS.md`](AGENTS.md).

## License

[MIT](LICENSE)
