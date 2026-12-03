#!/bin/sh
# Build and validate fresh art before publishing any game-facing file.
set -eu
room=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
# Only one review may run at a time, or two runs could interleave their
# installs: an atomic mkdir lock with the owner's PID, released on exit. A
# lock whose owner is gone may be taken over, guarded by a second mkdir.
lock=$room/.review.lock
owned= stage=
# Cleanup only warns: under set -e a failing command in the EXIT trap would
# turn a finished, installed review into a failed one.
cleanup() {
  # A failed rollback leaves the stage, which then holds the only old copy.
  if [ -n "$stage" ] && [ ! -e "$stage/keep" ]; then
    rm -rf "$stage" || echo "review.sh: could not remove $stage" >&2
  fi
  if [ -n "$owned" ]; then
    rm -rf "$lock" || echo "review.sh: could not remove $lock" >&2
  fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
locked() {
  echo "review.sh: another review is running (lock $lock, PID ${1:-unknown}); remove the lock only if no review runs" >&2
  exit 1
}
if ! mkdir "$lock" 2>/dev/null; then
  pid=$(cat "$lock/pid" 2>/dev/null || true)
  # An empty PID means the owner is still writing it: treat the lock as held.
  { [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; } || locked "$pid"
  mkdir "$lock/takeover" 2>/dev/null || locked "$pid"
  # Recheck under the guard: the lock may have been replaced meanwhile.
  [ "$(cat "$lock/pid" 2>/dev/null || true)" = "$pid" ] || { rmdir "$lock/takeover"; locked; }
  echo "review.sh: taking over stale lock of PID $pid" >&2
  rm -rf "$lock"
  mkdir "$lock" 2>/dev/null || locked
fi
owned=1
echo $$ >"$lock/pid"
stage=$(mktemp -d "$room/.review.XXXXXX")
mkdir -p "$stage/room/bg" "$stage/room/props" "$stage/room/light"
ln -s "$room/../cats" "$stage/cats"
cd "$stage/room"
python3 "$room/draw.py"
python3 "$room/compose.py"
"$room/../../tools/art/render.sh" comp/comp-morning.svg comp/comp-sunny.svg comp/comp-evening.svg comp/*-safe.svg comp/*-wide.svg
resvg --zoom 2 comp/box-tail.svg out/box-tail.png
for spec in 'full 590x295' 'safe 460x288' 'wide 540x250'; do
  set -- $spec
  suffix="-$1"
  [ "$1" != full ] || suffix=''
  magick montage "out/comp-morning${suffix}@1x.png" "out/comp-sunny${suffix}@1x.png" "out/comp-evening${suffix}@1x.png" -tile 1x -geometry "$2+0+3" "out/review-$1.png"
done
# Remove file timestamps inherited by ImageMagick when resizing PNGs.
magick mogrify -define png:exclude-chunks=date,time out/sheet-phone.png
magick out/sheet-phone.png -resize 1200x -define png:exclude-chunks=date,time out/phone-overview.png
for crop in tall extreme ultrawide; do
  width=375
  tile=3x1
  [ "$crop" != ultrawide ] || { width=1280; tile=1x3; }
  for state in morning sunny evening; do
    resvg --width "$width" "comp/comp-$state-$crop.svg" "out/comp-$state-$crop.png"
  done
  magick montage "out/comp-morning-$crop.png" "out/comp-sunny-$crop.png" "out/comp-evening-$crop.png" -tile "$tile" -geometry +2+0 "out/review-$crop.png"
done

python3 "$room/review-held.py"

mkdir "$stage/old"
# Roll back earlier renames if a later installation fails.
trap '' HUP INT TERM
python3 - "$room" "$stage/old" "$stage/keep" <<'PY'
from pathlib import Path
import sys

room, backup, keep = map(Path, sys.argv[1:])
saved, installed = [], []
try:
    for name in ('comp', 'out', 'bg', 'light', 'props', 'layout.json'):
        target = room / name
        if target.exists():
            target.rename(backup / name)
            saved.append(name)
        Path(name).rename(target)
        installed.append(name)
except BaseException:
    try:
        for name in reversed(installed):
            (room / name).rename(name)
        for name in reversed(saved):
            (backup / name).rename(room / name)
    except BaseException:
        keep.touch()
        print(f'rollback failed; old outputs are in {backup}', file=sys.stderr)
    raise
PY
