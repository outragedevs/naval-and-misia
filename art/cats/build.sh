#!/bin/sh
# Rebuild both cats from the shape source: master SVGs, poses, game export,
# verification renders and review sheets, then check the export against the
# source renders. Run from art/cats.
#
# Every step runs in a fresh temporary copy of the scripts. The outputs here
# are replaced only after all steps, including compare.py, have passed, so a
# failed build leaves the committed export untouched. Starting from an empty
# copy also means renamed or deleted poses leave nothing behind.
set -eu
CDPATH='' cd -- "$(dirname -- "$0")"
# Only one build may run in this folder at a time; otherwise two runs could
# interleave their installs. mkdir is atomic, so the lock is a directory that
# records the owner's PID. A lock whose owner is gone may be taken over; the
# takeover itself is guarded by a second mkdir so only one run can win it.
lock=$PWD/.build.lock
owned= stage=
# Cleanup only warns: under set -e a failing command in the EXIT trap would
# turn a finished, installed build into a failed one.
cleanup() {
  # A failed rollback leaves the stage, which then holds the only old copy.
  if [ -n "$stage" ] && [ ! -e "$stage/keep" ]; then
    rm -rf "$stage" || echo "build.sh: could not remove $stage" >&2
  fi
  if [ -n "$owned" ]; then
    rm -rf "$lock" || echo "build.sh: could not remove $lock" >&2
  fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
locked() {
  echo "build.sh: another build is running here (lock $lock, PID ${1:-unknown}); remove the lock only if no build runs" >&2
  exit 1
}
if ! mkdir "$lock" 2>/dev/null; then
  pid=$(cat "$lock/pid" 2>/dev/null || true)
  # An empty PID means the owner is still writing it: treat the lock as held.
  { [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; } || locked "$pid"
  mkdir "$lock/takeover" 2>/dev/null || locked "$pid"
  # Recheck under the guard: the lock may have been replaced meanwhile.
  [ "$(cat "$lock/pid" 2>/dev/null || true)" = "$pid" ] || { rmdir "$lock/takeover"; locked; }
  echo "build.sh: taking over stale lock of PID $pid" >&2
  rm -rf "$lock"
  mkdir "$lock" 2>/dev/null || locked
fi
owned=1
echo $$ >"$lock/pid"
# The stage lives here so that installing is a rename on the same filesystem.
stage=$(mktemp -d "$PWD/.build.XXXXXX")
work=$stage/work
mkdir "$work" "$stage/old"
cp design.py pose.py export.py verify.py compare.py anchors.py render.sh "$work/"
(
  cd "$work"
  mkdir -p poses posed tmp
  export TMPDIR="$PWD/tmp" MAGICK_TEMPORARY_PATH="$PWD/tmp"
  python3 design.py
  python3 export.py
  python3 verify.py
  ./render.sh
  python3 compare.py
  python3 anchors.py
)
# The review renders in out/ are installed with the other outputs, so nothing
# runs after the install that could fail the build. Files in the old out/
# that this build neither renders nor replaces (for example manual renders)
# are carried over; stale pose renders (*@1x.png, *@2x.png) are not.
if [ -e out ] && [ ! -d out ]; then
  echo "build.sh: out exists but is not a directory; move it away and rerun" >&2
  exit 1
fi
for f in out/*; do
  { [ -e "$f" ] || [ -L "$f" ]; } || continue
  n=${f#out/}
  case $n in *@1x.png | *@2x.png) continue ;; esac
  { [ -e "$work/out/$n" ] || [ -L "$work/out/$n" ]; } || cp -Rp "$f" "$work/out/"
done
# All checks passed: swap the fresh outputs in, all or nothing. Old outputs
# move to the stage first and come back if any rename fails.
trap '' HUP INT TERM
python3 - "$work" "$stage/old" "$stage/keep" <<'PY'
from pathlib import Path
import os, sys

work, backup, keep = map(Path, sys.argv[1:])
saved, installed = [], []
try:
    for name in ('poses', 'posed', 'export', 'naval.svg', 'misia.svg', 'both.svg', 'out'):
        if os.path.lexists(name):
            Path(name).rename(backup / name)
            saved.append(name)
        (work / name).rename(name)
        installed.append(name)
except BaseException:
    try:
        for name in reversed(installed):
            Path(name).rename(work / name)
        for name in reversed(saved):
            (backup / name).rename(name)
    except BaseException:
        keep.touch()
        print(f'rollback failed; old outputs are in {backup}', file=sys.stderr)
    raise
PY
