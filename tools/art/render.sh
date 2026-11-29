#!/bin/sh
# Render SVG files to PNG and build contact sheets for visual review.
# Usage: render.sh file.svg [file.svg ...]  (writes into ./out)
#
# Writes <name>@1x.png and <name>@2x.png for each given SVG plus sheet.png,
# sheet-game.png and sheet-phone.png made from exactly these renders. Other
# files in out/ are left alone.
#
# Guarantees: duplicate file names, an out that is not a writable directory,
# a target path that is not a regular file, and any failed render or sheet
# all stop the script before out/ is changed. Not guaranteed: publishing is
# one rename per file, not one atomic step, so a change to out/ by something
# else while this runs, a locked target file, or a kill during the final
# move can leave a mix of old and new files. out/ is disposable review output;
# rerun to fix it.
set -eu
[ "$#" -gt 0 ] || { echo "usage: $0 file.svg [file.svg ...]" >&2; exit 2; }
fail() { echo "render.sh: $*" >&2; exit 1; }
out=out
if [ -e "$out" ] && [ ! -d "$out" ]; then fail "$out exists but is not a directory"; fi
mkdir -p "$out"
{ [ -w "$out" ] && [ -x "$out" ]; } || fail "$out is not writable"
# Rename can replace a regular file but not, for example, a directory.
check() {
  if { [ -e "$out/$1" ] || [ -L "$out/$1" ]; } && { [ ! -f "$out/$1" ] || [ -L "$out/$1" ]; }; then
    fail "$out/$1 exists but is not a regular file"
  fi
}
seen=/
for f in "$@"; do
  n=$(basename "$f" .svg)
  case $seen in */"$n"/*) fail "two inputs are named $n.svg; their renders would overwrite each other" ;; esac
  seen=$seen$n/
  check "$n@1x.png"
  check "$n@2x.png"
done
for t in sheet.png sheet-game.png sheet-phone.png; do check "$t"; done
tmp=$(mktemp -d "$out/.render.XXXXXX")
trap 'rm -rf "$tmp" || echo "render.sh: could not remove $tmp" >&2' EXIT
trap 'exit 1' HUP INT TERM
for f in "$@"; do
  n=$(basename "$f" .svg)
  resvg --zoom 2 "$f" "$tmp/$n@2x.png"
  resvg "$f" "$tmp/$n@1x.png"
done
magick montage "$tmp"/*@2x.png -background '#f3e2c7' -geometry +24+24 -tile 4x "$tmp/sheet.png"
magick montage "$tmp"/*@1x.png -background '#f3e2c7' -geometry +12+12 -tile 4x "$tmp/sheet-game.png"
magick "$tmp/sheet-game.png" -resize 50% "$tmp/sheet-phone.png"
mv -f "$tmp"/*.png "$out/"
echo "sheets written to $out/"
