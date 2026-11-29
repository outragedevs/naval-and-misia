# Task 2: Mrs Helenka, three fixes after review

Folder for this task: `art/helenka/`. Write only here. The owner accepted her
look: do not change how she is drawn or how any pose looks, except where a fix
below needs it.

## 1. Publish the export only after it passed the checks

`build.sh` overwrites `export/helenka/` (the files the game loads) before
`check.py` runs, so a failed build leaves a faulty export behind. Build and
check in a temporary directory inside `art/helenka/` and replace the last good
export only after every check passed, all or nothing, the way
`art/cats/build.sh` does it (read it; do not edit it). A failed build must
leave `export/` exactly as it was.

## 2. Check part colours, not only whole poses

`check.py` compares whole poses with a 5 % tolerance, so a changed fill colour
in one exported part passes (a dress colour changed from `#597d78` to
`#657d78` on the export side alone was not noticed). Add a per-part colour
comparison in the rest pose, as `art/cats/compare.py` does, so such a change
fails the build. Prove it: make that change in a scratch copy, show the build
fails, and say so in the report.

## 3. Glasses must not depend on the pose

`bend-down` is used before she has her glasses (scene 2) and after (stroking a
cat, setting the bowl down), but poses reset the glasses to `glasses-off`.
Make the glasses state independent of the pose: no pose sets the visibility of
the glasses set; the set stays listed in `rig.json → variants` with
`glasses-off` as the default, and the game switches it. Every pose must look
right with glasses on and with glasses off (the glasses follow the head).
Render a sheet of all thirteen poses in both states into `out/`, look at it,
and fix what does not read (for example the hand over the glasses in
`touch-nose`, which is only ever shown without glasses — say so if you leave
it). The same applies to anything else that is a lasting state rather than
part of a pose; say in the report if you find one.

## Done means

`./art/helenka/build.sh` exits 0 from a clean `export/` and `out/`; a failing
check leaves `export/` untouched; the colour change in point 2 fails the
build; both glasses sheets were viewed as images; `REPORT.md` is updated
(what changed, what is still weak).

## Limits

As in `TASK.md`: write only inside `art/helenka/`, never use git, free tools
only, no network, never read `.env` or `voice-samples/`, no personal data.
