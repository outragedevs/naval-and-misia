# Sound guide

How the sound of the game is made: the narrator's lines and every sound of the
game, the cats, the humans, the objects and the room. Every sound starts as a
written cue and is generated from it; nobody edits audio by hand afterwards.

## What the child hears

- **The narrator** is the only voice that speaks words. Warm, calm and
  unhurried, like a grandparent reading a picture book. Short sentences. The
  narrator never commands, never corrects, never praises a result and never
  asks the child to hurry. In tender moments the narrator sometimes uses the
  diminutive of a cat's name ("Navalek" for Naval, "Misiulka" for
  Misia).
- **The cats** meow, trill and purr; they never speak. Naval is big and calm:
  low, slow, rare. Misia is small and quick: higher, shorter, more often.
- **The humans** mumble. Mrs Helenka's mumbling carries feeling — puzzled,
  searching, delighted, tender — but no word in any language can be made out.
- **Objects** sound soft and small: wood, wool, cardboard, china, cloth.
  Nothing breaks, bangs or crashes. A falling cup clinks and rolls.
- **The room** has a very quiet bed of sound that changes with the light:
  early morning, open window by day, evening.

## Rules for every sound

- Nothing startles. No sudden loud onset, no shrill or harsh tone, no hiss, no
  growl, no alarm-like or buzzer-like sound. Even the gust of wind and the
  startled cat are gentle.
- No sound means "wrong". There is no error sound and no reward jingle.
- Short. A one-shot sound is as long as the action it belongs to. Loops
  (purring, ambience) repeat without an audible seam.
- Sounds that play together must not fight: cat and human voices sit above the
  objects, everything sits above the room bed, the narrator sits above all.
- A sound the child can trigger many times in a row (yarn, cup, head bump)
  gets two or three variants so it does not become a machine.

## The cue list

`sound/cues-preview-1.json` lists every sound the game needs: an `id`, the
`kind` (`speech`, `cat`, `human`, `object`, `ambience`), the scene, whether it
loops, how many variants, and either the exact `text` to speak or a
`description` of the sound. The cue list is written by the project lead and
approved by the project owner. The role does not change wording; if a line
cannot be spoken well, it says so in the report.
A speech cue may also carry `speak`, a respelling sent to the voice when it
mispronounces a word; the line itself (`text`) does not change and is what the
transcription is checked against and the listening sheet shows.
A `cat`, `human`, `object` or `ambience` cue may carry `voice`, the key of a
character voice in `sound/settings.json` (such as `helenka`), together with
`performance`, the text that voice performs through text-to-speech instead of
the sound-effects service: wordless syllables and bracketed audio tags, never
a real word. Both come together or not at all, and a voiced cue does not loop.
The take is not transcribed; it is measured, trimmed and brought to the
loudness target of its kind like any other sound. The `description` stays the
cue's meaning and is what the manifest and the listening sheet show; the
manifest also records the voice, the seed and the performance.

## The loop — never skip it

An agent cannot hear, so it proves what can be measured and leaves the
listening to a person.

1. Generate one take of the cue from its text or description and the settings
   in `sound/settings.json`.
2. Measure it: length, leading and trailing silence, peak, integrated
   loudness, clipping.
3. For speech, transcribe the take and compare it with the cue text word for
   word. A wrong, missing or added word fails the take.
4. Trim silence, fade the ends by a few milliseconds, bring the cue to the
   loudness target of its kind. If the true peak would pass the ceiling, a
   one-shot gets a limiter; a loop is neither trimmed, faded nor limited (that
   would change the seam), so its gain is lowered until the true peak sits
   under the ceiling, and a loop that then stays too quiet fails the loudness
   check. For a loop, check that the end joins the start without a click.
5. If a check fails, generate another take — never more takes per generated
   file than the settings allow (`takes.maxPerFile`; a cue with N variants has
   N files). If the limit is reached, keep the best take and report the file
   as open. If no take is usable at all (for example every take silent),
   there is no master: the manifest records the file without one, open, with
   the reason "all N takes unusable" and the date.
6. Write the cue's entry in the manifest: text or description, voice or
   prompt, model, output format, settings, take number, the measurements and
   the master's SHA-256 hash.

The role never calls a sound good. It reports what was measured.

A file whose master and manifest entry already exist is not generated again.
The script first compares what the manifest entry records — kind, loop flag,
text or description, `speak`, `performance`, and the request's endpoint, voice
key, voice id, model, language and output format — with the current cue list
and settings. A file made from other inputs is reported as `stale`. A master
without a manifest entry, or one whose SHA-256 differs from the hash its entry
records, is reported as `unknown` (entries written before hashes were
recorded are not hash-checked). A file whose takes were all unusable is
reported as `exhausted`. None of these is regenerated automatically, because
every take spends credits: the dry run and the run summary list them, a normal
run (and `--recheck`) then exits with code 3, and the file is regenerated only
on request with `--force --id <id>`. `--force` without `--id` is refused.

Under `--force`, an existing master is replaced only by a take that passed
every check. If no take passes (or none is usable), the previous master and
its entry are kept and the entry is marked open with the date of the failed
attempt. A replacement is written in this order: the new master is renamed
from the work folder over the old one, then the manifest is written, so an
interruption in between shows up as `unknown` on the next run.

Only one run at a time may work on an output folder. A run takes the lock
`<out>/.lock` (a folder holding the run's process id and start time) before
it reads the manifest and removes it at the end, also on failure or when
interrupted with Ctrl-C or a termination signal. If the lock exists, the run
stops and names the process id and start time; if no run is active (for
example after a crash), delete the folder by hand. A dry run takes no lock.

## Listening

Every run ends with a listening sheet: `listen.html` in the output folder, a
local page that plays the files in scene order (cue-list order within a
scene), each with its id and the text it was made from as its manifest entry
records it. A stale, unknown or exhausted file carries a badge with its
status and reason; a stale file also shows the current cue-list text; an
exhausted file has no player; an open file carries an `open` badge. Each loop has a "repeat"
toggle for its own player; "Play all in order" plays every file once. The
project lead plays it to the project owner, who accepts or rejects each cue by
ear. Only accepted cues enter the game.

## Deliverables

Under the folder the brief names:

- one lossless master per cue and variant, named by the cue id,
- `manifest.json` with one entry per file (step 6),
- the listening sheet `listen.html` (not committed),
- `REPORT.md` (handed to the project lead, not committed).

The formats the game loads are fixed when the game's audio loading is written;
until then the masters are the deliverable.

The masters and the manifest are never committed to this repository. Once
accepted they go to the private audio repository checked out at
`sound/audio/` (see `why/sound-audio-private.md`).

## Tools

The generation script (speech and sound effects from the service named in the
settings; it reads the key from the environment and never prints it, and
refuses redirects so the key goes to no other address), ffmpeg, ffprobe and
python3 (standard library). The script writes only inside the output folder
it is given: masters, `manifest.json`, `listen.html`, the lock `.lock/`, and
work files in `.work/`, which it removes at the end of the run, also on
failure. A dry run sends no request and writes nothing. The game's dev server
refuses to serve `sound/audio/`.
