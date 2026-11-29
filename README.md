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

## Target devices

Landscape on small phones (about 19.5:9) and low-end Android tablets (about
16:10). The design safe area is 1280×800 and is always fully visible; wider or
taller screens show more of the scene instead of black bars. Canvas resolution
is capped to keep weak GPUs smooth.

## Installable app and offline play

The production build is an installable web app: Chrome on Android offers to
install it, and Safari on iOS can add it to the home screen. After the first
visit it starts without a network; a new deploy is picked up on the next start
when online. The dev server has no service worker. Details:
[`docs/pwa.md`](docs/pwa.md).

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

| Script                 | Purpose                                            |
| ---------------------- | -------------------------------------------------- |
| `npm run dev`          | Start the Vite dev server                          |
| `npm run build`        | Type-check and build the production bundle         |
| `npm run preview`      | Serve the production bundle locally                |
| `npm run typecheck`    | Run the TypeScript compiler without emitting files |
| `npm run lint`         | Lint with oxlint, including type-aware rules       |
| `npm run format`       | Format all files with Prettier                     |
| `npm run format:check` | Check formatting                                   |
| `npm test`             | Run unit tests with Vitest                         |
| `npm run test:e2e`     | Build, serve and smoke-test with Playwright        |

## Project structure

```
src/
  main.ts            entry point, creates the Phaser game
  game/
    config.ts        Phaser game configuration
    layout.ts        pure layout math (world size, safe area, render scale)
    responsive.ts    keeps canvas and layout in sync with the viewport
  scenes/            Phaser scenes (Boot, Room)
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
