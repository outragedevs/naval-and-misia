#!/bin/sh
# Build in isolation; install the game export last.
cd "$(dirname "$0")" || exit 1
export PYTHONDONTWRITEBYTECODE=1
set -eu
# Lock the build directory itself: its inode survives every output rename.
# flock is tied to the open file description shared with this shell, not
# to a PID file. Even SIGKILL leaves no takeover marker to recover.
exec 9<.
python3 - <<'PYLOCK'
import fcntl, sys

try:
    fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit("build.sh: another build is running here")
PYLOCK
stage=
# Cleanup only warns: under set -e a failing command in the EXIT trap would
# turn a finished, installed build into a failed one.
cleanup() {
  # A failed rollback leaves the stage, which then holds the only old copy.
  if [ -n "$stage" ] && [ ! -e "$stage/keep" ]; then
    rm -rf "$stage" || echo "build.sh: could not remove $stage" >&2
  fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
# The export backup is outside the disposable stage. A killed installer
# cannot run rollback; recover its last good export before doing any work.
previous=$PWD/.export.previous
if [ -d "$previous" ]; then
  if [ -d export ]; then rm -rf "$previous"; else mv "$previous" export; fi
fi
# The stage lives here so that installing is a rename on the same filesystem.
stage=$(mktemp -d "$PWD/.build.XXXXXX")
work=$stage/art/helenka
mkdir -p "$work/out/.tmp" "$stage/old" "$stage/tmp"
export TMPDIR="$stage/tmp" MAGICK_TEMPORARY_PATH="$stage/tmp"
ln -s "$PWD/../../tools" "$stage/tools"
for dir in cats room; do ln -s "$PWD/../$dir" "$stage/art/$dir"; done
cp ./*.py helenka.svg "$work/"
cp -R poses "$work/"
(
  cd "$work"
  python3 preview.py
  python3 export.py
  python3 verify.py
  python3 check.py
  magick montage export/helenka/verify/*.png -background "#f3e2c7" -tile 5x -geometry 175x+2+2 out/export-check.png
  rm -rf out/.tmp
) 9<&-  # Private rendering must not retain the lock if the shell dies.
# Publish export last. A rename error rolls back all three outputs; after
# SIGKILL only the game export needs recovery (previews can be rebuilt).
trap '' HUP INT TERM
python3 - "$work" "$stage/old" "$stage/keep" "$previous" <<'PY'
from pathlib import Path
import os, sys

work, backup, keep, previous = map(Path, sys.argv[1:])
saved, installed = [], []
try:
    for name in ('posed', 'out', 'export'):
        if os.path.lexists(name):
            destination = previous if name == "export" else backup / name
            Path(name).rename(destination)
            saved.append((name, destination))
        (work / name).rename(name)
        installed.append(name)
except BaseException:
    try:
        for name in reversed(installed):
            Path(name).rename(work / name)
        for name, destination in reversed(saved):
            destination.rename(name)
    except BaseException:
        keep.touch()
        print(f'rollback failed; inspect {backup} and {previous}', file=sys.stderr)
    raise
PY
# Both renames completed; export/ now contains the verified replacement.
rm -rf "$previous" || echo "build.sh: leaving old export backup at $previous" >&2
