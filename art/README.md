# Art

All game art, made by the `artist` role as hand-written SVG and small scripts.
The method and the rules are in the [art guide](../docs/art/art-guide.md).
Game code only reads the exported files listed below.

## Cats — `cats/`

| Path                                | Contents                                                             |
| ----------------------------------- | -------------------------------------------------------------------- |
| `design.py`                         | Shape source: writes the master SVGs and the poses                   |
| `naval.svg`, `misia.svg`            | Master rigs: named groups with `data-pivot` joints                   |
| `poses/`                            | One JSON per cat and pose                                            |
| `export/<cat>/parts/`               | One trimmed 2x PNG per rig part (read by the game)                   |
| `export/<cat>/rig.json`             | Parts, pivots, sizes, eye variants, ground line and `standingHeight` |
| `export/<cat>/poses.json`           | Every pose relative to the rest pose                                 |
| `pose.py`, `export.py`, `verify.py` | Apply a pose, write the export, rebuild it as a check                |
| `compare.py`                        | Fail the build when a rebuilt pose differs from its source render    |

Run `./build.sh` in `cats/` to rebuild everything, render the review sheets
into `cats/out/` and check the export against the source renders.

## Mrs Helenka — `helenka/`

The same layout as `cats/`: `helenka.svg` is the master, `poses/` holds the
pose recipes and `export/helenka/` is what the game loads. Her `rig.json` adds
`anchors` (`hold-near`, `hold-far`): where a held prop attaches to each hand.
`TASK.md` is the brief she was drawn to and `REPORT.md` the artist's notes.

Run `./build.sh` in `helenka/` to rebuild everything, render the review sheets
and room previews into `helenka/out/` and check the export against the source
renders.

## Room — `room/`

| Path          | Contents                                                                        |
| ------------- | ------------------------------------------------------------------------------- |
| `draw.py`     | Shape source: writes the background, props, light and layout                    |
| `bg/`         | Room background; extends past the room and ends in flat edge colours            |
| `props/`      | One SVG per prop and per prop state                                             |
| `light/`      | Full-scene light overlays: dim, sunny, evening                                  |
| `layout.json` | Prop positions, stacking, tappable props, background and light bounds and edges |
| `compose.py`  | Builds preview scenes with both cats for review                                 |

Run `./review.sh` in `room/` to rebuild the room and render the previews into
`room/out/`.

The hand-drawn master `box-tail.svg` marks the joint of the felt toy shown
on a tap during free play. The export copies it into `props/`. The game
places it inside the cardboard box, behind the front edge. The room review
shows it fully extended in `room/out/box-tail.png`.

## Additional locations and toys

The full game uses the same 2000 × 1000 artwork coordinates and centred
1280 × 800 safe area in each location. The kitchen, conservatory and orchard
have extra panels above and below the main scene for taller screens.

| Folder                           | Exports                                                                                                                                      |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [Kitchen](kitchen/REPORT.md)     | Living-room shelf, two connecting doors, kitchen background and chestnut                                                                     |
| [Conservatory](garden/REPORT.md) | Kitchen extensions, faucet and bubbles, both sky phases, doors, bench, chimes, watering can, flowers, bird, butterfly, lantern and fireflies |
| [Orchard](orchard/REPORT.md)     | Day and night gates, sky and grass, return door, log, pond toys, pear and two basket layers                                                  |
| [Mouse](mouse/REPORT.md)         | Peeking and rolling poses with a shared wheel contact point                                                                                  |

See each location's `layout.json` for placement. The conservatory and
orchard gate drawings must be checked together in both lighting conditions.

## App icon — `icon/`

| Path       | Contents                                                                 |
| ---------- | ------------------------------------------------------------------------ |
| `icon.svg` | Square master: both cats' heads, reused from the cat masters             |
| `export/`  | The exported icons (read by the game build)                              |
| `build.sh` | Rebuilds the exports; checks sizes, opacity and the maskable safe circle |

The web app manifest uses `icon-192.png`, `icon-512.png` and
`icon-maskable-512.png`; `index.html` links `favicon.svg`, `favicon-32.png` and
`apple-touch-icon.png`. The build uses them as they are (see
[`docs/pwa.md`](../docs/pwa.md)). `TASK.md` is the brief and `REPORT.md` the
artist's notes. Run `./build.sh` in `icon/` to rebuild the exports and render
the review sheet into `icon/out/`.

## Tools

The scripts need `python3`, `resvg` and ImageMagick (`magick`). Review renders
(`out/`, `posed/`, `comp/`, `verify/`) are not committed.
