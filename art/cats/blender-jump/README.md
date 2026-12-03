# Naval's box jump in Blender

Open `naval-box-jump.blend` in Blender 5.3. The orthographic scene contains
Naval's original cutout artwork as packed textures and 18 frames of keyed
poses. Scrub the timeline to see the gather, push, tuck, reach and landing.
Phaser supplies the path through the room and draws the cardboard rim.

Run the commands below from the repository root with Blender 5.3 and Python
with Pillow installed. To reproduce the delivered poses from the original rig,
generate the scene and render its frames into a fresh output directory.

```sh
jump_output=$(mktemp -d /tmp/naval-jump.XXXXXX)
blender -b -P art/cats/blender-jump/author_jump.py -- "$PWD" "$jump_output"
python3 art/cats/blender-jump/pack_jump.py "$jump_output"
```

After editing the saved scene, render and pack it directly. The packer reads
the 18 PNGs numbered `jump-0001.png` through `jump-0018.png`.

```sh
jump_output=$(mktemp -d /tmp/naval-jump.XXXXXX)
mkdir "$jump_output/frames"
blender -b art/cats/blender-jump/naval-box-jump.blend -o "$jump_output/frames/jump-" -a
python3 art/cats/blender-jump/pack_jump.py "$jump_output"
```

The preview loads `naval-box-jump.png` and `naval-box-jump.json` from
`art/cats/blender-jump/export/`. The Blender scene and scripts are development
sources.
