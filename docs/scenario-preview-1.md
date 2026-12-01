# Scenario preview 1: Morning at Mrs Helenka's

The first playable preview. It follows the
[design principles](design-principles.md) and serves as the reference for
scene structure, hints and pacing.

- **Target length:** 5–7 minutes.
- **Cast:**
  - **Naval** — a big brown tabby, calm and strong.
  - **Misia** — a small black cat, quick and mischievous.
  - **Mrs Helenka** — the elderly neighbour whose flat the cats visit. She
    mumbles, never speaks words.
- **Roles:** the child plays one cat; the other is the companion and follows.
  Every scene works whichever cat the child picks.

## 0. Wake-up

Both cats sleep on the rug. The narrator asks who the child wants to be.
Tapping a cat picks it; the other becomes the companion and follows.

**In the game today** (`WakeBeat` in `src/game/wake.ts`, the story's first
beat): the room opens with both cats lying in `sleep` on the rug, breathing
slowly (a gentle swell of the body; still under reduced motion). The
narrator's greeting (`n-wake`) is asked for until it is heard: browsers
start audio only with the first touch, so it plays as soon as sound can be
heard while the cats still sleep.

- **The first touch belongs to the greeting.** While the game has sound but
  it is still locked (nobody has touched the screen yet), the first touch,
  wherever it lands, also on a sleeping cat, picks no cat: it unlocks sound,
  the cat under the finger (or, elsewhere, the sleeping cat nearest it)
  twitches an ear, and the greeting starts (within about half a second, at
  the narrator's next ask) and is heard in full (`holdsTouch` in
  `src/game/wake.ts`). This happens once per start of the room. The
  greeting then waits at most 8 s for audio, a late index and its file
  (`WakeTiming.greetingGiveUp`); given up, it is dropped. Within that
  wait neither a further touch off the cats nor a pick drops it, also while
  the index is late. Should sound turn out to be missing while the held touch's
  greeting waits (on a touch screen audio starts only as the finger lifts,
  and only then can the browser fail to make it), the held touch picks the
  cat it landed on after all, with no line; off the cats the hold is only
  released, and the next tap on a cat picks it. A tap on a
  sleeping cat after that touch picks it as below, at once, even while the
  greeting is still on its way or speaking: the greeting is heard first and
  the pick line follows when it has ended.
- **When no touch is held:** in a game with no sound at all (no audio
  export, as on a clean checkout and in CI; no Web Audio, or an audio
  context the browser could not make; no such cue; an index request that
  failed; a greeting file that failed to download or decode), when
  the audio index is still on its way after its short wait (5 s from the
  start, `INDEX_WAIT`), and when sound was unlocked before the room started
  (the room starts again), the first tap on a sleeping cat picks it. Sound
  already running plays the greeting at the start of the room. With no
  sound or a late index, a first touch elsewhere drops the greeting too, so
  it is never heard late should the index still arrive (`dropsGreeting`);
  the hint rounds repeat it as usual. What becomes of the greeting is
  decided once per room (`GreetingDecision`: held or dropped): a dropped
  greeting is never ordered again by a later touch, which picks the cat
  (also a second finger landing on a cat once the index has arrived). A
  pick keeps a greeting still on its way by sound as it stands at that
  tap, never by an older ask.
- **Sound as it stands at the touch decides.** The story asks for its lines
  every half second, and sound may change in between (the index request or
  the greeting's file fails, the index becomes late, or arrives): a touch
  reads the greeting's availability at that very moment (the beat's
  `soundNow`, `gameSound.soundAtTouch`), so the first tap picks whenever the
  greeting can no longer play. A mouse press starts audio before the game
  hears its tap, so sound already runs at that tap: the sound engine notes
  which input event set audio starting (`startedByLastGesture`), and the
  press that did is still the one held for the greeting, whatever the
  last ask found (also an index that was late then and has arrived since).
  A touch on a touch screen starts audio only as the finger lifts, after
  its tap, so sound is still locked when its tap is judged.
  The press whose start of audio is still under way stays the one that
  started it (`src/sound/unlock.ts`): a press on a cat that follows before
  it has settled (the first press landed outside the game or while it
  loaded) finds sound already coming, picks the cat, and the greeting is
  heard first.

The first touch, by sound when it comes and where it lands; the last column is the tap that picks a cat (the first
touch itself where it picks, else the next tap on a sleeping cat), by how
the greeting stands then:

| Sound at the first touch | First touch on a sleeping cat                                               | First touch elsewhere                            | The tap that picks, by greeting                                                                                                                                                                                              |
| ------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| none at all              | picks it; every line skipped                                                | the nearest cat stirs; the greeting is dropped   | picks it; no line                                                                                                                                                                                                            |
| locked                   | held: the cat stirs, the greeting starts                                    | held: the nearest cat stirs, the greeting starts | not started yet: picks, greeting first, then the pick line; speaking: picks, pick line after it; ended: picks, pick line at once; failed (given up after 8 s): picks, pick line at once (it waits for audio within its 15 s) |
| index late (over 5 s)    | picks it; the greeting is dropped, the pick line waits for the index (15 s) | the nearest cat stirs; the greeting is dropped   | picks it; greeting dropped, pick line waits for the index                                                                                                                                                                    |
| running (room restarted) | picks it; the greeting started at the room's start                          | the nearest cat stirs                            | not started yet: picks, greeting first (within 8 s), then the pick line; speaking: picks, pick line after it; ended: picks, pick line at once                                                                                |

- **A tap on a sleeping cat** (other than a held first touch) picks it: it yawns (`cat-yawn`), eases up from
  `sleep` into `sit`, holds the yawn and gets up into `stand` (its head,
  drawn mirrored while curled back in sleep, turns round at once halfway,
  never squeezed through zero width; `blendScale` in `src/game/rig.ts`). It is the
  child's cat from then on, and the narrator names it (`n-pick-naval` or
  `n-pick-misia`). A second later the other cat wakes the same way, without
  a line, and free play begins (a tap on it in that second wakes it at
  once). Later a tap on the other cat makes it the child's cat, as in free
  play.
- **A tap anywhere else** while both sleep moves nothing and no toy
  answers: the sleeping cat nearest the finger twitches an ear in its
  sleep. A sleeping cat's touch target is fitted to how it lies (the box
  round its drawn parts plus the usual 32-unit margin), not to the space it
  takes standing, so the bare wall above it stays wall; so is that of a cat
  getting up, until it stands.
- **The narrator's lines never overlap.** When a cat is picked, a greeting
  on its way (asked for after the held touch, or with sound running and its
  file coming) is kept within its 8 s and heard first; the pick line waits
  its turn behind it (`LineAsker.askNext` in `src/game/lines.ts`). A
  greeting that could not start soon (sound still locked with no touch
  held, as at the self-start, or the index late) is dropped, and so is a
  hint round's repeat of the line not started yet, so after a pick the
  narrator never asks who the child wants to be. One already
  speaking plays to its end and the pick line follows it (asked for again
  until the voice is free, given up after 15 s counted from when it is
  asked), as a hint line and the next step do in scene 2.
- **The pick line waits for sound.** While audio is locked (a held touch
  that did not start it, the self-start before any touch) or the index is
  late, the pick line is asked for again until audio has started (within
  its 15 s), so it is heard. In a game with no sound at all every line is
  skipped at once. The pick line never holds the story back: free play
  begins, and counts, as soon as both cats are awake, and goes on asking
  for it (`FreePlayBeat.carry`); it is dropped if the child makes the other
  cat theirs before it has started (also while it still waits behind the
  greeting), so it never names the wrong cat, and when free play ends, so
  it never meets a later scene's lines. A line already speaking is never
  cut.
- **Hints** when no cat is tapped (design principle 11: the object moves,
  then the other cat, then the narrator; `WakeTiming`), in rounds: 8 s
  after the start one sleeping cat stirs (an ear twitch); 8 s later the
  other answers, lifting its head with its eyes half open, and settles back
  (under reduced motion both switch at once instead of easing; the answer
  replaces an ear twitch still under way from a tap, and counts only once it
  has really begun: asked for again until then, given up after 6 s); 8 s
  later
  the narrator says `n-wake` once more (skipped when it cannot be heard,
  given up when its file takes longer than 8 s; an `n-wake` heard earlier
  in the same round, after the first touch, counts as it, so the line
  never comes twice in a row); then a quiet 12 s. The held first touch
  changes none of these times. The answering
  cat looks towards the one that stirred, judged by where its drawn head
  looks (its eyes and nose; `headLooks` in `src/game/rig.ts`): asleep, a
  cat's head is curled back and looks left, so only Misia's looks towards
  Naval; Naval stirs and Misia answers in both rounds (were both or neither
  looking towards the other, they would take turns). After two rounds the
  scene starts by itself: Naval wakes as the child's cat with
  `n-pick-naval`, then Misia. That is 64 s with no tap at all, at most 94 s
  (`longestWait()`).

Free play's pacing (three interactions, or a minute) is counted from when
both cats are awake, not from when the room opened.

## 1. Free cat play

Everything reacts to a tap:

- the yarn ball rolls;
- the cat jumps onto the windowsill;
- a cup falls off the shelf with a clink and rolls away — it never breaks;
- a tail sticks out of a cardboard box and wags;
- tapping the other cat gives a head bump and a purr.

Mrs Helenka enters after any two or three interactions, or after about a
minute at the latest.

**In the game today:** the yarn, the cup, the windowsill and the head bump
work as described. The cup stays on the floor until the room starts again.
The box answers with a wobble and the tail sound, because there is no art yet
for a tail sticking out of it: the cats' own tails would show a third Naval or
Misia while both stand in the room.

Mrs Helenka enters after three interactions (the yarn, the cup, the box, a
jump onto the sill or a head bump; a burst of taps on one thing counts once)
or after a minute of game time, whichever comes first (`src/game/story.ts`).
Game time counts only while the page is shown: while it is hidden (a
background tab, a locked screen) nothing in the room advances, neither the
cats, the props, Mrs Helenka nor the story, and everything goes on from the
same point when the page is shown again (`src/scenes/freeze.ts`). Each frame
adds at most 100 ms to the story, so a stall adds next to nothing
(`src/game/clock.ts`). Taps on one thing with less than two seconds between
them form one run (runs are made of tap times, not of when a play ended), and
a run counts once if anything in it really happened;
every tap keeps the run of the thing the finger hit going, whatever the tap
then does, but only a real interaction counts, once it is over (the yarn has
stopped rolling, the cup has landed and stopped rolling, the box has stopped
wobbling, a cat has landed on the sill, both cats have settled after a head
bump), for the run its tap began, however long it took; a play whose tap is
more than two seconds from every other tap on that thing always counts once.
The count depends only on the tap times and which plays are over, never on
the order the game learns of them; a tap learned late may join two runs into
one. A floor tap whose walk (to the spot the walk really goes to) ends in a
head bump counts as a tap on the head bump once that walk starts (a tap that
finds no way records nothing); if the walk ends without the bump (the child
sends the cat elsewhere, the other cat walks away), that tap is taken back
again (`src/game/bump-walks.ts`). A play replaced by a newer one on the
same thing (the rolling cup tapped again, a second tap on the sill on the
way up, a head bump cut short) is not over either: both are reported when
the thing has come to rest, each for its own tap's run
(`src/game/completions.ts`). So when the cup is the third play, the door is
heard only after the cup lies still, however often it was tapped. A tap on a cat
sitting on the sill belongs to the sill: for the child it is the same place
(`tappedThing` in `src/game/story.ts`).
The door is heard, she walks in from the right edge of the screen on the row
between the furniture and the cats, so the cats stay in front of her, and
are drawn and tapped in front of her in the air and on the windowsill too
(`catBodyDepth` in `src/game/play.ts`), and
stops at the dresser's left end, inside the safe area, left of the red
temple arm under the dresser, which stays in full view in every pose she
takes there. After her greeting scene 2 begins (below). A tap on her gets a
tender hum and a nod, now and through scene 2. The room already shows scene
2's start from the beginning: only the red temple arm of the glasses sticks
out from under the dresser (`glasses-peek`), and the basket stands at its
default place in front of the gap, hiding the arm's end (`BLOCKING_PROPS` in
`src/game/room.ts`); the whole glasses are not drawn.

## 2. Glasses (attentiveness, cooperation)

Mrs Helenka touches her nose, pats the empty spot where her glasses usually
lie and bends down by the dresser. A big red temple arm sticks out from under
the dresser; a heavy basket blocks the gap.

- **First tap near the dresser:** Naval pushes the basket aside and the whole
  glasses become visible.
- **Second tap:** Misia crawls in and brings the glasses out in her mouth.
- The cat then carries them to Mrs Helenka automatically.

Each cat does what only it can do, whichever cat the child plays.

**Hints, if the child does not notice the glasses:**

1. The temple arm wiggles.
2. The companion cat looks at the dresser.
3. The narrator says one short line about something red under the dresser.

**In the game today** (`GlassesBeat` in `src/game/glasses.ts`, played out by
`RoomScene` and `DresserView`): while the glasses wait, Mrs Helenka searches
in a sparse loop: she touches her nose, pats the dresser right beside the
geranium and mumbles puzzled, bends down looking the wrong way (towards the
room: bent towards the dresser, her hand would cover the temple arm),
straightens up, turns back and stands still for a while. Under reduced motion
she searches once per wait and then stands still; the steps and hints still
come.

A tap near the dresser is a generous area around the dresser, the basket in
both its places and the glasses (`dresserZone`); only taps there that hit no
cat, no toy and not Mrs Helenka count, so the cats and the toys keep their
own taps, and the floor in front of the dresser (below about y 743) stays for
walking. The story moves on only with such taps:

- First tap: she turns to watch (bent down, turned to the room, she
  straightens up first and turns only once upright). Naval walks to the basket's left, leans into
  it in his `push` pose, and the basket slides to its aside place (its sunny
  layout position); the whole glasses lie in view instead of the temple arm.
  He then steps back towards the viewer, left of the dresser, out of Misia's
  way.
- Second tap: Misia walks in front of the glasses, reaches under the dresser
  (her `reach-under` pose), comes up with them in her mouth (`carry`) and
  walks in her carry gait (`carry-walk-a`/`carry-walk-b`, also under reduced
  motion) to the right of Mrs Helenka's hand, where she holds them up for a
  moment. Where that hand is comes from the way Mrs Helenka faces when she
  takes them (towards the dresser, `handAtHandOver`), worked out each time
  Misia's walk is planned and again when the hand-over starts, never from an
  earlier moment; and the hand-over waits (checking every 150 ms) until she
  stands turned that way with no turn or pose change under way, so a second
  tap while she is bent down never makes the glasses cross her body.
  The glasses she carries are their own drawing, `glasses-held`, at full size:
  its grip (layout.json `held`) lies on her `mouth` anchor (rig.json) as her
  head is drawn in every pose and frame, mirrored with her facing, the temple
  arm in front of her lip. Mrs Helenka takes them (`take`): the same drawing
  moves from Misia's mouth to her `hold-near` anchor, its grip behind her
  fingers. Then Misia steps clear (`stepAwayStance`): to the nearest spot
  towards the viewer or to the right where her standing silhouette covers
  none of the glasses, never in front of the pushed-aside basket, planned
  like every step (`planStep`, a free stance); one rule
  (`stepAwayAllowed`: on the floor band inside the safe area, not before the
  basket, clear of the glasses) decides both that spot and any spot the
  planner falls back to beside it. Mrs Helenka holds them up
  until Misia is clear and puts them on a second later, or after 3 s if
  Misia could not get away (`glassesOnAt`); she is delighted (`delighted`,
  then `stand`, wearing them from then on). Scene 2 is over then; the room
  stays playable.

Whichever cat the child plays, Naval pushes and Misia fetches. A step gets
a turn: from its request (a tap near the dresser, or the step starting by
itself) until its whole visible sequence is over (`STEP_TURN` in
`src/game/glasses.ts`), the story moves both cats. The push's turn ends when
Naval has stepped away, after the basket has slid aside (Mrs Helenka's
search resumes meanwhile: that is already the next wait). The fetch's turn
ends only when both Misia has stepped clear and Mrs Helenka has put the
glasses on, so no cat walks in front of them before. A walk under way stops where it is, a jump lands, and the
step is planned from rest. During the turn every tap that would move either
cat (floor, windowsill, jump down, head bump) is answered at once with its
voice and a happy look and kept as that cat's one pending movement
(`TapQueue` in `src/game/tap-queue.ts`: newest wins, taps numbered in the
order they were made); nothing is carried out until the turn is over. A
movement the turn stops is kept the same way, under its own tap's number:
a floor walk (any leg of it), the walk to the windowsill, the walk after a
jump down, the step to a head bump and a kept tap's walk just started. A
jump and a head bump already under way finish (a jump down's walk on is
kept). A step to a head bump cut short takes its predicted head bump back
off the count; the kept tap predicts it afresh when its walk starts again. After the
turn each cat's pending movement runs once under free play's rules (one cat
moving at a time), the child's cat first, so each cat ends where its newest
movement tap sent it. Toys, Mrs Helenka's hum and taps on a cat keep working
during the turn. Taps near the dresser during a step are heard (the cat at
work's voice) and skip nothing; a step asked for while another step's turn
runs (the fetch, while Naval still steps away) starts with its own turn
when that one is over. Every turn ends within 33 s of play time: 30 s for
the step, plus at most 3 s until she puts the glasses on (the simulation's
longest took 15.7 s).
Every step starts within a bounded time, whatever the cats' places (no
failure). When no ordinary plan fits although the other cat stands still,
the planner escalates, one stage per retry (`StepEscalation` and `planStep`
in `src/game/step-walk.ts`, the stage an input of the pure planner): (a) the
cat at work first moves off its stopping place to a free spot from which the
stance is reachable, or from which the other cat can make room; (b) the
other cat at rest is sent to any free spot that opens the way, however far;
(c) the last resort, after 3 s of play time without progress: the walks
keep only 0.6 of free play's clearance while passing, so the cats may brush
past each other. Relaxed is for passing only: every walk's end point, in
every stage, keeps the full end-point rule (never `tooClose`), and the cat
at work walks to a contact stance (the push, the reach under the dresser,
the hand-over) only while the other cat leaves it free under that stance's
pose rule (`contactStance` in `src/game/heads.ts`): the box round the head
in every pose it takes there (its action pose, standing, answering a tap)
and the box round the other cat's head in every reacting pose, either way
it faces, must not meet. Both come from the rigs' head shapes; the push
reaches further than standing. If the stance is not free, the other cat is
asked to make room (stages a and b). A cat a child keeps tapping cannot hold
the story either: once the step has been blocked for the escalation time
(3 s) by the other cat reacting, that cat is claimed (`claimsOther`): its
taps are answered as a cat at work's are (its voice and happy face only, no
new reaction), so as soon as its current reaction ends it is asked to make
room. Waiting while the other cat holds a pose of its own step is not a
failure (that pose ends within its step's fixed time). A walk cut short by a step can stop where a walk may pass but no walk
may end (inside the end-point spacing rule, outside the clearance the walks
keep); there the ordinary plan once found no way and the scene deadlocked,
with Misia by the right wall and Naval stopped close in front of her. A
property test (`src/game/step-sim.test.ts`) plays both steps and the
stepping clear after the hand-over through the planner and its escalation:
5,000 runs from random places of both cats (anywhere on the floor, in the
corners, by the basket in both its places, on the stances, on the
windowsill, stopped at a random point of a random walk, or on the edge of
the other's clearance where the ordinary plan is blocked) with random tap
moments; in a sixth of them the child taps the other cat every 300 ms for
the whole scene, in a fifth it gives either cat a new floor destination
every 300–800 ms throughout, in a tenth the cat parked on the push stance is
sent back onto it during the turn, and in one in twenty there is no tap near
the dresser at all. It checks that every turn ends within 33 s, that no
free-play movement starts during a turn or between the hand-over and the
put-on, that each cat ends where its
newest floor tap sent it, that the whole scene is over within 60 s of play
time from the first tap (with no tap: within two longest waits and those
60 s), that
the cats keep free play's clearance at every frame (computed exactly along
each walk, not sampled) until a stage-(c) walk and the relaxed clearance
after it, that every walk of a step and every walk made to make room ends
under the full end-point rule, that every contact action starts with its
stance free under its pose rule, and that Misia ends clear of the glasses
in the hand. Every walk of a step keeps free
play's clearance from the other cat (`planStep`):
round it; if the other cat rests on or right by the stance, it is first
asked to walk to a free spot (round the cat at work). An action that must
read as contact (the push, the reach under the dresser, the hand-over)
starts only with the cat standing on its stance (`atStance`, checked in the
one place every step's action starts): while the other cat there is busy
(reacting, walking to make room, landing) the cat waits and plans again
every 150 ms of play time. Only stepping away may end at a free spot
beside its stance. The cats never overlap and never walk through each
other. A cat on the windowsill jumps down onto a free spot first; a step
waits only for motions of the turn itself (a landing, a cat settling, a
walk made to make room).

Hints come only while the story waits for a tap near the dresser, counted
from the start of each wait. A missed choice gently leads onward: each wait
gets two full hint sequences (wiggle, look, narrator's line, quiet pause;
`GlassesTiming.hintRounds`), and when the second sequence's quiet pause ends
with no tap near the dresser, the step starts by itself exactly as a tap
would start it (Naval pushes, or Misia fetches; same start rules and
planner, no extra sound or line, nothing that reads as a timer). A tap near
the dresser at any time still starts it at once, and the next wait counts
its sequences afresh. Hints skipped or given up count, so the sequences end
by time: a wait lasts at most 136 s of play time (`longestWait`: every hint
given up as late as it may be), 93 s when every hint shows at once; play
time does not run while the page is hidden. So with no tap at all the
glasses reach Mrs Helenka within about five minutes of play. The hints: the temple arm (or the glasses, once in view)
wiggles after 9 s, the companion cat (the one the child is not playing) looks
at the dresser 9 s after that, and 9 s later again the
narrator speaks `n-hint-glasses` (it counts once the line has really
started; while its file is on its way the hint is asked for again). Each
hint attempt has its own number: when its wait ends (a tap near the dresser,
a step, a skip) a line asked for and not started yet is dropped, and a late
confirmation never counts for the next wait. After a quiet 24 s they start over. A hint
counts only once it was really given, and the next one is timed from then:
the companion looks only while it rests (on the floor or on the windowsill),
not while it walks, jumps, reacts or twitches; until then the look is asked
for again every half second. The look is always a visible change: the cat
turns to the dresser if it faces away, and in any case holds its look for
1.4 s, then goes back. On the floor that is its `look` pose (head down and to
the side it faces, wide eyes); on the windowsill, where it sits and `look`
(a standing floor pose) would make it stand up, it is wide eyes and pricked
ears over its sitting pose. Under reduced motion the change switches at once
instead of easing, and the temple arm's wiggle is a small
step aside held for half a second. No hint waits longer than 6 s of play
time (`hintGiveUp`, counted in the beat itself), the narrator's line no
longer than its file may take to arrive (8 s, the same number as the sound
engine's wait, `NARRATOR_FILE_WAIT`): then it is asked for one last time,
only to confirm (`answerHint`, the same for every kind: a hint that has
already begun counts, nothing new starts, not even a wiggle or a look the
companion could give now), and if it was not shown it is skipped at once, with whatever
it set going and not started yet dropped, and the next one follows. So a
line whose file arrives in time is heard and counted, one that arrives later
is never heard, and nothing can stall the hints. Hints must never stall, so the narrator's line
waits only for short-lived things (another line playing, the page hidden, the
audio index on its way, at most 5 s; a line whose file never arrives frees
the narrator's channel after 8 s, and a file that arrives within those 8 s
still starts (its start limit is that same wait, not the usual half second;
a dresser tap, a step or leaving the room still cancels it), while the ambience and every ongoing sound
wait for their file as long as it takes) and is skipped when it cannot be heard
now: audio still locked because nobody has tapped yet, or a game without
exported audio (`src/sound/availability.ts`); the wiggle and the look then
come back as usual. All these numbers are in `GlassesTiming`.

## 3. Sun and gust

Mrs Helenka puts the glasses on and is delighted. She strokes the cats, opens
the curtains and the window, and sunlight comes in. A gust tugs the curtain;
the companion cat is startled and hides in the cardboard box, ears flat, eyes
visible.

## 4. Comforting (empathy)

One tap on the box is enough: the child's cat lies down next to it and purrs.
Keeping the finger down deepens the purr (optional). The companion comes out
and gives a head bump.

**Hints, if the child does not tap the box:**

1. The box trembles slightly.
2. The child's cat looks at the box.
3. The narrator says one short line suggesting the friend is scared.

## 5. Sun patch

A patch of sunlight moves across the floor; both cats chase it on tap. After
three or four catches the sun dims and a bowl is heard being set down.

## 6. One bowl (sharing)

There is one bowl with six treats. The companion sits at a clear distance and
licks its lips. The child's cat nudges the bowl slightly towards the companion,
hinting at the option.

- **Tap the bowl:** the child's cat takes one bite.
- **Tap the companion:** the cats share. Noses bump, they eat together and the
  narrator counts "one for Naval, one for Misia".

Sharing is possible at any moment, also after a few bites. If the child eats
everything, Mrs Helenka silently gives the companion a treat from her pocket —
nobody goes hungry, and nobody comments.

## 7. Good night

Evening light. The cats return to the rug, Naval puts a paw on Misia and both
purr. Mrs Helenka puts a cardboard box with two holes on the windowsill. The
narrator says good night.

On the next launch that box stands in the room as a new toy. There is no other
memory across days in this preview.
