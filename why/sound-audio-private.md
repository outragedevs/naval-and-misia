# Why the generated audio is kept in a private repository

**Decision:** the generated audio files (masters and their `manifest.json`)
live in a separate private repository, checked out at `sound/audio/`, which
this repository ignores. This repository holds everything needed to make them
again: the role, the generation script, the cue list, the settings and the
guide.

**Why:** this repository is public and MIT-licensed, which lets anyone
redistribute and sublicense every file in it. The terms of the generation
service allow generated sound effects inside a game but not their
distribution as standalone audio files or as part of a sound library. Raw
effect files in a public MIT repository would be exactly that. Generated
speech carries no such restriction in the terms read so far, but it stays
with the effects until the project owner has checked the terms in full.

**So:** never commit generated audio here, and never place it under a licence
that allows redistribution. The game build takes the accepted sounds from
`sound/audio/`; how the published game gets them is decided when the game's
audio loading is written. Changing this needs the project owner's decision.
