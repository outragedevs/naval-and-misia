# Task: app icon

Folder for this task: `art/icon/`. Write only here.

## The job

The game becomes an installable web app (home-screen icon on a phone and a
tablet). Draw its icon: both cats, Naval and Misia, close together, heads
only or head and shoulders, friendly, readable at 48 px on a home screen. Use
the cats exactly as they are drawn in `art/cats/` (same shapes, colours and
faces; reuse their master SVG shapes rather than redraw them) on a warm, plain
background from the room's palette. No text, no letters.

## Deliverables, all inside `art/icon/`

- `icon.svg`: the master, square.
- `export/`:
  - `icon-192.png`, `icon-512.png`: full-bleed square, opaque (purpose `any`).
  - `icon-maskable-512.png`: opaque, full-bleed background, everything that
    matters inside the centred circle of 80 % of the width (Android crops it
    to a circle, squircle or rounded square).
  - `apple-touch-icon.png`: 180×180, opaque, no rounded corners (iOS rounds).
  - `favicon.svg` and `favicon-32.png`.
- `build.sh`: one command that rebuilds every export from the master and
  checks sizes and opacity (no transparent pixel in the opaque files).
- `out/`: a sheet showing the icon at 512, 192, 96 and 48 px, and the
  maskable icon cropped to a circle and to a rounded square, on a light and a
  dark background. Look at it as an image and fix what does not read.
- `REPORT.md`: what was made, how many render–look–critique rounds, honest
  verdict, weaknesses.
- Add `art/icon/out/` to nothing yourself: say in the report which paths
  should be git-ignored.

## Limits

- Write only inside `art/icon/`. Never use git. Do not change `roles/`,
  `why/`, game code or other art folders (read `art/cats/` and `art/room/`).
- Free tools only: hand-written SVG, `resvg`, `magick`, `python3` (standard
  library). No network, no downloaded art, no image generation.
- Never read `.env` or `voice-samples/`.
- No real names or other personal data anywhere.

## Done means

Every deliverable exists, `./art/icon/build.sh` exits 0 from a clean
`export/` and `out/`, the sheet was viewed as an image, and `REPORT.md` says
what is still weak.
