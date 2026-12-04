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

When a spoken line starts, the game lowers the background and effects to one
quarter of their normal gain and brings them back after the line ends.
Movement, meows and kitchen visits can continue during the line.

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

The masters are the deliverable; the files the game loads are made from them
by the export step (see "Export and how the game loads sound").

The masters and the manifest are never committed to this repository. Once
accepted they go to the private audio repository checked out at
`sound/audio/` (see `why/sound-audio-private.md`).

## Export and how the game loads sound

`npm run sound:export` (`tools/sound/export.mjs`, ffmpeg, no npm
dependencies) converts the accepted masters the cue list names into the files
the game loads, in `public/audio/`. That folder is ignored by git, served by
Vite and copied into `dist/` by the build.

Only accepted cues enter the game. A master counts as accepted when its file
is exactly the version committed in the private audio repository (accepted
masters go there, see "Deliverables") and its manifest entry is current: not
stale, unknown or exhausted. A new or replaced take that is not committed yet,
or one made from an older cue text, is left out and named in the run's
output. An entry still flagged `open` (an automatic check failed) is exported
once committed, with a note, because committing it records the owner's
acceptance by ear. The export only reads the private repository; it never
writes to it. Which
repository that is, is the operator's call: the export trusts the checkout
that `--masters` points into as the private audio repository the owner
accepts in, since it has no way to tell which repository that should be.

The export writes:

- one MP3 per cue and variant (`cat-naval-meow-2.<hash>.mp3`, where
  `<hash>` is a short hash of the master and of how it was encoded, so a new
  take gets a new file name): mono, 48 kHz, LAME
  variable bit rate quality 5. MP3 decodes in Web Audio on iOS Safari and
  Android Chrome alike. A stereo master is averaged to mono, which never makes
  a sample louder; the levels of the masters are otherwise kept. All 73 files
  together are about 3 MB; the game downloads the cues it uses, which since
  scene 7 is all of them.
- `index.json`, listing each cue with its kind, loop flag and files, and for
  each file the SHA-256 of its master (`source`) and of the encoded file
  itself (`fileSha256`). The game takes the file names from it and ignores
  the hashes; the export and the build check them.

A loop is wrapped before encoding: the last half second of the loop is put in
front of it and the first half second after it, and the index records where
the loop itself starts and ends (`loopStart`, `loopEnd`). The game loops
exactly that span of the decoded audio. MP3 decoders add a short silence at
the start and padding at the end, and not every browser removes them; because
the audio on both sides of each loop point is the loop's own continuation,
such a shift never reaches the seam.

The export is deterministic and skips files whose index entry (master by
SHA-256, loop flag and loop span) and encoding recipe are unchanged, once
the file's bytes hash to the SHA-256 the previous index records for it. A
file that was truncated, emptied or replaced by another recording (even one
of the same length) while `index.json` stayed intact, or one the previous
index records no hash for, is encoded again from its master under the same
name. It
removes only files the previous `index.json` recorded that are no longer
exported, and every other file named like its own versioned files
(`<cue id>.<hash>.mp3` or `<cue id>-<n>.<hash>.mp3`, with a cue id as the
generator accepts it, lowercase letters and digits in segments joined by
single hyphens, and the hash being 12 hexadecimal digits) that the new
index does not list, whatever the cue list says: such a file is an orphan of
a run interrupted before or after it replaced the index, for example a
`--prune` run that died before removing the files it dropped. Files not named
exactly that way (`draft_mix.0123456789ab.mp3`, say) are never touched.
Before it encodes or changes anything, also in a dry run, a run checks every
path it may write, replace or remove: each file it exports, `index.json` and
every file the previous index lists must be absent or a regular file (a link
is not one). Otherwise it stops, names the entries and changes nothing. A
folder or link under an exported-looking name that no index ever listed is
left alone and named. The run never replaces anything but a regular file and
removes its working folder without recursing into anything it did not write; `--dry-run` writes
nothing anywhere, not even temporary files (it inspects the masters in place,
while a real run inspects and encodes private copies of the checked bytes). `--settings`, `--cues`, `--masters` and `--out` point it at other
files and folders. Without the private
checkout at `sound/audio/preview-1/` it writes nothing and exits 0. Nothing it
writes is ever committed.

A run never leaves the game's audio worse than it found it. It fails closed:
it checks every input before it changes any output file, and an input it
cannot read, parse or inspect is an error, never a missing or stale sound.
Only a file that does not exist counts as missing. The run stops with an
error, changing nothing, when the cue list, the settings, `manifest.json` or
the previous `index.json` cannot be read or is not what it should be (the
settings need the master sample rate of 48 kHz, the narrator's voice, model
and language, the effects model and every character voice a cue names; the
manifest needs an `entries` list with one entry per id), when the masters
folder is not inside its own checkout of the private audio repository (for
example a plain copy inside the game repository) or nothing in it is
committed, when a master cannot be read or inspected (no permission, a
symlink loop), or when `--out` resolves, directly or through a symlink, into
the private audio checkout, which it only reads (checked before the lock is
taken).

The run also stops, changing nothing, when the new index would drop a cue or
a variant that the previous `index.json` lists, for example because a master
is no longer accepted or a cue left the cue list. It names everything that
would be dropped. Adding cues and variants or replacing a take is fine. A
cue's single take counts as its variant 1, so a cue that grows from one take
to two (`cat-yawn` becomes `cat-yawn-1` and `cat-yawn-2`) drops nothing,
while two takes shrinking to one drop variant 2. To
drop them on purpose, run it once with `--prune`
(`npm run sound:export -- --prune`); `npm run sound:export` itself never
prunes. A dry run reports the same stop.

An export that would leave no cue at all never writes an index, since an
index without cues would turn the game's sound on with nothing to play.
Without `--prune` (for example a first export with no accepted master yet) it
stops with "nothing to export", changing nothing. With `--prune`, when it
drops the last cue the previous index listed, it removes its own leftover
working folders (as any real run does), `index.json` and every exported file
and says so; the output folder is left without an index
(and empty unless it holds other files), so the next build runs silent. If
such a run is interrupted after removing the index, running it again with
`--prune` removes the exported files it left; only when there is neither an
index nor any exported file does it stop with "nothing to export". Like any
run, it first checks that every entry it would remove, including each file
the previous index lists, is a regular file; otherwise it stops, changing
nothing, and the index stays. An export whose index would hold
cues but none of the cues the game plays (the same rule as the game build's
check below) also stops before changing anything, with or without `--prune`.

Only one export at a time works on an output folder. A real run takes the
lock `<out>/.export-lock/` (a folder holding its process id) before it reads
the previous index and removes it when the run ends, normally or with an
error; if the lock folder was created but its process id could not be
written, the run removes that folder again before it stops. A run stopped with Ctrl-C or a termination signal keeps its lock on
purpose, because the ffmpeg processes it started may still be writing. A run
that finds the lock stops with an error naming the lock folder, the process id
it records and whether that process still runs. A lock is never taken over
automatically: one left behind by a stopped or crashed run is deleted by hand
once no export is running. The lock
is never listed in the index and never removed by the cleanup. A dry run
takes no lock.

New files never
overwrite the ones the current `index.json` lists, the new index replaces the
old one in a single step only after all its files are written, and only then
are the files it no longer lists removed. Encoding fails on any decode error
in a master, and on an encoded file shorter than the master (or than the
wrapped loop) or more than a tenth of a second longer, as a master with an
intact header but damaged audio would give. If encoding fails, the run removes
the files it created, puts back the previous version of any file it encoded
again under the same name (kept in its working folder until the run
succeeds), keeps the previous index as it was, and exits with an error.

A real run writes every file (each MP3 and the new index) first into a
working folder of its own, `<out>/.export-work-XXXXXX/`, created with a
random name once the lock is held, and then renames it into place. Nothing
planted in the output folder under a predictable name, such as a symlink,
can redirect a write, and the rename stays a single step because the folder
is on the same file system. Right after creating it, the run writes a marker
`owner.json` (the tool and its process id) into it. The working folder is
removed when the run ends, also with an error. One left behind by a run
stopped with a signal is never taken for output (the index never lists it and
the cleanup of exported files never matches it); the next run removes it
right after taking the lock, since any working folder found under the lock
belongs to no running export. It removes only what the export provably made:
a real folder (not a symlink, not a file) with a valid marker. Anything else
under that name is left alone and named in one line of the run's output;
delete it by hand once you know what it is. A dry run creates no working
folder and removes none.

The game build fails closed while an export runs or after one was
interrupted. Vite copies all of `public/` into `dist/`, hidden folders
included, so `npm run build` stops with an error naming what it found when
`public/audio/` holds the lock `.export-lock` or any `.export-work-*`, or
when `public/audio/` is a symbolic link or holds one (Vite copies a link as
its target, and the export never creates links)
(`src/sound/export-guard.ts`, checked in `vite.config.ts`). Let the export
finish; after an interrupted one, delete the lock by hand once no export
runs, run `npm run sound:export` again (it removes its own leftover working
folders) and delete by hand anything it names as left alone. The dev server
is not stopped. That early check only catches what is there when the build
starts, so the rule is also checked on the result: once Vite has written the
build, `dist/audio/` must hold exactly the index (shipped as
`index-<hash>.json`, named by its content, see docs/pwa.md; not as
`index.json`) and the files it names,
each present, each named with the version its index entry gives (the hash
of the recipe, the loop flag and the master) and each hashing to the SHA-256
its entry records, and nothing else: no
lock, no working folder, no file the index does not name. Every entry must
be a regular file (a folder under a file's name would be copied with all it
holds), and the game's own index reader (`parseSoundIndex` in
`src/sound/catalog.ts`) must find in the index at least one playable cue
that the game plays (`USED_CUES` in `src/sound/events.ts`), so an index of
another version or format, or one holding only cues the game never asks for,
fails the build instead of shipping a silent game. The result must
also match how the game was built: whether the game loads sound is decided
when the build starts (whether `public/audio/index.json` exists then), so a
game built to load sound needs that valid `dist/audio/`, and a game built
silent must have no `dist/audio/`, or only an empty one, which is what Vite
copies of an empty `public/audio/` (anything in it fails, as when the first
export finishes during the build). Otherwise the build fails and names each offending entry; run `npm run sound:export` again (it
also removes orphaned files) and build again. After a normal export,
`public/audio/` holds only the MP3s and `index.json`, and only those reach
`dist/audio/`, the index under its hashed name.

The service worker precaches the exported sound like every other copied
public file (docs/pwa.md): each MP3 and the index with its hash, so the
game plays its sound offline after the first visit (the engine's plain
`fetch` and `decodeAudioData` are answered from the worker's cache). The
sound check runs after the precache list is written into `sw.js`, on the
folder the build was written to. It reads the game's own index reader
(`src/sound/catalog.ts`) and cue list (`src/sound/cues.ts`), both free of
runtime imports, so the build config still loads with Vite's native config
loader. With the export, the precache holds about 4.8 MB, 3.1 MB of it
audio; without it, nothing of `audio/` is built or precached.

The game (`src/sound/`) asks for the sound index (`audio/index.json` in the
dev server, its hashed name in a build) only if the file existed when Vite
started (restart the dev server after the first export), so a game
without exported audio makes no request and runs silent. The index is read
defensively: a missing or malformed index leaves the game silent, and a
missing file, one the browser cannot decode, and a loop whose decoded audio
ends before the loop end its index records (a damaged file) are skipped: the
cue plays its other variants, and stays silent only when none is left. Audio starts with the first tap (the
browsers' autoplay rules), which also starts the room ambience: a touch, or a
press of the primary mouse button, the same input the room reacts to. A key
or another mouse button never starts it (`src/sound/gesture.ts`). What the
child does before audio has started and the index has arrived waits and plays
once both are ready: a walk still under way gets its footsteps, a walk that
already ended gets none, and a tap's sound is dropped if it would come more
than a second after the tap, counting the time its file takes to arrive
(`src/sound/pending.ts`, `src/sound/late.ts`). A delayed sound (the yawn
after a cat sits, the purr after a head bump) keeps the moment it was due,
its delay after the event, however long it waited: what is left of its delay
still runs, and it is dropped if it would start more than half a second
after that moment, already while it waits. Later, a one-shot whose file
arrives more than half a second late is skipped, and so is the purr after a
head bump (a loop that fades out by itself after a hold), so it never plays
long after the cats parted. When either cat walks off or jumps (onto the
windowsill or down from it), the purr ends: one
that has not started yet is cancelled, one already playing fades out within
half a second. When the room scene shuts down (a restart), every reaction of
its cats ends with it: a purr, yawn, meow, head bump or footsteps still
waiting or scheduled is dropped, one already playing fades out within a
fifth of a second; the ambience goes on. A sound already fading out after an
earlier stop (a replaced purr with its long fade) is shortened by such a
later stop with a shorter fade, never lengthened. A walk is one footstep run
from its start to its arrival, however many legs it has (a detour around the
other cat, the last step to a head bump) and also when a walking cat gets a
new target: the footsteps neither restart nor pause between legs, and stop
on arrival, also on a route cut short (a tap that leads nowhere starts no
walk and no footsteps). A cat told to walk while the other one walks waits
for its turn without footsteps and answers the tap with its voice, as a
tapped cat does; its footsteps start when its walk does. Footsteps keep their next file
scheduled ahead on the audio clock, right where the current one ends, so a
busy moment never opens a gap in a walk; footsteps and the ambience loop start however late
their file arrives, as long as what they belong to goes on. When the ambience changes
(scene 3 opens the window), the morning loop plays on until the day loop's
file is ready to start, then fades out as the day fades in; if the day file
never arrives or cannot be decoded, the morning stays; a morning still
loading when the window opens may still start until the day does, and never
after; a second change while one waits replaces the one waiting, and a
change back to the loop that already plays or loads (a room restart asking
for the morning while the day still loads, or after it failed) only drops
the one waiting, so the morning goes on without a second copy
(`ChannelRequests` in `src/sound/handover.ts`). Scenes 3 and 4 keep each
sound with its action: a stage that ends with a sound lasts as long as its
decoded clip is heard, within bounds, and keeps its fixed time without audio
(`heardLength`, `clipWait`); a clip with a quiet lead-in starts at its sound
(`offset`: the window's latch click, the startled mew); her strokes start
only once her bending hand has come down on a cat still there, and they and
her tender hum fade as her hand and she leave the cats (`stroke-end`,
`hum-end`); those stops carry the tag of the sounds they end (`stroking`),
so a tap answer that took her voice channel in between, or is queued for it
before audio runs, stays untouched; a jump into or out of the box ends its cue at the landing
(`box-in`, `jump-end`). Scenes 5 and 6 do the same: the catch
(`obj-sun-catch`) is heard as paws land on the patch, checked at that moment,
and the pounce's jump cue ends there; the bowl (`obj-bowl-down`, from its
clunk on) as it touches the floor; a bite (`cat-eat`, one channel per cat, so
no crunch cuts the other's) as the mouth reaches the treat; the pocket's
treat (`obj-treat-drop`) as it lands; `cat-lick` and `obj-bowl-nudge` with
the motion they belong to. While both cats eat together `cat-eat-two` plays
once, from their first bite until the last treat disappears (`eat-two-end`, tagged
`sharing`, ends only it). The narrator counts with `n-share` once, at the
first pair. The request remains valid while the cats share food, for up to
8 seconds. The last bite cancels only a line that has yet to start. Scene 7: the
evening's loop (`amb-evening`) takes over from the day's as the light turns;
the closing window plays `obj-window`; both cats purr with `cat-purr-two` from
the moment they lie asleep until Mrs Helenka has left (`night-purr-end`,
tagged `good-night`, ends only it; it lasts until then, so audio that starts
late still starts it), below the hum and the narrator; the box is
heard (`obj-box-windowsill`) as it meets the windowsill; `hum-helenka-goodnight`
plays to its end before the narrator's `n-goodnight`, also when its file
only started late (the story looks whether her voice is still heard or on its way: one heard is
never talked over or cut, one still not started 5 s after its turn, or one that stands still or has
outlived its file, is dropped and stopped), and she leaves after
that. The sound engine lets that hum start up to the same 5 s late (its
`fileWait`, `GOODNIGHT_HUM_WAIT` in `src/sound/narrator-wait.ts`, honoured both
when its file arrives and while it waits in the queue before audio is ready),
her other hums keep the usual limits of a one-shot. The finale reserves time for the narrator before allocating time to optional humming.

The living room can invite the child to roll the yarn. In the kitchen, the
first cat selection can prompt a question about the chestnut, and the first
completed roll can prompt a turn with the other cat. Each invitation is
offered once per session. Acting on a prompt dismisses a line still waiting
to start. An audible line finishes, and story narration takes priority over
pending invitations. The visual invitations also work with sound off.

Scene 7's voices (her
tender and good night hums, `n-goodnight`) carry a `longest`: the seconds
after they were due by which they must have ended, so the finale fits its
budget. The engine starts such a sound only if its late start plus its
decoded, heard length ends within it (`endsInTime` in `src/sound/late.ts`);
otherwise it is not started at all, never cut once audible. A sleeping cat's answer is its trill at 0.4 of its level. The box as a
toy on a later day plays `obj-box-tail` on a channel of its own. The comforting purr is louder while the finger that
tapped the box stays down and settles to its softer level as that press
is released or cancelled (`level` action). The loop belongs to the living room.
It is muted during a kitchen visit, returns at the current level and fades when the
companion jumps out of the box. A cue with several
variants never plays the same one twice in a row; a variant whose file fails
to load does not count as played, and a variant scheduled ahead (the next
footsteps file) counts only once its start has passed, so another cat's
footsteps avoid the file heard last, not one still to come. All sounds
share one gain slightly below the masters' level, and everything pauses while
the page is hidden. A tap's sound whose file arrives while the page is hidden
is not scheduled on the paused clock: when the page comes back it is checked
again against the time of the tap and dropped if it would now be late. The
same holds for a one-shot already scheduled but not yet started when the page
was hidden (the purr between the head bump and its start): the paused clock
held it, so when the page comes back it is planned again from its original
moment. Every start of a sound goes through one rule (`startPlan` in
`src/sound/late.ts`), whether it plays at once, leaves the waiting queue,
waited for its file or is planned again after the page was hidden: from the
moment the sound was originally due and the current moment, both on a clock
that keeps running while the page is hidden, it starts at its moment, at
once if that passed within its limit, or not at all. The audio clock's start
time is worked out from that only at the moment the sound is scheduled. So a
purr whose tab was hidden for 0.7 s just after it was scheduled 0.8 s ahead
still starts on time, a yawn whose file decoded while the page was hidden
starts when the page comes back if its moment passed less than half a second
ago, and a sound hidden for minutes does not start at all. A sound that had already started
resumes where it was. In free play the props answer with their own cues: a
rolling yarn ball (`obj-yarn`, restarted by every new tap), the cup tipping
off the shelf (`obj-cup-fall`, which holds the clink and the roll that
follow), the box (`obj-box-tail`) and a cat jumping onto the windowsill or
down from it (`cat-jump`). A fallen cup nudged again rolls silently: no cue
fits it, and the game adds no sounds of its own. Which game event plays
which cue is written down in `src/sound/events.ts`.

## Tools

The generation script (speech and sound effects from the service named in the
settings; it reads the key from the environment and never prints it, and
refuses redirects so the key goes to no other address), ffmpeg, ffprobe and
python3 (standard library). The script writes only inside the output folder
it is given: masters, `manifest.json`, `listen.html`, the lock `.lock/`, and
work files in `.work/`, which it removes at the end of the run, also on
failure. A dry run sends no request and writes nothing. The game's dev server
refuses to serve `sound/audio/`.
