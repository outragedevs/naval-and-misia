# Task 3: make the held-glasses review picture self-contained and exact

Folder for this task: `art/room/`. Write only here. This is a fix of task 2
(`TASK-2.md`); the prop `props/glasses-held.svg`, its grip in `layout.json`
and everything else that task 2 left byte-identical must stay byte-identical.

## What is wrong

1. `review-held.py` reads `art/helenka/export/helenka/verify/take.png`. That
   file is a local render of the Helenka build and is not in git, so on a fresh
   checkout `review.sh` fails. The room build must run on its own
   (`art/README.md`, the part about each folder's build).
2. The context picture places the glasses at hand-picked coordinates
   (`(378, 427)` for Mrs Helenka, mouth joint plus `(3, 4)` for the cat)
   instead of the exported hold points. In `take`, Mrs Helenka's `hold-near`
   anchor lies about 17 units above the hand-picked spot, so the picture does
   not check what the game will show.

## What to do

- Compose Mrs Helenka's `take` frame inside `review-held.py` (temporary
  directory, as for the cat) from files that are in git only: her exported
  `rig.json`, `poses.json` and part textures under
  `art/helenka/export/helenka/` (read only). Apply the pose the way the rig
  format describes it (`art/README.md`); if the helper code of `art/helenka/`
  can be imported read-only without writing there, that is fine too.
- Put the glasses' grip exactly on the exported anchors: `anchors.mouth` of
  the cat's `rig.json` (cat in `carry`, apply that pose from `poses.json`) and
  the anchor of Mrs Helenka's rig the `take` pose holds with (`hold-near` or
  `hold-far`: say which and why). No hand-picked offsets.
- Look at the result. If the glasses now sit wrong in the hand or the mouth,
  say so plainly in the report with the numbers; do not move the prop's grip
  or anyone's anchor to hide it, and do not change anything outside
  `art/room/`.

## Done means

- From a state where `art/helenka/export/helenka/verify/` and every `out/`
  folder do not exist, `./review.sh` in `art/room/` exits 0. Prove it by
  running it with that folder temporarily unavailable to your script (for
  example by pointing the script at a copy of the tracked files in a temporary
  directory); never delete or move anything outside `art/room/`.
- The checksums of task 2 still hold (existing props, backgrounds, light,
  composed scenes, `glasses-held.svg`).
- `REPORT.md` has a short section for this task: what changed, the anchor
  used, the verdict on the placement.

## Limits

Write only inside `art/room/`, never use git, free tools only, no network,
never read `.env` or `voice-samples/`, no personal data.
