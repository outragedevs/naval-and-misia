# Task 2: three new cat poses and a mouth anchor for scene 2

Folder for this task: `art/cats/`. Write only here. Do not change how the cats
are drawn, and do not change any existing pose: every existing export file
except `rig.json` and `poses.json` must stay byte-identical, and the existing
poses inside `poses.json` must keep their values.

## What the game needs

Scene 2 of the scenario ("Glasses"): Naval pushes a basket aside, Misia
reaches under the dresser, comes out with Mrs Helenka's glasses in her mouth
and carries them to her. While the child does nothing, the companion cat looks
at the dresser as a hint. Today the game uses stand-ins: `eat` for reaching
under the dresser, a turn plus ear twitch for the look, and the glasses glued
to the middle of the muzzle part.

Either cat may get any pose, so make each of the following for **both** cats.

1. **`reach-under`**: the cat crouches low on its front legs, chest near the
   floor, head stretched forward and down as if peering and reaching under low
   furniture, one front paw reaching forward along the floor, hindquarters a
   little higher, tail relaxed. It must read at a glance as "reaching under
   something", not as eating or sleeping. The ground line stays where it is.
2. **`carry`**: a standing pose the walk can blend with: head up and slightly
   proud, mouth closed as if holding something light, tail up. Also
   **`carry-walk-a`** and **`carry-walk-b`**: the two walk frames with the same
   head and mouth, so the cat can walk while carrying.
3. **`look`**: standing or sitting still (choose what reads better and say
   which), head clearly turned towards something beside it at floor-to-knee
   height, ears pricked forward, eyes wide (use the existing eye variant if
   there is one that fits), body calm. The difference from `stand` must be
   visible at the size the cat has on a phone in landscape.
4. **Mouth anchor**: add `anchors` to each cat's `rig.json`, in the same form
   Mrs Helenka's rig uses for `hold-near` and `hold-far` (see
   `art/helenka/export/helenka/rig.json` and how `art/README.md` describes
   it): one anchor named `mouth`, attached to the head part that carries the
   mouth, placed where a small object held in the mouth sits (just in front of
   and below the nose, at the lips). It must follow the head in every pose.
   Check it by rendering a small placeholder dot at the anchor in `carry`,
   `carry-walk-a`, `carry-walk-b`, `stand` and `reach-under` in the review
   sheet (review sheet only, never in the export).

## Done means

- `./art/cats/build.sh` exits 0 from a clean `export/` and `out/`, including
  the existing checks, extended to the new poses and to the anchor.
- `poses/` holds the new pose files for both cats; `export/<cat>/poses.json`
  holds the new poses; `export/<cat>/rig.json` holds `anchors.mouth`.
- Nothing else in `export/` changed (prove it with checksums before and after
  and say so in the report).
- Every new pose went through the render–look–critique loop of the art guide,
  for both cats, also at small size.
- `REPORT.md` in `art/cats/` says what was made, how many rounds each pose
  took, an honest verdict and the known weaknesses.

## Limits

Write only inside `art/cats/`, never use git, free tools only, no network,
never read `.env` or `voice-samples/`, no personal data.
