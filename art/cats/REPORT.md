# Scene 2 cats — artist handoff

**Verdict: ready for scene review.** Both cats can reach under the dresser, stand or walk with the glasses, and look toward the clue without moving their feet. No master artwork or existing pose was redesigned.

Final poses, phone scale and silhouettes: `review/round-6.png`; lip-contact sheet: `out/sheet-mouth.png` (both are local review renders, not committed) · [Round-by-round critiques](review/notes.md)

| Pose | Misia | Naval | What to look for |
|---|---:|---:|---|
| reach-under | 6 rounds | 6 rounds | Open eyes and low chin over one probing forepaw. Hips stay above the chest; near toe and hind foot meet the floor. |
| carry | 3 | 3 | Raised chin, closed lip, upright tail. |
| carry-walk-a | 3 | 3 | Same bite and head angle; opposite legs step forward. |
| carry-walk-b | 3 | 3 | Reversed stride, head rotation compensated for body tilt. |
| look | 3 | 3 | Standing keeps feet and torso quiet: the head, forward ears and wide eyes direct attention without suggesting a sit interaction. |

Rounds 4–6 repeat the accepted carry and look poses as references while refining the reach. Both rigs expose `anchors.mouth` on the mouth part, in design units relative to its pivot. The lip sheet shows stand, reach, carry, walk A and walk B, left to right. No game image contains the dot.

## Verification

Ran `./art/cats/build.sh` from the repository root with neither export/ nor out/ present: **exit 0**. All 30 poses passed the existing source/export, per-part, stacking and ground checks. The largest whole-pose difference among the new frames was 12 pixels at 2× (Misia, carry-walk-a; existing tolerance 64). The anchor check also compared the transformed export point with the lip in every posed source drawing. [Build measurements](review/build.log)

- [Before](review/before.sha256) and [after](review/after.sha256): all **50 original part PNGs** match SHA-256 byte for byte. Of the 54 files originally present, only the four allowed JSON files changed.
- After removing the new keys, both original rigs and all **20 original pose entries** exactly equal their input values.
- No verification PNGs were present in the input checkout. Rebuilt the old 20 from the original exports before editing; all [20 hashes](review/legacy-verify.sha256) match the final rebuild. Ten additional verification images cover the new poses.

## Limits to judge in the room

Misia's foreleg loses contrast on dark brown; keep the probing toe against the lighter floor if possible. The fixed three-quarter face makes the look a downward sideways inclination, not a full profile. The dot checks the grip point, not the glasses' rotation, layering or clearance under the actual dresser. Those still need a scene-level check.
