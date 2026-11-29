# Task: Mrs Helenka, rig and poses

Folder for this task: `art/helenka/`. Write only here.

## The job

Draw Mrs Helenka, the elderly neighbour whose flat the two cats visit, as a
cut-out rig in the same style and export format as the cats in `art/cats/`,
with the poses the scenario (`docs/scenario-preview-1.md`, scenes 1–7) needs.

Who she is: a warm, round, soft grandmother figure, a little slow, kind. She
mumbles and never speaks words, so her mood must read from posture, eyebrows,
eyes and mouth alone. She is an invented character: not modelled on any real
person, no tracing, no photo reference.

## Design constraints

- Same hand as the cats and the room: flat shapes, the room's warm palette,
  the same outline weight and level of detail. She must look like she belongs
  in `art/room/` next to `art/cats/`.
- View: three-quarter, facing right; the game mirrors her for left.
- Size: she stands on the same floor as the cats (Naval's `standingHeight` is
  235.5 design px, see `art/cats/export/naval/rig.json`). The whole figure,
  head to feet, must be visible inside the 1280×800 safe area when she stands
  on the floor line the cats walk on, and she must not hide the window or the
  dresser when she stands beside them. Stylise her proportions (short, round,
  big head) rather than draw a realistic adult; choose the standing height by
  looking at her composed into the room with both cats, and record it as
  `standingHeight`.
- Hands must read clearly at phone size (375 px wide portrait, 812×375
  landscape): mitten-like hands with a thumb are fine.
- Glasses: big, red, the same glasses as the room prop in `art/room/props/`.
  They are a variant set on her head: `glasses-off` (default) and
  `glasses-on`.
- Face variants: eyes open / closed (blink, delight) / squinting (cannot see
  without glasses); mouth neutral / smile / small "o" (surprise) / mumbling.
  Exactly one of each set is visible.
- Nothing scary or sad: when she misses her glasses she is puzzled, not upset.

## Rig

Follow the art guide's rig rules exactly (named groups, `data-pivot`, parts
extending under their parent, z-order by draw order). At least: far leg, near
leg (each with a foot), skirt/body, far arm, near arm (upper arm, forearm,
hand as separate parts so she can reach, bend and hold), head, hair bun, the
variant sets above. Add an apron pocket she can put a hand into.

Held things are not part of her rig: glasses in hand, the treat, the bowl and
the cardboard box are props. For each hand, record in the rig a named anchor
point (`hold-near`, `hold-far`) where a held prop attaches.

## Poses

Each pose is a JSON over the master, never a redrawing:

| Pose               | Used in                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------- |
| `stand`            | rest pose                                                                                               |
| `walk-a`, `walk-b` | slow, small steps (two-frame walk like the cats)                                                        |
| `touch-nose`       | scene 2: feels for glasses on her nose, squinting                                                       |
| `pat-spot`         | scene 2: pats the empty spot on the dresser top                                                         |
| `bend-down`        | scene 2: bends by the dresser; also reused to stroke a cat (scene 3) and to set the bowl down (scene 5) |
| `take`             | scene 2: one hand held low and open to take the glasses from a cat                                      |
| `delighted`        | scene 3: glasses on, both hands up a little, eyes closed, smile                                         |
| `reach-up`         | scene 3: arm up and to the side, opening a curtain / the window                                         |
| `pocket`           | scene 6: near hand in the apron pocket                                                                  |
| `give`             | scene 6: near hand held out low with a treat                                                            |
| `carry`            | scene 7: both arms forward holding a box at chest height                                                |
| `place-high`       | scene 7: both arms up and forward, placing the box on the windowsill                                    |

If a pose cannot be reached by rotating, moving and scaling the parts, change
the rig (split a part, move a pivot) rather than redraw the pose, and say so
in the report.

## Deliverables, all inside `art/helenka/`

- `helenka.svg`: the master.
- `poses/helenka-<pose>.json` for every pose above.
- `export/helenka/`: `parts/`, `rig.json`, `poses.json` and the verification
  renders, in exactly the format `art/cats/export/<cat>/` has, so the game's
  existing rig loader reads it unchanged (plus the two `hold-*` anchors; say
  in the report where you put them in `rig.json`). The export is done only
  when the renders rebuilt from the exported files match the SVG renders.
- Build scripts here. You may copy and adapt the scripts from `art/cats/`
  into this folder; do not edit anything in `art/cats/` or `art/room/`. One
  command (`build.sh`) rebuilds everything from the master.
- `out/`: a contact sheet of all poses; every pose at phone size; and
  composed previews of her standing in the room with both cats in sunny and
  evening light at 1280×800, 812×375 and 375×667 (compose with your own
  script here, reading `art/room/` and `art/cats/` without changing them).
- `REPORT.md`: what was made, how many render–look–critique rounds each
  picture took, an honest verdict, known weaknesses, and anything in the
  cats' export format that did not fit a human figure.

## Limits

- Write only inside `art/helenka/`. Never use git. Do not change `roles/`,
  `why/`, game code, `art/cats/` or `art/room/`.
- Free tools only: hand-written SVG, `resvg`, `magick`, `ffmpeg`, `python3`
  (standard library). No network, no downloaded art, no image generation.
- Never read `.env` or `voice-samples/`.
- No real names or other personal data anywhere.

## Done means

Every deliverable exists, `build.sh` exits 0 from a clean `export/` and
`out/`, each picture went through the render–look–critique loop for real (you
viewed the PNGs as images), and `REPORT.md` says what is still weak.
