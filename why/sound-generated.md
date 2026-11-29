# Why the sound is generated, unlike the art

**Decision:** the narrator's voice and the sound effects are generated with a
speech and sound-effect service, using the project owner's own account. No
downloaded sounds, no sound libraries and no music from elsewhere.

**Why:** the art can be written as text (SVG) with free tools; sound cannot. A
warm narrator voice in Polish and believable purring are beyond what free
synthesis delivers, and the project has no human voice actor or recordist.
Generating from a written cue list keeps the sound reproducible in the same
spirit as the art: the cue text, the voice and the settings are in the
repository, so anyone can see how each file was made. Downloaded sounds would
bring unclear licences into an MIT project.

**So:** generate only from the cue list and the settings file. Every take
spends the owner's credits, so the number of takes is limited in the settings,
per generated file (a cue with N variants has N files). A file made from
inputs that have since changed, a file that does not match its manifest
entry, and a file whose takes were all unusable are reported rather than
regenerated on their own; `--force` needs the files named with `--id`, and it
replaces an existing master only with a take that passed every check.
The generated audio itself is not in this repository: see
`why/sound-audio-private.md`.
