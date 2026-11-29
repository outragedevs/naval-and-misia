#!/bin/sh
set -eu
out=out
mkdir -p "$out"
if [ "$#" -eq 0 ]; then set -- posed/*.svg both.svg; fi
# The sheets show only the cat poses rendered in this call, Misia's before Naval's.
misia= naval=
for f in "$@"; do
  n=$(basename "$f" .svg)
  resvg --zoom 2 "$f" "$out/$n@2x.png"
  resvg "$f" "$out/$n@1x.png"
  case $n in
    misia-*) misia="$misia $n" ;;
    naval-*) naval="$naval $n" ;;
  esac
done
[ -n "$misia$naval" ] || exit 0
for spec in '2 sheet #f3e2c7' '1 sheet-game #f3e2c7' '1 sheet-dark #3a2f2a'; do
  set -- $spec
  files=
  for n in $misia $naval; do files="$files $out/$n@${1}x.png"; done
  # shellcheck disable=SC2086 # pose names contain no spaces
  magick montage $files -background "$3" -tile 5x -geometry +4+4 "$out/$2.png"
done
magick "$out/sheet-game.png" -resize 50% -define png:exclude-chunks=date,time "$out/sheet-phone.png"
