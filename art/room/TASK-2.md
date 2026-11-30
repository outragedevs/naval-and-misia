# Task 2: the glasses as a carried object

Folder for this task: `art/room/`. Write only here. Do not change any existing
prop, the background, the light or the layout: every existing file in `props/`,
`bg/` and `light/` must stay byte-identical, and existing entries of
`layout.json` must keep their values.

## What the game needs

In scene 2 of the scenario ("Glasses") Misia comes out from under the dresser
with Mrs Helenka's glasses in her mouth, carries them to her and Mrs Helenka
takes them in her hand before putting them on. Today the game shows the floor
prop `glasses.svg`, scaled down to 0.45, glued to the cat's muzzle and then
floating to the hand. The floor prop is drawn lying flat, seen from above and
in front, which reads wrong in a mouth or a hand.

Make one new prop: **`props/glasses-held.svg`**.

- The same glasses as `glasses.svg` and as the glasses Mrs Helenka wears
  (`art/helenka/`, read only): same red frame, same shape language and line.
- Drawn as held by one temple arm or by the bridge, seen from the side and
  slightly from the front, hanging a little, so that they read as "carried
  glasses" at the size they have next to a cat's mouth and in Mrs Helenka's
  hand. Draw them at their real size in room units, so the game uses scale 1.
- The picture's hold point (where the mouth or the fingers grip) must be
  stated: add it to `layout.json` in the form the layout already uses for a
  prop's reference point; if the layout has no such form for a non-placed
  prop, add an entry `held` with `glasses-held: { "grip": [x, y] }` in the
  prop's own pixel coordinates and describe it in the report.
- It is not placed in the room by default: no change to the composed scenes
  except a review picture.

Render review pictures into the review folder this folder already uses: the
new prop alone, large; and in context at game size, next to a cat's head and
next to Mrs Helenka's hand (use the exported cat and Helenka pictures read
only, for the review pictures only).

## Done means

- The existing build of this folder (`draw.py`, `compose.py`, `review.sh`)
  still runs and exits 0; the new prop is written by the same source as the
  other props, not by hand next to it.
- Nothing existing changed (prove it with checksums before and after and say
  so in the report).
- The prop went through the render–look–critique loop of the art guide, also
  at small size.
- `REPORT.md` in `art/room/` (add a section if the file exists) says what was
  made, how many rounds it took, an honest verdict and the known weaknesses.

## Limits

Write only inside `art/room/`, never use git, free tools only, no network,
never read `.env` or `voice-samples/`, no personal data.
