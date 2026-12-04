# Art guide

How pictures for the game are made. Every picture is code: hand-written SVG
plus small scripts. Nobody retouches the art by hand afterwards, so what the
artist delivers is what the child sees.

## The loop — never skip it

SVG that reads well as code often looks wrong as a picture.

1. Write or change the SVG.
2. Render it (`tools/art/render.sh`).
3. Open the PNG and look at it. Judge the picture, not the code.
4. Write a short honest critique: what a stranger would see, what is ugly,
   stiff, off-balance or unreadable when small.
5. Fix and repeat. At least three full rounds per character or scene; stop
   only when another round would not visibly improve it.

Check every time:

- Is the silhouette readable when filled black?
- Is the face readable at phone size (`out/sheet-phone.png`)?
- Are the eyes alive (highlight, slight asymmetry allowed)?
- Is a cat a cat at first glance — not a bear, fox or dog?
- Is everything warm and friendly, never creepy, sharp or dirty?
- Do rig parts overlap cleanly, with no gaps when rotated?
- Do characters stand out against the room, the black cat especially?

## Style

- Picture-book cut-out: flat, soft shapes, rounded corners, few details,
  slightly oversized heads and eyes, short limbs. Warm and calm.
- No outlines around everything; separate shapes by tone. One slightly darker
  tone for shading, one lighter for highlights.
- No gradients heavier than a gentle two-stop, no filters, no blur, no
  `<image>`, no text and no fonts. (A light overlay or a sun patch may use one
  soft gradient with transparency.)
- A limited palette per character (5–7 colours), listed in a comment at the
  top of its file.
- Art must stay readable on a light and on a dark background.
- Everything is original: no downloaded art, no tracing of existing
  characters, no image-generation services.

## Characters are rigs

The game animates characters by rotating and moving separate parts, like paper
puppets. Each character is one master SVG built from named groups:

- `<g id="…" data-pivot="x,y">` per movable part, nested so that a parent's
  motion carries its children (ears inside head, head inside body).
- `data-pivot` is the joint in the group's own drawing coordinates. Parts
  extend past the joint under their parent, so no gap opens when they rotate.
- Draw order is z-order: far legs first, then tail, body, near legs, head.
- Side or three-quarter view facing right; the game mirrors it for left.
- Eye and mouth variants are separate groups; exactly one of a set is visible.
- Poses are never redrawn. A pose is a small JSON of per-part rotation,
  translation and scale, applied to the master by a script.

## Scenes are layers

A scene is a background plus separate props plus light overlays. Anything the
child can tap, or that moves or changes state, is its own file; each state
(open/closed, upright/fallen) is its own drawing. A layout file says where each
prop sits and whether it is in front of or behind the characters.

Everything important and every tappable object stays inside the game's safe
area; the bleed around it must look finished but hold nothing essential. The
safe-area size comes from `src/game/layout.ts`.

The world grows with the screen shape, so no background is ever tall or wide
enough for every device. A background and each light overlay therefore end in
one flat colour along their top and bottom edges, and every one of their rows
stops changing before it reaches the left and right edges. The layout file
records their bounds, the top and bottom edge colours and the width of the
unchanging side margin. Above and below the bounds the game paints the recorded
edge colour; left and right of the bounds it stretches the outermost column of
pixels. So the scene looks finished on any screen.

## Scale

Character and scene sizes are in design pixels of the safe area. The standing
height of each character is recorded as `standingHeight` in its exported
`rig.json`: the height of the stand pose from the ground line to the top of the
ears, in design pixels. New art is drawn to match the existing characters,
which are the scale reference.

## Game export

For each character the export script writes, under
`art/<group>/export/<name>/` (the cats live in `art/cats/`):

- one trimmed PNG per part,
- `rig.json`: parts with parent, z-order, pivot, origin and size, plus the
  variant sets, the ground line and the standing height,
- `poses.json`: every pose relative to the rest pose; parts marked `front` are
  drawn after their siblings under the same parent, in the order their entries
  appear in the pose,
- a verification render of every pose rebuilt from those files alone. The
  export is done only when these match the SVG renders; the build fails when
  they differ by more than anti-aliasing.

## Free tools only

Hand-written SVG, resvg, ImageMagick, ffmpeg and python3 (standard library).

Use Blender selectively when it helps the artist achieve a specific result,
such as coordinating a cat's paws, body and tail through a jump. For simple
motions that the existing rig already supports, animate the rig in Phaser.
Judge the result in the game's camera at phone size.

For the standalone [box jump comparison](../../preview/jump/README.md), the
project owner requested a Blender take of Naval jumping into the box. The
artist animates the existing illustrated parts in Blender and packs the
rendered frames with Pillow for playback in Phaser. The editable scene and
reproduction instructions live in [art/cats/blender-jump](../../art/cats/blender-jump/README.md).
