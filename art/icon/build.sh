#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p export out
tmp=$(mktemp -d out/.build.XXXXXX)
trap 'rm -rf "$tmp"' EXIT
cp icon.svg export/favicon.svg
python3 - "$tmp/mask.svg" <<'PY'
import sys
import xml.etree.ElementTree as ET
ET.register_namespace('', 'http://www.w3.org/2000/svg')
tree = ET.parse('icon.svg')
tree.find('.//*[@id="pair"]').set('transform', 'translate(256 256) scale(.70) translate(-252 -251)')
tree.write(sys.argv[1], encoding='utf-8')
PY
render() {
  resvg --width "$2" "$1" "$3"
  test "$(magick identify -format '%wx%h:%[opaque]' "$3")" = "${2}x${2}:True"
}
for n in 512 192; do render icon.svg "$n" "export/icon-$n.png"; done
render "$tmp/mask.svg" 512 export/icon-maskable-512.png
render icon.svg 180 export/apple-touch-icon.png
render export/favicon.svg 32 export/favicon-32.png
for n in 96 48; do render icon.svg "$n" "$tmp/$n.png"; done
# Require even the outermost ear and whisker inside the maskable safe disk.
magick export/icon-maskable-512.png -depth 8 rgb:- | python3 -c '
import sys
p=sys.stdin.buffer.read()
bg=p[:3]
assert len(p)==512*512*3
for i in range(0,len(p),3):
    if p[i:i+3]!=bg:
        y,x=divmod(i//3,512)
        if (abs(x+.5-256)+.5)**2+(abs(y+.5-256)+.5)**2>204.8**2:
            sys.exit("Art outside maskable safe circle")
'
for crop in circle round; do
  case "$crop" in
    circle) shape='circle 255.5,255.5 255.5,0';;
    round) shape='roundrectangle 0,0 511,511 110,110';;
  esac
  magick export/icon-maskable-512.png \( -size 512x512 xc:black -fill white -draw "$shape" \) -alpha off -compose CopyOpacity -composite -resize 96x96 "$tmp/$crop.png"
done
for mode in light dark; do
  case "$mode" in light) bg='#f8f4ed';; dark) bg='#292932';; esac
  magick -size 812x544 xc:"$bg" \
    export/icon-512.png -geometry +16+16 -composite \
    export/icon-192.png -geometry +562+30 -composite \
    "$tmp/96.png" -geometry +562+242 -composite \
    "$tmp/48.png" -geometry +690+266 -composite \
    "$tmp/circle.png" -geometry +550+378 -composite \
    "$tmp/round.png" -geometry +671+378 -composite "$tmp/$mode.png"
done
magick "$tmp/light.png" "$tmp/dark.png" -append out/sheet.png
