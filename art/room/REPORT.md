# Task 2 — carrying Helenka’s glasses

**Verdict: ready for art review at scale 1.** Misia bites the hooked end of one red temple. The near lens hangs lower than the bite point, with the smaller far lens turned away. Helenka can pinch the same end without covering either lens. The red matches the floor and worn glasses (#d74638); the warm dark rims and clear lens openings retain their family resemblance.

## Asset and placement

- `draw.py` generates `props/glasses-held.svg` at 81 × 62 room units. In `layout.json`, `held.glasses-held.grip = [5, 7]` is measured from the SVG's top-left corner. For a right-facing actor, place that point on the lip or between the fingers. Mirror the grip with the artwork for left-facing use.
- This is not a placed or tappable room prop. No game code was changed.
- Run `sh review.sh` here. Its new review-only step produces [the isolated prop at 6×](out/glasses-held-large.png), [the two 1:1 contact studies](out/glasses-held-context.png), and [the same crops at phone scale](out/glasses-held-phone.png) (30%, equivalent to 384 pixels across the 1280-unit safe area). Misia is assembled from her exported rest-pose parts; Helenka uses her exported take-pose verification render. Neither export was modified.

## Three visual rounds

1. The unequal open rims read as glasses at hand size. At the muzzle, hiding the whole tip behind the cat made the arm emerge from her chin. The far arm also met the inside of the rim rather than its hinge.
2. Moved the bite to the lip and layered the earpiece across the mouth. Returned the far arm to the outside hinge. The upper rim still swallowed the little bridge at phone scale, and the hand study cropped the glasses.
3. Separated the rims at the bridge and eased the far temple into its hook. Reframed the hand study to leave space below both lenses. At phone scale the two holes and the carrying angle survive. The black silhouette keeps both holes; the rims have less contrast against dark cloth than against the light room. The small rear hook is not independently legible at every phone size. These are static contact studies, not a test of the animated handoff.

## Preservation checks

Before editing, recorded SHA-256 for all 30 existing SVGs in props/, bg/ and light/, the original layout, and all 18 freshly composed scene SVGs. The final staged build (draw.py → compose.py → review.sh renders and install) exited 0. After installation:

- `shasum -a 256 -c checks/original.sha256`: 30/30 byte-identical.
- `shasum -a 256 -c checks/scenes.sha256`: 18/18 byte-identical, including every morning, sunny and evening crop.
- Removing only the new top-level held key and serializing with the original two-space indent and final newline reproduced the original layout SHA-256: `b11be14fccecbcd61bb68abac46ccf083acd92078e7a22dd080aa85fd809f737` (checks/layout-original.sha256).

The only pre-existing files intentionally edited are draw.py, review.sh and layout.json.

## Task 3 — exact held-glasses contacts

The [1:1 contact study](out/glasses-held-context.png) now rebuilds both actors from their exported rig, pose and textures using Helenka’s read-only compositor. No verification PNG is an input. The grip at (5, 7) meets each posed anchor before cropping or rasterization; coordinates below are in actor-local design units, rounded only for reporting.

| Actor and pose | Exported anchor | Posed point | What the picture shows |
| --- | --- | --- | --- |
| Misia, `carry` | `mouth` | (184.78, 80.74) | The red hook meets the dark lip below the nose. Both rims hang clear of the muzzle. |
| Helenka, `take` | `hold-near` | (376.82, 410.29) | The near hand is the receiving hand: the pose turns its arm, forearm and wrist towards the handoff. The fingers hide the hook; the red arm emerges at their right edge. |

**Verdict:** both contacts work at scale 1. Helenka’s grip is 16.71 units above the former hand-picked spot; no compensating offset was needed. In the [phone crop](out/glasses-held-phone.png) the rims still read as glasses, but individual fingers around the hook cannot be distinguished. One new visual review round; no prop, grip or actor edits. This checks static contact, not motion between poses.

**Clean-build proof:** ran `./review.sh` in a temporary source-only copy under this folder with no initial `out/` or `verify/` directories. Exit 0. Its three held-prop PNGs matched the inspected renders pixel for pixel. Both task 2 manifests passed (30 original SVGs, 18 composed scenes), as did the original layout hash without the held entry. The complete layout and held SVG also matched their pre-task bytes (SHA-256: `40d54ff7276834912f324633f566d33719ab24d0b83fa58298c3a18d1d3a2ac9` and `b9ff95d09c5682b36ffb6e1b74345bb37ef26eccecd0bdd431e4521f0652c4a3`, respectively).
