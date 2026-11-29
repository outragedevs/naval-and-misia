# App icon
     
Two heads on the room’s plain wall colour (#f1dfbd). The visible, open-eyed head groups come directly from the Naval and Misia SVG masters: only their placement, uniform scale and rotation changed, with Misia mirrored to face Naval. No facial features were redrawn.

## Review: three render–look–critique rounds

1. Both cats read at 48 px, but the diagonal felt loose and Misia’s ear came close to Naval’s eye. Enlarged the heads and tilted Naval toward Misia.
2. The tilt made the pair feel closer, but the ear now nicked the lower eye and Naval’s outer cheek sat too close to the edge. Moved Naval slightly inward and Misia lower.
3. The ear now meets the muzzle rather than the eye. All four eyes remain separate at 48 px. The solid silhouette still shows two heads, though the inner ear is partly lost where they touch. During this round a 75% maskable scale failed the safe-circle check; 70% passed and was used for the final visual review.

**Verdict:** ready for project-lead review. Misia’s amber eyes and Naval’s stripes distinguish the cats even when the fine whiskers fade. The 32 px favicon retains the pair, not the small mouth lines. The maskable version looks smaller than the ordinary icon, particularly on a rounded square; this keeps even the ear tips safe. Checked rendered previews, not an installation on a physical device.

## Files and verification

- Square source: `icon.svg`. The six requested exports are in `export/`.
- From the repository root, `./art/icon/build.sh` rebuilt all exports and the sheet with both output directories initially absent. It exited 0, checking the dimensions and opacity of every exported PNG and that every non-background maskable pixel lies inside the centred 80%-diameter circle.
- Viewed `out/sheet.png`: light and dark rows, each with the 512, 192, 96 and 48 px ordinary icons and two 96 px previews of the maskable export (circle, rounded square).
- Ignore `art/icon/out/` only. Keep the master, build script and exports. No ignore rules were changed.
