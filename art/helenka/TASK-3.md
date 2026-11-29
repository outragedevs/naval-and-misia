# Task 3: Mrs Helenka, two build fixes after review

Folder for this task: `art/helenka/`. Write only here. Do not change how she
is drawn or how any pose looks.

## 1. Keep the previous export recoverable if the installer is killed

`build.sh` moves `export/` into the staging directory and installs the new
one; if the installer is killed in between (reproduced: exit 137), the shell's
cleanup deletes the staging directory and with it the last good export. Make
the swap so that at every moment either the old or the new export is in place
or recoverable: never delete a directory that still holds the only copy of the
previous export, and let the next `build.sh` run restore it if `export/` is
missing. Keep it simple.

## 2. Check each part in each pose, in both glasses states

The whole-pose comparison misses wrong transforms on small or hidden parts,
and the isolated part check only runs in the rest pose. Reproduced on a
scratch export: `mouth-o` moved 12 design pixels in `touch-nose`, and the
glasses moved 36 pixels in `bend-down`, both passed (the mouth was hidden in
the composite, the glasses were off in the checked render). Compare the parts
in isolation in every pose, including every member of the variant sets
(glasses on and off, each eye and mouth variant), so both changes fail the
build. Prove it with exactly these two changes in a scratch copy and say so in
the report. Keep the build time reasonable.

## Done means

`./art/helenka/build.sh` exits 0 from a clean `export/` and `out/`; killing
the installer mid-swap in a scratch copy leaves the previous export in place
or restored by the next run; the two wrong transforms fail the build;
`REPORT.md` is updated.

## Limits

As in `TASK.md`: write only inside `art/helenka/`, never use git, free tools
only, no network, never read `.env` or `voice-samples/`, no personal data.
